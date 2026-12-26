import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import { ROOT } from './load-background.js';

export async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export async function loadPopup({ storage, handleMessage, syncSeed, i18n } = {}) {
  const html = fs
    .readFileSync(path.join(ROOT, 'popup.html'), 'utf8')
    .replace('<script src="popup.js"></script>', '');
  const dom = new JSDOM(html, {
    url: 'chrome-extension://qa/popup.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const messages = [];
  let lastError = null;
  const syncStore = syncSeed ? structuredClone(syncSeed) : {};
  const syncCalls = { get: 0, set: 0 };

  const chrome = {
    storage: storage || {
      sync: {
        get(keys, callback) {
          syncCalls.get += 1;
          const result = {};
          const names = Array.isArray(keys) ? keys : [keys];
          for (const name of names) {
            if (Object.prototype.hasOwnProperty.call(syncStore, name)) result[name] = syncStore[name];
          }
          callback(result);
        },
        set(items, callback) {
          syncCalls.set += 1;
          Object.assign(syncStore, items);
          callback?.();
        },
      },
      local: {
        get() {
          throw new Error('popup read chrome.storage.local');
        },
        set() {
          throw new Error('popup wrote chrome.storage.local');
        },
      },
    },
    runtime: {
      get lastError() {
        return lastError;
      },
      sendMessage(message, callback) {
        messages.push(structuredClone(message));
        Promise.resolve()
          .then(() => handleMessage(message))
          .then((reply) => {
            if (reply && Object.prototype.hasOwnProperty.call(reply, '__lastError')) {
              lastError = reply.__lastError;
              callback(reply.response);
              lastError = null;
              return;
            }
            lastError = null;
            callback(reply);
          })
          .catch((error) => {
            lastError = { message: String(error && error.message ? error.message : error) };
            callback(undefined);
            lastError = null;
          });
      },
    },
  };

  if (i18n !== undefined) {
    chrome.i18n = i18n;
  }

  window.chrome = chrome;
  const script = window.document.createElement('script');
  script.textContent = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
  // Insert while the document is still loading so the natural DOMContentLoaded
  // runs init once. Dispatching it again would fetch rates twice.
  window.document.body.appendChild(script);
  if (window.document.readyState === 'loading') {
    await new Promise((resolve) => {
      window.document.addEventListener('DOMContentLoaded', resolve, { once: true });
    });
  }
  await flush();

  return {
    window,
    document: window.document,
    messages,
    syncStore,
    syncCalls,
    async settle() {
      await flush();
    },
  };
}

export function formatMoney(num) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function resultText(document) {
  return {
    amount: document.getElementById('resultAmount').textContent,
    currency: document.getElementById('resultCurrency').textContent,
    rate: document.getElementById('rateInfo').textContent,
    updated: document.getElementById('ratesUpdated').textContent,
    hasError: document.getElementById('resultBox').classList.contains('has-error'),
    gridEmpty: document.getElementById('ratesGrid').children.length === 0,
  };
}
