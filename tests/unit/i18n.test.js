import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../helpers/load-background.js';
import { loadPopup, resultText } from '../helpers/load-popup.js';

const RATES = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
const SYNC = { sourceCurrency: 'USD', targetCurrency: 'MXN' };
const EN_HINT = 'Select any price on a webpage to convert it instantly.';
const ES_HINT = 'Selecciona cualquier precio en una página para convertirlo al instante.';

function successReply() {
  return { success: true, rates: RATES, stale: false };
}

function readEnMessages() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, '_locales/en/messages.json'), 'utf8'));
}

function readEsMessages() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, '_locales/es/messages.json'), 'utf8'));
}

function replacePlaceholder(text, placeholderName, value) {
  const token = `$${placeholderName.toLowerCase()}$`;
  const replacement = String(value);
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.slice(i, i + token.length).toLowerCase() === token) {
      out += replacement;
      i += token.length;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

function createI18n(messages, uiLanguage) {
  return {
    getUILanguage() {
      return uiLanguage;
    },
    getMessage(key, substitutions) {
      if (!Object.prototype.hasOwnProperty.call(messages, key)) return '';
      const entry = messages[key];
      let text = entry.message;
      if (entry.placeholders && substitutions !== undefined) {
        const subs = Array.isArray(substitutions) ? substitutions : [substitutions];
        for (const [name, def] of Object.entries(entry.placeholders)) {
          const match = /^\$(\d+)$/.exec(def.content);
          if (!match) continue;
          const index = Number(match[1]) - 1;
          text = replacePlaceholder(text, name, subs[index] ?? '');
        }
      }
      return text;
    },
  };
}

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

function leafElementsContaining(document, text) {
  return Array.from(document.body.querySelectorAll('*')).filter(
    (el) => el.children.length === 0 && el.textContent.includes(text),
  );
}

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for condition');
}

describe('i18n locale files and manifest', () => {
  it('keeps en and es message catalogs in exact key and placeholder parity', () => {
    const en = readEnMessages();
    const es = readEsMessages();

    const enKeys = Object.keys(en).sort();
    const esKeys = Object.keys(es).sort();
    expect(enKeys.length).toBeGreaterThan(0);
    expect(esKeys).toEqual(enKeys);

    for (const key of enKeys) {
      expect(typeof en[key].message).toBe('string');
      expect(en[key].message.trim().length).toBeGreaterThan(0);
      expect(typeof es[key].message).toBe('string');
      expect(es[key].message.trim().length).toBeGreaterThan(0);

      const enPlaceholders = en[key].placeholders;
      const esPlaceholders = es[key].placeholders;
      if (enPlaceholders || esPlaceholders) {
        expect(enPlaceholders).toBeDefined();
        expect(esPlaceholders).toBeDefined();
        expect(Object.keys(esPlaceholders).sort()).toEqual(Object.keys(enPlaceholders).sort());
        for (const placeholderName of Object.keys(enPlaceholders)) {
          expect(esPlaceholders[placeholderName].content).toBe(enPlaceholders[placeholderName].content);
        }
      }
    }

    expect(en.lastUpdated.placeholders).toEqual({ time: { content: '$1' } });
    expect(es.lastUpdated.placeholders).toEqual({ time: { content: '$1' } });
    expect(en.lastUpdatedRefreshed.placeholders).toEqual({ time: { content: '$1' } });
    expect(es.lastUpdatedRefreshed.placeholders).toEqual({ time: { content: '$1' } });
  });

  it('defines every i18n key referenced by popup.html, popup.js, and manifest.json in both locales', () => {
    const en = readEnMessages();
    const es = readEsMessages();

    const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
    const htmlDoc = new JSDOM(popupHtml).window.document;
    const htmlKeys = [];
    for (const attr of ['data-i18n', 'data-i18n-title', 'data-i18n-aria-label']) {
      for (const el of htmlDoc.querySelectorAll(`[${attr}]`)) {
        const value = el.getAttribute(attr);
        expect(value && value.trim().length).toBeGreaterThan(0);
        htmlKeys.push(value);
      }
    }
    expect(htmlKeys.length).toBeGreaterThan(0);

    const popupJs = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
    const jsKeys = [];
    for (const match of popupJs.matchAll(/(?<![.\w$])t\(\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      jsKeys.push(match[1]);
    }
    expect(jsKeys.length).toBeGreaterThan(0);

    const manifestRaw = fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8');
    const manifestKeys = [];
    for (const match of manifestRaw.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
      manifestKeys.push(match[1]);
    }
    expect(manifestKeys).toContain('extName');
    expect(manifestKeys).toContain('extDescription');

    const allKeys = new Set([...htmlKeys, ...jsKeys, ...manifestKeys]);
    for (const key of allKeys) {
      expect(Object.prototype.hasOwnProperty.call(en, key)).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(es, key)).toBe(true);
    }
  });

  it('sets default_locale to en and includes _locales/en', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    expect(manifest.default_locale).toBe('en');
    expect(fs.existsSync(path.join(ROOT, '_locales/en'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, '_locales/en/messages.json'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, '_locales/es/messages.json'))).toBe(true);
  });
});

