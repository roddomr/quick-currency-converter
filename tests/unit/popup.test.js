import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { API_PREFIX, DEFAULT_CACHE_TTL_MS, ROOT, bootBackground, okRates } from '../helpers/load-background.js';
import { formatMoney, loadPopup, resultText } from '../helpers/load-popup.js';

const RATES = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
const EUR_RATES = { USD: 1.087, EUR: 1, GBP: 0.86, JPY: 162.2, MXN: 3.81, CAD: 1.48, AUD: 1.66 };
const SYNC = { sourceCurrency: 'USD', targetCurrency: 'MXN', theme: 'dark' };

function successReply() {
  return { success: true, rates: RATES, stale: false };
}

async function open(handleMessage, syncSeed = SYNC) {
  return loadPopup({ handleMessage, syncSeed });
}

function view(popup) {
  return resultText(popup.document);
}

describe('AC10 a getRates failure is a readable result-area error', () => {
  const cases = [
    {
      name: 'runtime.lastError',
      reply: {
        __lastError: {
          message: 'Could not establish connection. Receiving end does not exist.\n    at popup.js:144:15',
        },
        response: undefined,
      },
      expected: 'Could not load exchange rates. Try again.',
    },
    {
      name: 'missing response',
      reply: undefined,
      expected: 'Could not load exchange rates. Try again.',
    },
    {
      name: 'offline / non-2xx message',
      reply: { success: false, error: 'Could not load exchange rates. Check your connection and try again.' },
      expected: 'Could not load exchange rates. Check your connection and try again.',
    },
    {
      name: 'bad payload',
      reply: { success: true, rates: null },
      expected: 'Could not load exchange rates. Check your connection and try again.',
    },
    {
      name: 'stack trace',
      reply: {
        success: false,
        error: 'TypeError: Failed to fetch\n    at requestRates (background.js:61:11)\n    at async fetchRates (background.js:90:13)',
      },
      expected: 'Could not load exchange rates. Check your connection and try again.',
    },
    {
      name: 'stale payload',
      reply: { success: true, stale: true, rates: { ...RATES, MXN: 12345.67 } },
      expected: 'Exchange rates are out of date and could not be refreshed. Try again.',
    },
  ];

  it.each(cases)('$name replaces the result and hides the placeholder', async ({ reply, expected }) => {
    const popup = await open(() => reply);
    const shown = view(popup);
    expect(shown.hasError).toBe(true);
    expect(shown.amount).toBe(expected);
    expect(shown.amount.trim().length).toBeGreaterThan(0);
    expect(shown.currency).toBe('');
    expect(shown.rate).toBe('');
    expect(shown.updated).toBe('Rates unavailable');
    expect(shown.gridEmpty).toBe(true);
    expect(shown.amount).not.toBe('0.00');
    expect(shown.amount).not.toBe('--');
    expect(shown.amount).not.toBe('1,234,567.00');
    expect(shown.amount).not.toMatch(/background\.js|popup\.js|TypeError|at /);
    expect(shown.rate).not.toContain('17.15');
  });

  it('shows a short single-line error and replaces a long one', async () => {
    const short = await open(() => ({ success: false, error: `  ${'retry now. '.repeat(10).trim()}  ` }));
    expect(view(short).amount).toBe('retry now. '.repeat(10).trim());
    expect(view(short).amount.length).toBeLessThanOrEqual(180);

    const exact = 'x'.repeat(180);
    const atLimit = await open(() => ({ success: false, error: exact }));
    expect(view(atLimit).amount).toBe(exact);

    const tooLong = await open(() => ({ success: false, error: 'x'.repeat(181) }));
    expect(view(tooLong).amount).toBe('Could not load exchange rates. Check your connection and try again.');
  });
});

