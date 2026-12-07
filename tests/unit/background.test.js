import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  ROOT,
  THIRTY_MIN_MS,
  bootBackground,
  okRates,
} from '../helpers/load-background.js';

const TABLE = {
  USD: { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 },
  EUR: { USD: 1.087, EUR: 1, GBP: 0.86, JPY: 162.2, MXN: 3.81, CAD: 1.48, AUD: 1.66 },
  GBP: { USD: 1.27, EUR: 1.16, GBP: 1, JPY: 188.9, MXN: 4.44, CAD: 1.72, AUD: 1.94 },
};

function ratesFor(url) {
  const code = url.slice(API_PREFIX.length);
  if (!TABLE[code]) throw new Error(`unexpected rate url ${url}`);
  return okRates(TABLE[code]);
}

function boot() {
  const bg = bootBackground({
    sync: { sourceCurrency: 'EUR', targetCurrency: 'JPY', theme: 'dark' },
  });
  bg.network.setHandler(ratesFor);
  return bg;
}

const badFetches = [
  ['network error', async () => {
    throw new TypeError('Failed to fetch');
  }],
  ['non-2xx', async () => ({
    ok: false,
    status: 503,
    json: async () => ({ rates: { MXN: 999 } }),
  })],
  ['invalid JSON', async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON at position 0');
    },
  })],
  ['missing rates object', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ base: 'USD', time_last_update_unix: 1 }),
  })],
  ['rates null', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ rates: null }),
  })],
  ['rates array', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ rates: [{ MXN: 1 }] }),
  })],
  ['null response', async () => null],
];

describe('AC1 one storage key per base, no cache globals', () => {
  it('stores rates:<BASE> as { rates, fetchedAt } and nothing else', async () => {
    const bg = boot();
    const result = await bg.api.fetchRates('USD');

    expect(result).toEqual({ rates: TABLE.USD, stale: false });
    expect(bg.api.CACHE_DURATION).toBe(THIRTY_MIN_MS);
    expect(Object.keys(bg.localStore)).toEqual(['rates:USD']);
    expect(Object.keys(bg.localStore['rates:USD']).sort()).toEqual(['fetchedAt', 'rates']);
    expect(bg.localStore['rates:USD'].rates).toEqual(TABLE.USD);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(bg.clock.now);
    expect(bg.localCalls.setKeys).toEqual([['rates:USD']]);
    expect(bg.context.ratesCache).toBeUndefined();
    expect(bg.context.lastFetchTime).toBeUndefined();
  });

  it('keeps a separate key when a second base is fetched', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    bg.clock.advance(1000);
    await bg.api.fetchRates('EUR');

    expect(Object.keys(bg.localStore).sort()).toEqual(['rates:EUR', 'rates:USD']);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(bg.clock.now - 1000);
    expect(bg.localStore['rates:EUR']).toEqual({ rates: TABLE.EUR, fetchedAt: bg.clock.now });
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
    ]);
  });
});

describe('AC2 fresh entries skip the network', () => {
  it('does not fetch again at 29:59.999 or any younger age', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    const fetchedAt = bg.localStore['rates:USD'].fetchedAt;

    for (const age of [0, 1, 60_000, THIRTY_MIN_MS - 1]) {
      bg.clock.set(fetchedAt + age);
      const result = await bg.api.fetchRates('USD');
      expect(result).toEqual({ rates: TABLE.USD, stale: false });
    }

    expect(bg.network.calls).toHaveLength(1);
    expect(bg.localCalls.set).toBe(1);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(fetchedAt);
  });
});