describe('popup English fallback without chrome.i18n or on empty/throwing i18n', () => {
  function assertEnglishPopup(popup) {
    const { document } = popup;
    expect(document.documentElement.lang).toBe('en');
    expect(document.querySelector('.tagline').textContent.trim()).toBe('Real-time conversion');
    expect(document.querySelector('label[for="amount"]').textContent.trim()).toBe('Amount');
    expect(document.querySelector('label[for="fromCurrency"]').textContent.trim()).toBe('From');
    expect(document.querySelector('label[for="toCurrency"]').textContent.trim()).toBe('To');
    expect(document.querySelector('label[for="defaultSource"]').textContent.trim()).toBe('Default Source');
    expect(document.querySelector('label[for="defaultTarget"]').textContent.trim()).toBe('Default Target');

    const saveBtn = document.getElementById('saveSettings');
    expect(saveBtn.textContent.trim()).toBe('Save Settings');
    expect(saveBtn.querySelector('svg')).not.toBeNull();

    expect(leafElementsContaining(document, EN_HINT)).toHaveLength(1);
    expect(countOccurrences(document.body.textContent, EN_HINT)).toBe(1);

    const kofiLink = document.querySelector('a[href="https://ko-fi.com/rodolfomorelos"]');
    expect(kofiLink.textContent.trim()).toBe('Support on Ko-fi');

    const attributionLink = document.querySelector('a[href="https://www.exchangerate-api.com"]');
    expect(attributionLink.textContent).toBe('Rates By Exchange Rate API');
  }

  it('renders exact English strings when chrome.i18n is absent', async () => {
    const popup = await loadPopup({ handleMessage: () => successReply(), syncSeed: SYNC });
    assertEnglishPopup(popup);
    expect(resultText(popup.document).amount).toBe('350.00');
  });

  it('falls back to exact English strings when chrome.i18n.getMessage returns empty string', async () => {
    const emptyI18n = {
      getMessage: () => '',
      getUILanguage: () => 'en-US',
    };
    const popup = await loadPopup({
      handleMessage: () => successReply(),
      syncSeed: SYNC,
      i18n: emptyI18n,
    });
    assertEnglishPopup(popup);

    popup.document.getElementById('toCurrency').value = 'USD';
    popup.document.getElementById('toCurrency').dispatchEvent(new popup.window.Event('change'));
    expect(resultText(popup.document).rate).toBe('Same currency');

    const failed = await loadPopup({
      handleMessage: () => undefined,
      syncSeed: SYNC,
      i18n: emptyI18n,
    });
    expect(resultText(failed.document).updated).toBe('Rates unavailable');
    expect(resultText(failed.document).amount).toBe('Could not load exchange rates. Try again.');
  });

  it('does not break the popup when chrome.i18n throws', async () => {
    const throwingI18n = {
      getMessage() {
        throw new Error('i18n boom');
      },
      getUILanguage() {
        throw new Error('ui lang boom');
      },
    };
    const popup = await loadPopup({
      handleMessage: () => successReply(),
      syncSeed: SYNC,
      i18n: throwingI18n,
    });
    assertEnglishPopup(popup);
    expect(resultText(popup.document).amount).toBe('350.00');
  });
});