describe('AC11 the error clears on the next success and the popup stays usable', () => {
  it('keeps the error while editing, then clears it and converts again', async () => {
    const replies = [
      { success: false, error: 'Could not load exchange rates. Check your connection and try again.' },
      successReply(),
    ];
    const popup = await open(() => replies.shift());
    const amount = popup.document.getElementById('amount');
    amount.value = '5';
    amount.dispatchEvent(new popup.window.Event('input'));

    let shown = view(popup);
    expect(shown.hasError).toBe(true);
    expect(shown.amount).toMatch(/Check your connection/);
    expect(shown.amount).not.toBe(formatMoney(17.5));

    popup.document.getElementById('fromCurrency').value = 'EUR';
    popup.document.getElementById('fromCurrency').dispatchEvent(new popup.window.Event('change'));
    await popup.settle();

    shown = view(popup);
    expect(shown.hasError).toBe(false);
    expect(shown.amount).toBe(formatMoney(5 * RATES.MXN));
    expect(shown.currency).toBe('MXN');
    expect(shown.rate).toBe('1 EUR = 3.5000 MXN');
    expect(shown.updated).toMatch(/^Last updated: /);
    expect(shown.gridEmpty).toBe(false);

    amount.value = '8';
    amount.dispatchEvent(new popup.window.Event('input'));
    expect(view(popup).amount).toBe(formatMoney(8 * RATES.MXN));
    expect(view(popup).hasError).toBe(false);
  });

  it('clears a stale error when refresh succeeds', async () => {
    const replies = [
      { success: true, stale: true, rates: { ...RATES, MXN: 99 } },
      successReply(),
    ];
    const popup = await open(() => replies.shift());
    expect(view(popup).amount).toMatch(/out of date/);
    expect(view(popup).amount).not.toBe(formatMoney(9900));

    popup.document.getElementById('refreshRates').click();
    await popup.settle();
    const shown = view(popup);
    expect(shown.hasError).toBe(false);
    expect(shown.amount).toBe(formatMoney(350));
    expect(shown.currency).toBe('MXN');
    expect(shown.updated).toMatch(/✓$/);
  });
});

describe('AC12 popup math for valid inputs is unchanged', () => {
  it('formats amount × rate the same way the popup always has', async () => {
    const popup = await open(() => successReply());
    const shown = view(popup);
    expect(shown.amount).toBe(formatMoney(100 * 3.5));
    expect(shown.amount).toBe('350.00');
    expect(shown.currency).toBe('MXN');
    expect(shown.rate).toBe('1 USD = 3.5000 MXN');

    const amount = popup.document.getElementById('amount');
    for (const value of ['1', '12', '12.5', '0', '200', '100']) {
      amount.value = value;
      amount.dispatchEvent(new popup.window.Event('input'));
      const numeric = Number.parseFloat(value) || 0;
      expect(view(popup).amount).toBe(formatMoney(numeric * RATES.MXN));
      expect(view(popup).hasError).toBe(false);
    }

    popup.document.getElementById('toCurrency').value = 'USD';
    popup.document.getElementById('toCurrency').dispatchEvent(new popup.window.Event('change'));
    expect(view(popup).amount).toBe('100.00');
    expect(view(popup).currency).toBe('USD');
    expect(view(popup).rate).toBe('Same currency');
  });
});

describe('AC9 popup settings stay on storage.sync', () => {
  it('saves settings through sync and does not touch storage.local', async () => {
    const popup = await open(() => successReply());
    expect(popup.syncStore).toEqual(SYNC);
    popup.document.getElementById('defaultSource').value = 'EUR';
    popup.document.getElementById('defaultTarget').value = 'GBP';
    popup.document.getElementById('saveSettings').click();
    expect(popup.syncStore).toEqual({
      sourceCurrency: 'EUR',
      targetCurrency: 'GBP',
      theme: 'dark',
    });
    expect(popup.messages.every((message) => message.action === 'getRates')).toBe(true);
  });
});