describe('AC3 a 30:00.000 entry is expired and only that base is rewritten', () => {
  it('fetches exactly once at the boundary and overwrites only that key', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    bg.clock.advance(1000);
    await bg.api.fetchRates('EUR');
    const usdFetchedAt = bg.localStore['rates:USD'].fetchedAt;
    const eurBefore = structuredClone(bg.localStore['rates:EUR']);

    bg.clock.set(usdFetchedAt + THIRTY_MIN_MS);
    bg.network.setHandler(async (url) => {
      expect(url).toBe(`${API_PREFIX}USD`);
      return okRates({ ...TABLE.USD, MXN: 8 });
    });
    const callsBefore = bg.network.calls.length;

    const result = await bg.api.fetchRates('USD');

    expect(bg.network.calls).toHaveLength(callsBefore + 1);
    expect(bg.network.calls.at(-1).url).toBe(`${API_PREFIX}USD`);
    expect(result).toEqual({ rates: { ...TABLE.USD, MXN: 8 }, stale: false });
    expect(bg.localStore['rates:USD']).toEqual({
      rates: { ...TABLE.USD, MXN: 8 },
      fetchedAt: bg.clock.now,
    });
    expect(bg.localStore['rates:EUR']).toEqual(eurBefore);
    expect(bg.localCalls.setKeys.at(-1)).toEqual(['rates:USD']);
  });

  it('still refetches when the entry is older than 30:00.000', async () => {
    const bg = boot();
    await bg.api.fetchRates('GBP');
    bg.clock.advance(THIRTY_MIN_MS + 1);
    await bg.api.fetchRates('GBP');
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}GBP`,
      `${API_PREFIX}GBP`,
    ]);
  });
});

describe('AC4 bases do not refresh each other', () => {
  it('an EUR fetch does not touch USD, and a later USD refresh does not make EUR fresh', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    const usdFetchedAt = bg.clock.now;

    bg.clock.advance(29 * 60 * 1000);
    await bg.api.fetchRates('EUR');
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(usdFetchedAt);
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
    ]);

    bg.clock.set(usdFetchedAt + THIRTY_MIN_MS);
    await bg.api.fetchRates('USD');
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
      `${API_PREFIX}USD`,
    ]);
    expect(bg.localStore['rates:EUR'].fetchedAt).toBe(usdFetchedAt + 29 * 60 * 1000);

    const callsAfterUsd = bg.network.calls.length;
    await bg.api.fetchRates('EUR');
    expect(bg.network.calls).toHaveLength(callsAfterUsd);
  });
});

describe('AC5 the cache survives a service worker restart', () => {
  it('serves storage to a new worker inside the TTL with zero fetches', async () => {
    const first = boot();
    await first.api.fetchRates('USD');
    expect(first.network.calls).toHaveLength(1);

    const restarted = bootBackground({
      local: structuredClone(first.localStore),
      sync: structuredClone(first.syncStore),
      now: first.clock.now + 5 * 60 * 1000,
    });
    restarted.network.setHandler(async () => {
      throw new Error('restarted worker should not fetch');
    });

    const result = await restarted.api.fetchRates('USD');
    expect(restarted.network.calls).toHaveLength(0);
    expect(result).toEqual({ rates: TABLE.USD, stale: false });
    expect(restarted.localStore['rates:USD'].fetchedAt).toBe(first.localStore['rates:USD'].fetchedAt);
    expect(restarted.context.ratesCache).toBeUndefined();
    expect(restarted.context.lastFetchTime).toBeUndefined();
  });
});

describe('AC6 bad responses are not cached', () => {
  it.each(badFetches)('expired good entry + %s returns stale:true and does not write', async (_label, handler) => {
    const bg = boot();
    const fetchedAt = bg.clock.now - THIRTY_MIN_MS;
    bg.localStore['rates:USD'] = { rates: TABLE.USD, fetchedAt };
    const before = structuredClone(bg.localStore);
    bg.network.setHandler(handler);

    const result = await bg.api.fetchRates('USD');

    expect(result).toEqual({ rates: TABLE.USD, stale: true });
    expect(bg.localStore).toEqual(before);
    expect(bg.localCalls.set).toBe(0);
    expect(bg.network.calls).toHaveLength(1);
    expect(bg.network.calls[0].url).toBe(`${API_PREFIX}USD`);
  });

  it.each(badFetches)('no usable entry + %s returns an error and writes nothing', async (_label, handler) => {
    const bg = boot();
    bg.network.setHandler(handler);

    await expect(bg.api.fetchRates('USD')).rejects.toThrow(
      'Could not load exchange rates. Check your connection and try again.',
    );
    expect(bg.localStore).toEqual({});
    expect(bg.network.calls).toHaveLength(1);

    const response = await bg.dispatch({ action: 'getRates', base: 'USD' });
    expect(response).toEqual({
      success: false,
      error: 'Could not load exchange rates. Check your connection and try again.',
    });
    expect(bg.localStore).toEqual({});
  });

  it('getRates reports stale:true for a failed refresh of an expired entry', async () => {
    const bg = boot();
    bg.localStore['rates:USD'] = {
      rates: TABLE.USD,
      fetchedAt: bg.clock.now - THIRTY_MIN_MS,
    };
    bg.network.setHandler(async () => {
      throw new TypeError('Failed to fetch');
    });

    const response = await bg.dispatch({ action: 'getRates', base: 'USD' });
    expect(response).toEqual({ success: true, rates: TABLE.USD, stale: true });
    expect(bg.localCalls.set).toBe(0);
  });

  it('a forced refresh that fails leaves a fresh entry unchanged', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    const before = structuredClone(bg.localStore);
    bg.network.setHandler(async () => ({ ok: false, status: 500, json: async () => ({ rates: { MXN: 1 } }) }));

    const result = await bg.api.fetchRates('USD', { force: true });
    expect(result).toEqual({ rates: TABLE.USD, stale: true });
    expect(bg.localStore).toEqual(before);
  });
});

describe('AC7 corrupt entries are misses and do not throw', () => {
  const samples = [
    ['missing', undefined],
    ['null', null],
    ['string', 'rates:USD'],
    ['number', 5],
    ['array', []],
    ['no fetchedAt', { rates: { MXN: 3.5 } }],
    ['string fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: '1700000000000' }],
    ['NaN fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: Number.NaN }],
    ['Infinity fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: Number.POSITIVE_INFINITY }],
    ['array rates', { rates: [], fetchedAt: Date.UTC(2026, 0, 1) }],
    ['null rates', { rates: null, fetchedAt: Date.UTC(2026, 0, 1) }],
    ['missing rates', { fetchedAt: Date.UTC(2026, 0, 1) }],
  ];

  it.each(samples)('treats %s as a miss', async (_label, value) => {
    const bg = boot();
    if (value !== undefined) bg.localStore['rates:USD'] = value;
    const result = await bg.api.fetchRates('USD');
    expect(result.stale).toBe(false);
    expect(result.rates).toEqual(TABLE.USD);
    expect(bg.network.calls).toHaveLength(1);
    expect(bg.localStore['rates:USD']).toEqual({ rates: TABLE.USD, fetchedAt: bg.clock.now });
  });

  it('treats a future fetchedAt as a miss, including when the refresh fails', async () => {
    const bg = boot();
    const future = bg.clock.now + 60_000;
    bg.localStore['rates:USD'] = { rates: { MXN: 99 }, fetchedAt: future };

    const fresh = await bg.api.fetchRates('USD');
    expect(fresh.stale).toBe(false);
    expect(bg.network.calls).toHaveLength(1);

    bg.localStore['rates:USD'] = { rates: { MXN: 99 }, fetchedAt: bg.clock.now + 60_000 };
    bg.network.setHandler(async () => {
      throw new Error('offline');
    });
    await expect(bg.api.fetchRates('USD')).rejects.toThrow(/could not load exchange rates/i);
    expect(bg.localStore['rates:USD']).toEqual({ rates: { MXN: 99 }, fetchedAt: bg.clock.now + 60_000 });
  });

  it('a storage read error is a miss and does not throw', async () => {
    const bg = boot();
    bg.chrome.storage.local.get = async () => {
      throw new Error('storage unavailable');
    };
    const result = await bg.api.fetchRates('USD');
    expect(result).toEqual({ rates: TABLE.USD, stale: false });
    expect(bg.network.calls).toHaveLength(1);
  });
});

describe('AC8 base is normalized, invalid bases never fetch', () => {
  it('trims and uppercases before the request and the storage key', async () => {
    const bg = boot();
    const result = await bg.api.fetchRates('  eur  ');
    expect(result.rates).toEqual(TABLE.EUR);
    expect(bg.network.calls.map((call) => call.url)).toEqual([`${API_PREFIX}EUR`]);
    expect(bg.localStore['rates:EUR'].rates).toEqual(TABLE.EUR);
    expect(bg.localStore['rates:eur']).toBeUndefined();
    expect(bg.localStore['rates:  eur  ']).toBeUndefined();

    const again = await bg.api.fetchRates('Eur');
    expect(again.stale).toBe(false);
    expect(bg.network.calls).toHaveLength(1);
  });

  it.each([
    '',
    '   ',
    'US',
    'USDD',
    '12A',
    'U$D',
    'U SD',
    'abc1',
    'US\u0000D',
    '€UR',
    null,
    undefined,
    100,
    {},
  ])('rejects %j with no fetch', async (base) => {
    const bg = boot();
    bg.localStore['rates:USD'] = { rates: TABLE.USD, fetchedAt: bg.clock.now };
    const before = structuredClone(bg.localStore);

    await expect(bg.api.fetchRates(base)).rejects.toThrow('Enter a valid 3-letter currency code.');
    const response = await bg.dispatch({ action: 'getRates', base });
    expect(response).toEqual({
      success: false,
      error: 'Enter a valid 3-letter currency code.',
    });
    expect(bg.network.calls).toHaveLength(0);
    expect(bg.localStore).toEqual(before);
    expect(bg.localCalls.set).toBe(0);
  });
});

describe('AC9 storage.local only; sync settings stay put', () => {
  it('never reads or writes storage.sync', async () => {
    const bg = boot();
    const syncBefore = structuredClone(bg.syncStore);
    await bg.api.fetchRates('USD');
    await bg.dispatch({ action: 'getRates', base: 'EUR' });
    await bg.dispatch({ action: 'forceRefresh', base: 'USD' });
    await bg.dispatch({ action: 'convert', amount: 5, from: 'GBP', to: 'JPY' });

    expect(bg.syncCalls).toEqual({ get: 0, set: 0, setKeys: [] });
    expect(bg.syncStore).toEqual(syncBefore);
    expect(bg.localCalls.get).toBeGreaterThan(0);
    expect(bg.localCalls.set).toBeGreaterThan(0);
    expect(Object.keys(bg.localStore).every((key) => key.startsWith('rates:'))).toBe(true);
  });
});

describe('AC12 conversion numbers match main for valid inputs', () => {
  const mainSource = execFileSync('git', ['show', 'origin/main:background.js'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const cases = [
    [0, 'USD', 'MXN'],
    [1, 'USD', 'EUR'],
    [100, 'USD', 'MXN'],
    [100, 'USD', 'USD'],
    [0.01, 'GBP', 'JPY'],
    [1234.56, 'EUR', 'USD'],
    [1_000_000, 'USD', 'GBP'],
  ];

  it.each(cases)('convertCurrency(%s, %s, %s) matches main', async (amount, from, to) => {
    const feature = boot();
    const main = bootBackground({
      source: mainSource,
      exportNames: ['fetchRates', 'convertCurrency', 'CURRENCY_SYMBOLS'],
    });
    main.network.setHandler(ratesFor);

    const featureResult = await feature.api.convertCurrency(amount, from, to);
    const mainResult = await main.api.convertCurrency(amount, from, to);
    expect(featureResult).toBe(mainResult);
    expect(featureResult).toBe(amount * TABLE[from][to]);
  });

  it('keeps the missing-currency error and the symbol map from main', async () => {
    const feature = boot();
    const main = bootBackground({
      source: mainSource,
      exportNames: ['fetchRates', 'convertCurrency', 'CURRENCY_SYMBOLS'],
    });
    main.network.setHandler(ratesFor);

    await expect(feature.api.convertCurrency(10, 'USD', 'XYZ')).rejects.toThrow('Currency not found');
    await expect(main.api.convertCurrency(10, 'USD', 'XYZ')).rejects.toThrow('Currency XYZ not found');
    expect(feature.api.CURRENCY_SYMBOLS).toEqual(main.api.CURRENCY_SYMBOLS);

    const featureSymbols = await feature.dispatch({ action: 'getSymbols' });
    const mainSymbols = await main.dispatch({ action: 'getSymbols' });
    expect(featureSymbols).toEqual(mainSymbols);
    expect(Object.keys(featureSymbols.symbols)).toEqual(Object.keys(main.api.CURRENCY_SYMBOLS));
  });
});

describe('messages and stale convert path', () => {
  it('getRates and forceRefresh keep their names and only rewrite the requested base', async () => {
    const bg = boot();
    const first = await bg.dispatch({ action: 'getRates', base: 'usd' });
    expect(first).toEqual({ success: true, rates: TABLE.USD, stale: false });
    await bg.api.fetchRates('EUR');
    const eurFetchedAt = bg.localStore['rates:EUR'].fetchedAt;
    bg.clock.advance(1000);
    const forced = await bg.dispatch({ action: 'forceRefresh', base: 'USD' });
    expect(forced.success).toBe(true);
    expect(forced.stale).toBe(false);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(bg.clock.now);
    expect(bg.localStore['rates:EUR'].fetchedAt).toBe(eurFetchedAt);
  });

  it('strips a stack-like error down to a single readable line', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    const response = await bg.dispatch({
      action: 'convert',
      amount: 1,
      from: 'USD',
      to: 'NOPE\n    at requestRates (background.js:61:11)',
    });
    expect(response.success).toBe(false);
    expect(response.error).toBe('Invalid currency');
    expect(response.error).not.toMatch(/background\.js|\n/);
  });

  it('rejects untrusted senders with Unauthorized and no fetch or storage write', async () => {
    const bg = boot();
    const request = { action: 'convert', amount: 100, from: 'USD', to: 'MXN' };

    for (const sender of [{}, { id: 'other-extension' }]) {
      const response = await bg.dispatch(request, sender);
      expect(response).toEqual({ success: false, error: 'Unauthorized' });
    }

    expect(bg.network.calls).toHaveLength(0);
    expect(bg.localCalls.set).toBe(0);
    expect(bg.syncCalls.set).toBe(0);
    expect(bg.localStore).toEqual({});
  });

  it('convert returns an error when a refresh of an expired entry fails', async () => {
    const bg = boot();
    bg.localStore['rates:USD'] = {
      rates: TABLE.USD,
      fetchedAt: bg.clock.now - THIRTY_MIN_MS,
    };
    const before = structuredClone(bg.localStore);
    bg.network.setHandler(async () => {
      throw new TypeError('Failed to fetch');
    });

    const response = await bg.dispatch({
      action: 'convert',
      amount: 100,
      from: 'USD',
      to: 'MXN',
    });
    const ratesResponse = await bg.dispatch({ action: 'getRates', base: 'USD' });

    expect(bg.localStore).toEqual(before);
    expect(response.success).toBe(false);
    expect(response.result).toBeUndefined();
    expect(typeof response.error).toBe('string');
    expect(response.error.length).toBeGreaterThan(0);
    expect(response.error).not.toMatch(/\n/);
    expect(response).toEqual({
      success: false,
      error: 'Rates are out of date and could not be refreshed. Try again later.',
    });
    expect(ratesResponse).toEqual({ success: true, rates: TABLE.USD, stale: true });
    expect(bg.localStore).toEqual(before);
  });
});