describe('popup Spanish localization', () => {
  it('renders Spanish static and dynamic strings while preserving icons and attribution', async () => {
    const es = readEsMessages();
    const spanishI18n = createI18n(es, 'es');
    const popup = await loadPopup({
      handleMessage: () => successReply(),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    const { document } = popup;

    expect(document.documentElement.lang).toBe('es');
    expect(document.querySelector('.tagline').textContent.trim()).toBe('Conversión en tiempo real');
    expect(document.querySelector('label[for="amount"]').textContent.trim()).toBe('Cantidad');
    expect(document.querySelector('label[for="fromCurrency"]').textContent.trim()).toBe('De');
    expect(document.querySelector('label[for="toCurrency"]').textContent.trim()).toBe('A');
    expect(document.getElementById('swapBtn').getAttribute('title')).toBe('Intercambiar monedas');
    expect(document.getElementById('refreshRates').getAttribute('title')).toBe('Actualizar tasas');
    expect(document.querySelector('label[for="defaultSource"]').textContent.trim()).toBe('Moneda de origen');
    expect(document.querySelector('label[for="defaultTarget"]').textContent.trim()).toBe('Moneda de destino');

    const kofiLink = document.querySelector('a[href="https://ko-fi.com/rodolfomorelos"]');
    expect(kofiLink.textContent.trim()).toBe('Apoyar en Ko-fi');
    expect(document.getElementById('kofiHelpBtn').getAttribute('aria-label')).toBe('Acerca de las donaciones en Ko-fi');
    expect(document.getElementById('kofiTooltip').textContent.trim()).toBe(es.kofiTooltip.message);

    expect(leafElementsContaining(document, ES_HINT)).toHaveLength(1);
    expect(countOccurrences(document.body.textContent, ES_HINT)).toBe(1);

    const attributionLink = document.querySelector('a[href="https://www.exchangerate-api.com"]');
    expect(attributionLink.textContent).toBe('Rates By Exchange Rate API');

    expect(resultText(document).updated).toMatch(/^Última actualización: /);

    document.getElementById('toCurrency').value = 'USD';
    document.getElementById('toCurrency').dispatchEvent(new popup.window.Event('change'));
    expect(resultText(document).rate).toBe('Misma moneda');

    document.getElementById('refreshRates').click();
    await popup.settle();
    expect(resultText(document).updated).toMatch(/^Última actualización: .+ ✓$/);

    const saveBtn = document.getElementById('saveSettings');
    expect(saveBtn.textContent.trim()).toBe('Guardar ajustes');
    expect(saveBtn.querySelector('svg')).not.toBeNull();

    saveBtn.click();
    expect(saveBtn.textContent.trim()).toBe('¡Guardado!');
    expect(saveBtn.querySelector('svg')).not.toBeNull();

    await waitFor(() => saveBtn.textContent.trim() === 'Guardar ajustes');
    expect(saveBtn.textContent.trim()).toBe('Guardar ajustes');
    expect(saveBtn.querySelector('svg')).not.toBeNull();
  });

  it('renders Spanish error strings and rates-unavailable state on failure', async () => {
    const es = readEsMessages();
    const spanishI18n = createI18n(es, 'es');

    const failed = await loadPopup({
      handleMessage: () => undefined,
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(failed.document).hasError).toBe(true);
    expect(resultText(failed.document).updated).toBe('Tasas no disponibles');
    expect(resultText(failed.document).amount).toBe(es.errorLoadRates.message);

    failed.document.getElementById('refreshRates').click();
    await failed.settle();
    expect(resultText(failed.document).updated).toBe(es.updateFailed.message);

    const stale = await loadPopup({
      handleMessage: () => ({ success: true, stale: true, rates: RATES }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(stale.document).hasError).toBe(true);
    expect(resultText(stale.document).amount).toBe(es.errorStaleRates.message);
  });

  it('localizes known background error strings in Spanish while keeping unknown short errors verbatim', async () => {
    const es = readEsMessages();
    const spanishI18n = createI18n(es, 'es');

    const rawConnectionError = 'Could not load exchange rates. Check your connection and try again.';
    const connectionFailed = await loadPopup({
      handleMessage: () => ({ success: false, error: rawConnectionError }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(connectionFailed.document).hasError).toBe(true);
    expect(resultText(connectionFailed.document).amount).toBe(es.errorCheckConnection.message);
    expect(resultText(connectionFailed.document).amount).toBe(
      'No se pudieron cargar las tasas de cambio. Revisa tu conexión e inténtalo de nuevo.',
    );
    expect(resultText(connectionFailed.document).amount).not.toBe(rawConnectionError);
    expect(resultText(connectionFailed.document).updated).toBe('Tasas no disponibles');

    const rawLoadError = 'Could not load exchange rates. Try again.';
    const loadFailed = await loadPopup({
      handleMessage: () => ({ success: false, error: rawLoadError }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(loadFailed.document).hasError).toBe(true);
    expect(resultText(loadFailed.document).amount).toBe(es.errorLoadRates.message);
    expect(resultText(loadFailed.document).amount).not.toBe(rawLoadError);
    expect(resultText(loadFailed.document).updated).toBe('Tasas no disponibles');

    const trimmedConnection = await loadPopup({
      handleMessage: () => ({ success: false, error: `  ${rawConnectionError}  ` }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(trimmedConnection.document).amount).toBe(es.errorCheckConnection.message);

    const staleLater = await loadPopup({
      handleMessage: () => ({
        success: false,
        error: 'Rates are out of date and could not be refreshed. Try again later.',
      }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(staleLater.document).hasError).toBe(true);
    expect(resultText(staleLater.document).amount).toBe(es.errorStaleRatesLater.message);
    expect(resultText(staleLater.document).updated).toBe('Tasas no disponibles');

    const invalidBase = await loadPopup({
      handleMessage: () => ({
        success: false,
        error: 'Enter a valid 3-letter currency code.',
      }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(invalidBase.document).hasError).toBe(true);
    expect(resultText(invalidBase.document).amount).toBe(es.errorInvalidBase.message);

    const unauthorized = await loadPopup({
      handleMessage: () => ({ success: false, error: 'Unauthorized' }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(unauthorized.document).hasError).toBe(true);
    expect(resultText(unauthorized.document).amount).toBe(es.errorUnauthorized.message);

    const unknownShort = await loadPopup({
      handleMessage: () => ({ success: false, error: 'Custom upstream message' }),
      syncSeed: SYNC,
      i18n: spanishI18n,
    });
    expect(resultText(unknownShort.document).hasError).toBe(true);
    expect(resultText(unknownShort.document).amount).toBe('Custom upstream message');
  });
});