describe('popup wired to the background cache', () => {
  async function bootIntegrated(options = {}) {
    const bg = bootBackground({
      local: options.local,
      sync: SYNC,
      now: options.now,
    });
    bg.network.setHandler(options.handler || (async (url) => {
      const code = url.slice(API_PREFIX.length);
      const nextUpdateUnix = Math.floor((bg.clock.now + DEFAULT_CACHE_TTL_MS) / 1000);
      if (code === 'EUR') return okRates(EUR_RATES, { base_code: 'EUR', time_next_update_unix: nextUpdateUnix });
      if (code === 'USD') return okRates(RATES, { base_code: 'USD', time_next_update_unix: nextUpdateUnix });
      return okRates(RATES, { base_code: code, time_next_update_unix: nextUpdateUnix });
    }));
    const popup = await loadPopup({
      storage: bg.chrome.storage,
      handleMessage: (message) => bg.dispatch(message),
    });
    return { bg, popup };
  }

  it('shows the background rate, then a readable error, then a fresh result', async () => {
    const { bg, popup } = await bootIntegrated();
    expect(view(popup).amount).toBe('350.00');
    expect(bg.network.calls.map((call) => call.url)).toEqual([`${API_PREFIX}USD`]);
    expect(bg.syncStore).toEqual(SYNC);
    expect(bg.localStore.theme).toBeUndefined();

    bg.clock.advance(DEFAULT_CACHE_TTL_MS);
    bg.network.setHandler(async () => {
      throw new TypeError('Failed to fetch');
    });
    popup.document.getElementById('fromCurrency').value = 'EUR';
    popup.document.getElementById('fromCurrency').dispatchEvent(new popup.window.Event('change'));
    await popup.settle();

    expect(view(popup).hasError).toBe(true);
    expect(view(popup).amount).toMatch(/Check your connection|out of date|Try again/);
    expect(view(popup).amount).not.toMatch(/^\d/);
    expect(view(popup).rate).toBe('');
    expect(bg.localStore['rates:USD'].rates).toEqual(RATES);

    bg.network.setHandler(async (url) => {
      const code = url.slice(API_PREFIX.length);
      return okRates(code === 'EUR' ? EUR_RATES : RATES, {
        base_code: code,
        time_next_update_unix: Math.floor((bg.clock.now + DEFAULT_CACHE_TTL_MS) / 1000),
      });
    });
    popup.document.getElementById('refreshRates').click();
    await popup.settle();
    expect(view(popup).hasError).toBe(false);
    expect(view(popup).amount).toBe(formatMoney(100 * EUR_RATES.MXN));
    expect(view(popup).currency).toBe('MXN');
  });

  it('shows the out-of-date error instead of an expired cached rate', async () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const { bg, popup } = await bootIntegrated({
      now,
      local: {
        'rates:USD': {
          rates: { ...RATES, MXN: 99 },
          fetchedAt: now - DEFAULT_CACHE_TTL_MS,
          nextUpdateAt: now,
        },
      },
      handler: async () => {
        throw new TypeError('Failed to fetch');
      },
    });

    expect(view(popup).hasError).toBe(true);
    expect(view(popup).amount).toBe('Exchange rates are out of date and could not be refreshed. Try again.');
    expect(view(popup).amount).not.toBe(formatMoney(9900));
    expect(bg.localStore['rates:USD']).toEqual({
      rates: { ...RATES, MXN: 99 },
      fetchedAt: now - DEFAULT_CACHE_TTL_MS,
      nextUpdateAt: now,
    });
    expect(bg.syncStore).toEqual(SYNC);
  });

  it('switches bases independently and accepts a padded code', async () => {
    const { bg, popup } = await bootIntegrated();
    expect(bg.network.calls).toHaveLength(1);

    const from = popup.document.getElementById('fromCurrency');
    from.value = 'EUR';
    from.dispatchEvent(new popup.window.Event('change'));
    await popup.settle();
    expect(view(popup).amount).toBe(formatMoney(100 * EUR_RATES.MXN));
    expect(bg.network.calls.map((call) => call.url)).toEqual([
      `${API_PREFIX}USD`,
      `${API_PREFIX}EUR`,
    ]);

    from.value = 'USD';
    from.dispatchEvent(new popup.window.Event('change'));
    await popup.settle();
    expect(view(popup).amount).toBe('350.00');
    expect(bg.network.calls).toHaveLength(2);

    const option = popup.document.createElement('option');
    option.value = ' eur ';
    option.textContent = 'padded';
    from.appendChild(option);
    from.value = ' eur ';
    from.dispatchEvent(new popup.window.Event('change'));
    await popup.settle();
    expect(view(popup).hasError).toBe(false);
    expect(view(popup).amount).toBe(formatMoney(100 * EUR_RATES.MXN));
    expect(bg.network.calls).toHaveLength(2);
    expect(bg.localStore['rates: eur ']).toBeUndefined();
    expect(bg.localStore['rates:EUR']).toBeTruthy();
  });

  it('a new worker serves the popup from storage without a fetch', async () => {
    const first = await bootIntegrated();
    expect(view(first.popup).amount).toBe('350.00');
    const savedLocal = structuredClone(first.bg.localStore);
    const savedSync = structuredClone(first.bg.syncStore);

    const restarted = bootBackground({
      local: savedLocal,
      sync: savedSync,
      now: first.bg.clock.now + 60_000,
    });
    restarted.network.setHandler(async () => {
      throw new Error('should not fetch inside TTL');
    });
    const popup = await loadPopup({
      storage: restarted.chrome.storage,
      handleMessage: (message) => restarted.dispatch(message),
    });

    expect(restarted.network.calls).toHaveLength(0);
    expect(view(popup).hasError).toBe(false);
    expect(view(popup).amount).toBe('350.00');
    expect(view(popup).currency).toBe('MXN');
  });

  it('rejects an invalid base without fetching', async () => {
    const { bg, popup } = await bootIntegrated();
    const from = popup.document.getElementById('fromCurrency');
    const option = popup.document.createElement('option');
    option.value = 'US';
    option.textContent = 'bad';
    from.appendChild(option);
    from.value = 'US';
    from.dispatchEvent(new popup.window.Event('change'));
    await popup.settle();

    expect(view(popup).hasError).toBe(true);
    expect(view(popup).amount).toBe('Enter a valid 3-letter currency code.');
    expect(bg.network.calls.map((call) => call.url)).toEqual([`${API_PREFIX}USD`]);
    expect(bg.localStore['rates:US']).toBeUndefined();
  });
});

