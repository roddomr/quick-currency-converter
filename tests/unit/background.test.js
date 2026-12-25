import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  DEFAULT_CACHE_TTL_MS,
  MAX_CACHE_TTL_MS,
  ROOT,
  bootBackground,
  okRates,
} from '../helpers/load-background.js';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

const TABLE = {
  USD: { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 },
  EUR: { USD: 1.087, EUR: 1, GBP: 0.86, JPY: 162.2, MXN: 3.81, CAD: 1.48, AUD: 1.66 },
  GBP: { USD: 1.27, EUR: 1.16, GBP: 1, JPY: 188.9, MXN: 4.44, CAD: 1.72, AUD: 1.94 },
};

function ratesForClock(clock, ttlMs = DEFAULT_CACHE_TTL_MS) {
  return (url) => {
    if (!url.startsWith(API_PREFIX)) throw new Error(`unexpected rate url ${url}`);
    const code = url.slice(API_PREFIX.length);
    if (!TABLE[code]) throw new Error(`unexpected rate url ${url}`);
    return okRates(TABLE[code], {
      base_code: code,
      time_next_update_unix: Math.floor((clock.now + ttlMs) / 1000),
    });
  };
}

function ratesForMain(url) {
  const code = new URL(url).pathname.split('/').pop();
  if (!TABLE[code]) throw new Error(`unexpected rate url ${url}`);
  return okRates(TABLE[code], { base_code: code });
}

function boot(ttlMs = DEFAULT_CACHE_TTL_MS) {
  const bg = bootBackground({
    sync: { sourceCurrency: 'EUR', targetCurrency: 'JPY', theme: 'dark' },
  });
  bg.network.setHandler(ratesForClock(bg.clock, ttlMs));
  return bg;
}

const badFetches = [
  ['network error', async () => {
    throw new TypeError('Failed to fetch');
  }],
  ['HTTP 429', async () => ({
    ok: false,
    status: 429,
    json: async () => ({ result: 'error', 'error-type': 'quota-reached' }),
  })],
  ['non-2xx', async () => ({
    ok: false,
    status: 503,
    json: async () => ({ result: 'success', base_code: 'USD', rates: { MXN: 999 } }),
  })],
  ['invalid JSON', async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON at position 0');
    },
  })],
  ['result error', async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      result: 'error',
      'error-type': 'unsupported-code',
      rates: { MXN: 999 },
    }),
  })],
  ['missing result', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ base_code: 'USD', rates: { MXN: 999 } }),
  })],
  ['base_code mismatch', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ result: 'success', base_code: 'EUR', rates: { MXN: 999 } }),
  })],
  ['missing rates object', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ result: 'success', base_code: 'USD', time_last_update_unix: 1 }),
  })],
  ['rates null', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ result: 'success', base_code: 'USD', rates: null }),
  })],
  ['rates array', async () => ({
    ok: true,
    status: 200,
    json: async () => ({ result: 'success', base_code: 'USD', rates: [{ MXN: 1 }] }),
  })],
  ['null response', async () => null],
];

