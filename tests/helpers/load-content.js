import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { JSDOM } from 'jsdom';
import { ROOT } from './load-background.js';

const CONTENT_PATH = path.join(ROOT, 'content.js');

function sandbox() {
  return {
    chrome: {
      runtime: {
        id: 'qa-extension',
        sendMessage() {},
        lastError: null,
      },
      storage: {
        sync: {
          get(_keys, callback) {
            callback({});
          },
        },
        onChanged: { addListener() {} },
      },
    },
    document: {
      addEventListener() {},
      createElement() {
        return {
          innerHTML: '',
          style: {},
          querySelector() {
            return { addEventListener() {}, style: {} };
          },
        };
      },
      body: { appendChild() {} },
    },
    window: {},
    console,
    setTimeout,
    clearTimeout,
    Intl,
    Number,
    RegExp,
    Math,
    JSON,
    Object,
    Array,
    String,
    Error,
    TypeError,
  };
}

function exportNames(source) {
  return ['extractAmount', 'detectCurrency', 'hasCurrencySymbol', 'formatCurrency', 'handleSelection', 'SYMBOL_TO_CURRENCY', 'settings']
    .concat(['normalizeAmount', 'SUPPORTED_CURRENCY_CODES', 'findAdjacentIsoCode'])
    .filter((name) => new RegExp(`\\b(?:function|const|let)\\s+${name}\\b`).test(source));
}

export function loadContentSource(source) {
  const names = exportNames(source);
  const context = vm.createContext(sandbox());
  vm.runInContext(
    `${source}\n;globalThis.__api = { ${names.join(', ')} };`,
    context,
    { filename: 'content.js' },
  );
  return context.__api;
}

export function loadContentFile() {
  return loadContentSource(fs.readFileSync(CONTENT_PATH, 'utf8'));
}

export function contentSource() {
  return fs.readFileSync(CONTENT_PATH, 'utf8');
}

// Load the content script in a DOM so handleSelection can run the way a mouseup does.
export function mountContent({ sync = {}, selection = '' } = {}) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><p id="price">price</p></body></html>', {
    url: 'https://example.com/prices',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const messages = [];
  let lastError = null;
  window.chrome = {
    runtime: {
      id: 'qa-extension',
      get lastError() {
        return lastError;
      },
      sendMessage(message, callback) {
        messages.push(structuredClone(message));
        lastError = null;
        callback({ success: true, result: message.amount });
      },
    },
    storage: {
      sync: {
        get(_keys, callback) {
          callback(sync);
        },
      },
      onChanged: { addListener() {} },
    },
  };
  const script = window.document.createElement('script');
  script.textContent = fs.readFileSync(CONTENT_PATH, 'utf8');
  window.document.body.appendChild(script);
  window.__selectionText = selection;
  window.getSelection = () => ({
    toString() {
      return window.__selectionText;
    },
  });

  return {
    window,
    messages,
    select(text) {
      window.__selectionText = text;
    },
    mouseup(init = {}) {
      window.document.dispatchEvent(new window.MouseEvent('mouseup', {
        bubbles: true,
        clientX: 24,
        clientY: 24,
        ...init,
      }));
    },
    async settle() {
      await new Promise((resolve) => setTimeout(resolve, 450));
    },
  };
}