describe('popup attribution link', () => {
  it('renders the required static ExchangeRate-API attribution link with safe attributes', async () => {
    const popup = await open(() => successReply());
    const link = popup.document.querySelector('a[href="https://www.exchangerate-api.com"]');
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('https://www.exchangerate-api.com');
    expect(link.getAttribute('target')).toBe('_blank');
    const relTokens = (link.getAttribute('rel') || '').trim().split(/\s+/);
    expect(relTokens).toContain('noopener');
    expect(relTokens).toContain('noreferrer');
    expect(link.textContent).toBe('Rates By Exchange Rate API');
    expect(popup.document.querySelectorAll('img, iframe, script[src^="http"]')).toHaveLength(0);
  });
});

describe('popup Ko-fi support link and tooltip', () => {
  it('renders the Ko-fi link, ? button, and hidden tooltip with expected attributes and copy', async () => {
    const popup = await open(() => successReply());
    const link = popup.document.querySelector('a[href="https://ko-fi.com/rodolfomorelos"]');
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('https://ko-fi.com/rodolfomorelos');
    expect(link.getAttribute('target')).toBe('_blank');
    const relTokens = (link.getAttribute('rel') || '').trim().split(/\s+/);
    expect(relTokens).toContain('noopener');
    expect(relTokens).toContain('noreferrer');
    expect(link.textContent.trim()).toBe('Support on Ko-fi');

    const btn = popup.document.getElementById('kofiHelpBtn');
    const tooltip = popup.document.getElementById('kofiTooltip');
    expect(btn).not.toBeNull();
    expect(tooltip).not.toBeNull();
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('type')).toBe('button');
    expect(btn.textContent.trim()).toBe('?');
    expect((btn.getAttribute('aria-label') || '').trim().length).toBeGreaterThan(0);
    expect(btn.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    expect(tooltip.getAttribute('role')).toBe('tooltip');
    expect(tooltip.hidden).toBe(true);
    expect(tooltip.hasAttribute('hidden')).toBe(true);
    expect(tooltip.textContent).toMatch(/one-time/i);
    expect(tooltip.textContent).toMatch(/monthly/i);
    expect(tooltip.textContent).toMatch(/maintain/i);
    expect(tooltip.textContent).toMatch(/new ideas/i);
  });

  it('shows and hides the tooltip on hover and focus while syncing aria-expanded', async () => {
    const popup = await open(() => successReply());
    const btn = popup.document.getElementById('kofiHelpBtn');
    const tooltip = popup.document.getElementById('kofiTooltip');

    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    btn.dispatchEvent(new popup.window.MouseEvent('mouseenter'));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    btn.dispatchEvent(new popup.window.MouseEvent('mouseleave'));
    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    btn.dispatchEvent(new popup.window.FocusEvent('focus'));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    btn.dispatchEvent(new popup.window.FocusEvent('blur'));
    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('pins open on click across mouseleave/blur and closes on second click, Escape, or outside click', async () => {
    const popup = await open(() => successReply());
    const btn = popup.document.getElementById('kofiHelpBtn');
    const tooltip = popup.document.getElementById('kofiTooltip');

    btn.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    btn.dispatchEvent(new popup.window.MouseEvent('mouseleave'));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    btn.dispatchEvent(new popup.window.FocusEvent('blur'));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    btn.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    btn.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    popup.document.dispatchEvent(new popup.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    btn.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    tooltip.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
    expect(tooltip.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    popup.document.body.dispatchEvent(new popup.window.MouseEvent('click', { bubbles: true }));
    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    btn.dispatchEvent(new popup.window.MouseEvent('mouseenter'));
    expect(tooltip.hidden).toBe(false);
    popup.document.dispatchEvent(new popup.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tooltip.hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps popup CSP clean with only popup.js, no inline handlers, and no img/iframe elements', async () => {
    const popup = await open(() => successReply());
    const rawHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
    const rawDoc = new JSDOM(rawHtml).window.document;

    const scripts = Array.from(rawDoc.querySelectorAll('script'));
    expect(scripts).toHaveLength(1);
    expect(scripts[0].getAttribute('src')).toBe('popup.js');
    expect(scripts[0].textContent.trim()).toBe('');

    expect(popup.document.querySelectorAll('img, iframe')).toHaveLength(0);

    const inlineHandlers = Array.from(popup.document.querySelectorAll('*'))
      .flatMap((el) => Array.from(el.attributes).map((attr) => attr.name.toLowerCase()))
      .filter((name) => name.startsWith('on'));
    expect(inlineHandlers).toEqual([]);
  });
});