describe('AC1 one storage key per base, no cache globals', () => {
  it('stores rates:<BASE> as { rates, fetchedAt, nextUpdateAt } and fetches v6 cleanly', async () => {
    const bg = boot(SIX_HOURS_MS);
    const result = await bg.api.fetchRates('USD');

    expect(result).toEqual({ rates: TABLE.USD, stale: false });
    expect(bg.api.EXCHANGE_API_URL).toBe('https://open.er-api.com/v6/latest/');
    expect(bg.api.DEFAULT_CACHE_TTL_MS).toBe(DEFAULT_CACHE_TTL_MS);
    expect(bg.api.MAX_CACHE_TTL_MS).toBe(MAX_CACHE_TTL_MS);
    expect(bg.network.calls).toEqual([{ url: `${API_PREFIX}USD`, options: undefined }]);
    expect(Object.keys(bg.localStore)).toEqual(['rates:USD']);
    expect(Object.keys(bg.localStore['rates:USD']).sort()).toEqual([
      'fetchedAt',
      'nextUpdateAt',
      'rates',
    ]);
    expect(bg.localStore['rates:USD']).toEqual({
      rates: TABLE.USD,
      fetchedAt: bg.clock.now,
      nextUpdateAt: bg.clock.now + SIX_HOURS_MS,
    });
    expect(bg.localCalls.setKeys).toEqual([['rates:USD']]);
    expect(bg.context.ratesCache).toBeUndefined();
    expect(bg.context.lastFetchTime).toBeUndefined();
  });

  it('keeps a separate key when a second base is fetched', async () => {
    const bg = boot(SIX_HOURS_MS);
    await bg.api.fetchRates('USD');
    bg.clock.advance(1000);
    await bg.api.fetchRates('EUR');

    expect(Object.keys(bg.localStore).sort()).toEqual(['rates:EUR', 'rates:USD']);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(bg.clock.now - 1000);
    expect(bg.localStore['rates:USD'].nextUpdateAt).toBe(bg.clock.now - 1000 + SIX_HOURS_MS);
    expect(bg.localStore['rates:EUR']).toEqual({
      rates: TABLE.EUR,
      fetchedAt: bg.clock.now,
      nextUpdateAt: bg.clock.now + SIX_HOURS_MS,
    });
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
    ]);
  });
});

describe('AC2 fresh entries skip the network until nextUpdateAt', () => {
  it('does not fetch again before nextUpdateAt (including nextUpdateAt - 1)', async () => {
    const bg = boot(SIX_HOURS_MS);
    await bg.api.fetchRates('USD');
    const { fetchedAt, nextUpdateAt } = bg.localStore['rates:USD'];

    for (const now of [fetchedAt, fetchedAt + 1, fetchedAt + 60_000, nextUpdateAt - 1]) {
      bg.clock.set(now);
      const result = await bg.api.fetchRates('USD');
      expect(result).toEqual({ rates: TABLE.USD, stale: false });
    }

    expect(bg.network.calls).toHaveLength(1);
    expect(bg.localCalls.set).toBe(1);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(fetchedAt);
    expect(bg.localStore['rates:USD'].nextUpdateAt).toBe(nextUpdateAt);
  });
});

