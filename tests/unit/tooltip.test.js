import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CACHE_TTL_MS, ROOT, bootBackground } from '../helpers/load-background.js';

const TABLE = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };

function loadContent(handleMessage) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><p id="price">$100</p></body></html>', {
    url: 'https://example.com/prices',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  let lastError = null;
  window.chrome = {
    runtime: {
      id: 'qa-extension',
      get lastError() {
        return lastError;
      },
      sendMessage(message, callback) {
        Promise.resolve(handleMessage(message))
          .then((response) => {
            lastError = null;
            callback(response);
          })
          .catch((error) => {
            lastError = { message: String(error.message || error) };
            callback(undefined);
            lastError = null;
          });
      },
    },
    storage: {
      sync: {
        get(_keys, callback) {
          callback({});
        },
      },
      onChanged: {
        addListener() {},
      },
    },
  };
  const script = window.document.createElement('script');
  script.textContent = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  window.document.body.appendChild(script);
  window.getSelection = () => ({
    toString() {
      return '$100';
    },
  });
  return window;
}

describe('content script tooltip', () => {
  it('shows the stale-convert error and not a converted number', async () => {
    const bg = bootBackground();
    bg.localStore['rates:USD'] = {
      rates: TABLE,
      fetchedAt: bg.clock.now - DEFAULT_CACHE_TTL_MS,
      nextUpdateAt: bg.clock.now,
    };
    const before = structuredClone(bg.localStore);
    bg.network.setHandler(async () => {
      throw new TypeError('Failed to fetch');
    });

    const window = loadContent((message) => bg.dispatch(message));
    window.document.dispatchEvent(new window.MouseEvent('mouseup', {
      bubbles: true,
      clientX: 20,
      clientY: 20,
    }));
    await new Promise((resolve) => setTimeout(resolve, 400));

    const tooltip = window.document.getElementById('currency-converter-tooltip');
    expect(tooltip).toBeTruthy();
    const error = tooltip.querySelector('.cct-error');
    const converted = tooltip.querySelector('.cct-converted');
    const content = tooltip.querySelector('.cct-content');
    expect(error.style.display).toBe('block');
    expect(error.textContent).toBe('❌ Rates are out of date and could not be refreshed. Try again later.');
    expect(content.style.display).toBe('none');
    expect(converted.textContent).toBe('');
    expect(converted.textContent).not.toMatch(/\d/);
    expect(bg.localStore).toEqual(before);
  });
});