describe('AC3 entries at or past nextUpdateAt expire and only that base is rewritten', () => {
  it('fetches exactly once at the boundary now === nextUpdateAt and overwrites only that key', async () => {
    const bg = boot(SIX_HOURS_MS);
    await bg.api.fetchRates('USD');
    bg.clock.advance(1000);
    await bg.api.fetchRates('EUR');
    const usdNextUpdateAt = bg.localStore['rates:USD'].nextUpdateAt;
    const eurBefore = structuredClone(bg.localStore['rates:EUR']);

    bg.clock.set(usdNextUpdateAt);
    bg.network.setHandler(async (url) => {
      expect(url).toBe(`${API_PREFIX}USD`);
      return okRates(
        { ...TABLE.USD, MXN: 8 },
        {
          base_code: 'USD',
          time_next_update_unix: Math.floor((bg.clock.now + SIX_HOURS_MS) / 1000),
        },
      );
    });
    const callsBefore = bg.network.calls.length;

    const result = await bg.api.fetchRates('USD');

    expect(bg.network.calls).toHaveLength(callsBefore + 1);
    expect(bg.network.calls.at(-1).url).toBe(`${API_PREFIX}USD`);
    expect(result).toEqual({ rates: { ...TABLE.USD, MXN: 8 }, stale: false });
    expect(bg.localStore['rates:USD']).toEqual({
      rates: { ...TABLE.USD, MXN: 8 },
      fetchedAt: bg.clock.now,
      nextUpdateAt: bg.clock.now + SIX_HOURS_MS,
    });
    expect(bg.localStore['rates:EUR']).toEqual(eurBefore);
    expect(bg.localCalls.setKeys.at(-1)).toEqual(['rates:USD']);
  });

  it('still refetches when now is past nextUpdateAt', async () => {
    const bg = boot(SIX_HOURS_MS);
    await bg.api.fetchRates('GBP');
    bg.clock.set(bg.localStore['rates:GBP'].nextUpdateAt + 1);
    await bg.api.fetchRates('GBP');
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}GBP`,
      `${API_PREFIX}GBP`,
    ]);
  });
});

describe('time_next_update_unix bounds and v6 payload validation', () => {
  it('uses time_next_update_unix when valid and below 48h', async () => {
    const bg = boot();
    const targetMs = bg.clock.now + 12 * 60 * 60 * 1000;
    bg.network.setHandler(async () => okRates(TABLE.USD, {
      base_code: 'USD',
      time_next_update_unix: targetMs / 1000,
    }));

    await bg.api.fetchRates('USD');
    expect(bg.localStore['rates:USD'].nextUpdateAt).toBe(targetMs);
  });

  it('accepts time_next_update_unix at exactly 48h and clamps values above 48h', async () => {
    const bg = boot();
    const exact48h = bg.clock.now + MAX_CACHE_TTL_MS;
    bg.network.setHandler(async () => okRates(TABLE.USD, {
      base_code: 'USD',
      time_next_update_unix: exact48h / 1000,
    }));
    await bg.api.fetchRates('USD');
    expect(bg.localStore['rates:USD'].nextUpdateAt).toBe(exact48h);

    const farFuture = bg.clock.now + 72 * 60 * 60 * 1000;
    bg.network.setHandler(async () => okRates(TABLE.EUR, {
      base_code: 'EUR',
      time_next_update_unix: farFuture / 1000,
    }));
    await bg.api.fetchRates('EUR');
    expect(bg.localStore['rates:EUR'].nextUpdateAt).toBe(bg.clock.now + MAX_CACHE_TTL_MS);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['string', '1800000000'],
    ['boolean', true],
    ['object', {}],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['zero', 0],
    ['negative', -100],
    ['equal to fetchedAt', 'NOW'],
    ['in the past (< fetchedAt)', 'PAST'],
  ])('falls back to 24h when time_next_update_unix is %s', async (_label, raw) => {
    const bg = boot();
    const value = raw === 'NOW'
      ? bg.clock.now / 1000
      : raw === 'PAST'
        ? bg.clock.now / 1000 - 60
        : raw;

    bg.network.setHandler(async () => {
      const extra = value === undefined
        ? { base_code: 'USD' }
        : { base_code: 'USD', time_next_update_unix: value };
      return okRates(TABLE.USD, extra);
    });

    await bg.api.fetchRates('USD');
    expect(bg.localStore['rates:USD']).toEqual({
      rates: TABLE.USD,
      fetchedAt: bg.clock.now,
      nextUpdateAt: bg.clock.now + DEFAULT_CACHE_TTL_MS,
    });
  });

  it('allows responses when base_code is omitted and rejects base_code mismatches', async () => {
    const bg = boot();
    bg.network.setHandler(async () => okRates(TABLE.USD, {
      time_next_update_unix: (bg.clock.now + SIX_HOURS_MS) / 1000,
    }));

    const ok = await bg.api.fetchRates('USD');
    expect(ok).toEqual({ rates: TABLE.USD, stale: false });

    for (const badBase of ['EUR', 'usd', '', null, 123]) {
      bg.localStore['rates:GBP'] = undefined;
      delete bg.localStore['rates:GBP'];
      bg.network.setHandler(async () => okRates(TABLE.GBP, { base_code: badBase }));
      await expect(bg.api.fetchRates('GBP')).rejects.toThrow(
        'Could not load exchange rates. Check your connection and try again.',
      );
      expect(bg.localStore['rates:GBP']).toBeUndefined();
    }
  });

  it('never leaks raw API error-type strings to user-facing errors', async () => {
    const bg = boot();
    bg.network.setHandler(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        result: 'error',
        'error-type': 'sensitive-internal-error-type',
      }),
    }));

    const response = await bg.dispatch({ action: 'getRates', base: 'USD' });
    expect(response).toEqual({
      success: false,
      error: 'Could not load exchange rates. Check your connection and try again.',
    });
    expect(response.error).not.toContain('sensitive-internal-error-type');
    expect(bg.localStore).toEqual({});
  });
});

describe('AC4 bases do not refresh each other', () => {
  it('an EUR fetch does not touch USD, and a later USD refresh does not make EUR fresh', async () => {
    const bg = boot(SIX_HOURS_MS);
    await bg.api.fetchRates('USD');
    const usdFetchedAt = bg.clock.now;
    const usdNextUpdateAt = bg.localStore['rates:USD'].nextUpdateAt;

    bg.clock.advance(5 * 60 * 60 * 1000);
    await bg.api.fetchRates('EUR');
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(usdFetchedAt);
    expect(bg.localStore['rates:USD'].nextUpdateAt).toBe(usdNextUpdateAt);
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
    ]);

    bg.clock.set(usdNextUpdateAt);
    await bg.api.fetchRates('USD');
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
      `${API_PREFIX}USD`,
    ]);
    expect(bg.localStore['rates:EUR'].fetchedAt).toBe(usdFetchedAt + 5 * 60 * 60 * 1000);

    const callsAfterUsd = bg.network.calls.length;
    await bg.api.fetchRates('EUR');
    expect(bg.network.calls).toHaveLength(callsAfterUsd);
  });
});

describe('AC5 the cache survives a service worker restart', () => {
  it('serves storage to a new worker before nextUpdateAt and refetches at nextUpdateAt', async () => {
    const first = boot(SIX_HOURS_MS);
    await first.api.fetchRates('USD');
    expect(first.network.calls).toHaveLength(1);
    const { fetchedAt, nextUpdateAt } = first.localStore['rates:USD'];

    const restartedFresh = bootBackground({
      local: structuredClone(first.localStore),
      sync: structuredClone(first.syncStore),
      now: nextUpdateAt - 1,
    });
    restartedFresh.network.setHandler(async () => {
      throw new Error('restarted worker should not fetch');
    });

    const result = await restartedFresh.api.fetchRates('USD');
    expect(restartedFresh.network.calls).toHaveLength(0);
    expect(result).toEqual({ rates: TABLE.USD, stale: false });
    expect(restartedFresh.localStore['rates:USD'].fetchedAt).toBe(fetchedAt);
    expect(restartedFresh.localStore['rates:USD'].nextUpdateAt).toBe(nextUpdateAt);
    expect(restartedFresh.context.ratesCache).toBeUndefined();
    expect(restartedFresh.context.lastFetchTime).toBeUndefined();

    const restartedExpired = bootBackground({
      local: structuredClone(first.localStore),
      sync: structuredClone(first.syncStore),
      now: nextUpdateAt,
    });
    restartedExpired.network.setHandler(ratesForClock(restartedExpired.clock, SIX_HOURS_MS));

    const refreshed = await restartedExpired.api.fetchRates('USD');
    expect(restartedExpired.network.calls).toHaveLength(1);
    expect(refreshed).toEqual({ rates: TABLE.USD, stale: false });
    expect(restartedExpired.localStore['rates:USD'].fetchedAt).toBe(nextUpdateAt);
    expect(restartedExpired.localStore['rates:USD'].nextUpdateAt).toBe(nextUpdateAt + SIX_HOURS_MS);
  });
});

describe('AC6 bad responses are not cached', () => {
  it.each(badFetches)('expired good entry + %s returns stale:true and does not write', async (_label, handler) => {
    const bg = boot();
    const fetchedAt = bg.clock.now - DEFAULT_CACHE_TTL_MS;
    const nextUpdateAt = bg.clock.now;
    bg.localStore['rates:USD'] = { rates: TABLE.USD, fetchedAt, nextUpdateAt };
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
    expect(bg.localCalls.set).toBe(0);
    expect(bg.network.calls).toHaveLength(1);

    const response = await bg.dispatch({ action: 'getRates', base: 'USD' });
    expect(response).toEqual({
      success: false,
      error: 'Could not load exchange rates. Check your connection and try again.',
    });
    expect(bg.localStore).toEqual({});
    expect(bg.localCalls.set).toBe(0);
  });

  it('getRates and forceRefresh report stale:true for a failed refresh of an expired entry', async () => {
    const bg = boot();
    bg.localStore['rates:USD'] = {
      rates: TABLE.USD,
      fetchedAt: bg.clock.now - DEFAULT_CACHE_TTL_MS,
      nextUpdateAt: bg.clock.now,
    };
    const before = structuredClone(bg.localStore);
    bg.network.setHandler(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ result: 'error', 'error-type': 'quota-reached' }),
    }));

    const getRes = await bg.dispatch({ action: 'getRates', base: 'USD' });
    const forceRes = await bg.dispatch({ action: 'forceRefresh', base: 'USD' });
    expect(getRes).toEqual({ success: true, rates: TABLE.USD, stale: true });
    expect(forceRes).toEqual({ success: true, rates: TABLE.USD, stale: true });
    expect(bg.localCalls.set).toBe(0);
    expect(bg.localStore).toEqual(before);
  });

  it('a forced refresh that fails leaves a fresh entry unchanged', async () => {
    const bg = boot();
    await bg.api.fetchRates('USD');
    const before = structuredClone(bg.localStore);
    bg.network.setHandler(async () => ({ ok: false, status: 500, json: async () => ({ result: 'success', rates: { MXN: 1 } }) }));

    const result = await bg.api.fetchRates('USD', { force: true });
    expect(result).toEqual({ rates: TABLE.USD, stale: true });
    expect(bg.localStore).toEqual(before);
  });
});

describe('AC7 corrupt and legacy v4 entries are misses and do not throw', () => {
  const baseNow = Date.UTC(2026, 0, 1, 12, 0, 0);
  const validFetchedAt = baseNow - 60_000;
  const validNextUpdateAt = baseNow + SIX_HOURS_MS;

  const samples = [
    ['missing', undefined],
    ['null', null],
    ['string', 'rates:USD'],
    ['number', 5],
    ['array', []],
    ['legacy v4 entry (missing nextUpdateAt)', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt }],
    ['no fetchedAt', { rates: { MXN: 3.5 }, nextUpdateAt: validNextUpdateAt }],
    ['string fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: '1700000000000', nextUpdateAt: validNextUpdateAt }],
    ['NaN fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: Number.NaN, nextUpdateAt: validNextUpdateAt }],
    ['Infinity fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: Number.POSITIVE_INFINITY, nextUpdateAt: validNextUpdateAt }],
    ['null nextUpdateAt', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: null }],
    ['string nextUpdateAt', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: String(validNextUpdateAt) }],
    ['NaN nextUpdateAt', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: Number.NaN }],
    ['Infinity nextUpdateAt', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: Number.POSITIVE_INFINITY }],
    ['nextUpdateAt equal to fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: validFetchedAt }],
    ['nextUpdateAt before fetchedAt', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: validFetchedAt - 1 }],
    ['nextUpdateAt beyond fetchedAt + 48h', { rates: { MXN: 3.5 }, fetchedAt: validFetchedAt, nextUpdateAt: validFetchedAt + MAX_CACHE_TTL_MS + 1 }],
    ['nextUpdateAt beyond now + 48h', { rates: { MXN: 3.5 }, fetchedAt: baseNow, nextUpdateAt: baseNow + MAX_CACHE_TTL_MS + 1 }],
    ['array rates', { rates: [], fetchedAt: validFetchedAt, nextUpdateAt: validNextUpdateAt }],
    ['null rates', { rates: null, fetchedAt: validFetchedAt, nextUpdateAt: validNextUpdateAt }],
    ['missing rates', { fetchedAt: validFetchedAt, nextUpdateAt: validNextUpdateAt }],
  ];

  it.each(samples)('treats %s as a miss and writes v6 shape', async (_label, value) => {
    const bg = boot(SIX_HOURS_MS);
    if (value !== undefined) bg.localStore['rates:USD'] = value;
    const result = await bg.api.fetchRates('USD');
    expect(result.stale).toBe(false);
    expect(result.rates).toEqual(TABLE.USD);
    expect(bg.network.calls).toHaveLength(1);
    expect(bg.localStore['rates:USD']).toEqual({
      rates: TABLE.USD,
      fetchedAt: bg.clock.now,
      nextUpdateAt: bg.clock.now + SIX_HOURS_MS,
    });
  });

  it('treats a legacy v4 entry as unusable when the refresh fails', async () => {
    const bg = boot();
    const legacy = { rates: { MXN: 99 }, fetchedAt: bg.clock.now - 60_000 };
    bg.localStore['rates:USD'] = structuredClone(legacy);
    bg.network.setHandler(async () => {
      throw new Error('offline');
    });

    await expect(bg.api.fetchRates('USD')).rejects.toThrow(
      'Could not load exchange rates. Check your connection and try again.',
    );
    expect(bg.localCalls.set).toBe(0);
    expect(bg.localStore['rates:USD']).toEqual(legacy);
  });

  it('treats a future fetchedAt as a miss, including when the refresh fails', async () => {
    const bg = boot(SIX_HOURS_MS);
    const future = bg.clock.now + 60_000;
    bg.localStore['rates:USD'] = {
      rates: { MXN: 99 },
      fetchedAt: future,
      nextUpdateAt: future + SIX_HOURS_MS,
    };

    const fresh = await bg.api.fetchRates('USD');
    expect(fresh.stale).toBe(false);
    expect(bg.network.calls).toHaveLength(1);

    const futureEntry = {
      rates: { MXN: 99 },
      fetchedAt: bg.clock.now + 60_000,
      nextUpdateAt: bg.clock.now + 60_000 + SIX_HOURS_MS,
    };
    bg.localStore['rates:USD'] = structuredClone(futureEntry);
    bg.network.setHandler(async () => {
      throw new Error('offline');
    });
    await expect(bg.api.fetchRates('USD')).rejects.toThrow(/could not load exchange rates/i);
    expect(bg.localStore['rates:USD']).toEqual(futureEntry);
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
    bg.localStore['rates:USD'] = {
      rates: TABLE.USD,
      fetchedAt: bg.clock.now,
      nextUpdateAt: bg.clock.now + DEFAULT_CACHE_TTL_MS,
    };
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
    main.network.setHandler(ratesForMain);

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
    main.network.setHandler(ratesForMain);

    await expect(feature.api.convertCurrency(10, 'USD', 'XYZ')).rejects.toThrow('Currency not found');
    await expect(main.api.convertCurrency(10, 'USD', 'XYZ')).rejects.toThrow('Currency not found');
    expect(feature.api.CURRENCY_SYMBOLS).toEqual(main.api.CURRENCY_SYMBOLS);

    const featureSymbols = await feature.dispatch({ action: 'getSymbols' });
    const mainSymbols = await main.dispatch({ action: 'getSymbols' });
    expect(featureSymbols).toEqual(mainSymbols);
    expect(Object.keys(featureSymbols.symbols)).toEqual(Object.keys(main.api.CURRENCY_SYMBOLS));
  });
});

describe('messages and stale convert path', () => {
  it('getRates and forceRefresh keep their names and only rewrite the requested base', async () => {
    const bg = boot(SIX_HOURS_MS);
    const first = await bg.dispatch({ action: 'getRates', base: 'usd' });
    expect(first).toEqual({ success: true, rates: TABLE.USD, stale: false });
    await bg.api.fetchRates('EUR');
    const eurBefore = structuredClone(bg.localStore['rates:EUR']);
    bg.clock.advance(1000);
    const forced = await bg.dispatch({ action: 'forceRefresh', base: 'USD' });
    expect(forced.success).toBe(true);
    expect(forced.stale).toBe(false);
    expect(bg.localStore['rates:USD'].fetchedAt).toBe(bg.clock.now);
    expect(bg.localStore['rates:USD'].nextUpdateAt).toBe(bg.clock.now + SIX_HOURS_MS);
    expect(bg.localStore['rates:EUR']).toEqual(eurBefore);
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
      `${API_PREFIX}USD`,
    ]);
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
      fetchedAt: bg.clock.now - DEFAULT_CACHE_TTL_MS,
      nextUpdateAt: bg.clock.now,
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
