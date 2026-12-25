import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const ROOT = root;
export const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_CACHE_TTL_MS = 48 * 60 * 60 * 1000;
export const API_PREFIX = 'https://open.er-api.com/v6/latest/';

function project(store, keys) {
  const result = {};
  let names;
  if (keys == null) names = Object.keys(store);
  else if (typeof keys === 'string') names = [keys];
  else if (Array.isArray(keys)) names = keys;
  else names = Object.keys(keys);
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(store, name)) {
      result[name] = structuredClone(store[name]);
    }
  }
  return result;
}

export function createMemoryStorage({ local = {}, sync = {} } = {}) {
  const localStore = structuredClone(local);
  const syncStore = structuredClone(sync);
  const localCalls = { get: 0, set: 0, setKeys: [] };
  const syncCalls = { get: 0, set: 0, setKeys: [] };

  function makeArea(store, calls) {
    return {
      get(keys, callback) {
        calls.get += 1;
        const result = project(store, keys);
        if (typeof callback === 'function') {
          callback(result);
          return undefined;
        }
        return Promise.resolve(result);
      },
      set(items, callback) {
        calls.set += 1;
        calls.setKeys.push(Object.keys(items));
        for (const [key, value] of Object.entries(items)) {
          store[key] = structuredClone(value);
        }
        if (typeof callback === 'function') {
          callback();
          return undefined;
        }
        return Promise.resolve();
      },
    };
  }

  const chrome = {
    storage: {
      local: makeArea(localStore, localCalls),
      sync: makeArea(syncStore, syncCalls),
    },
    runtime: {
      id: 'qa-extension',
      onMessage: {
        listeners: [],
        addListener(fn) {
          this.listeners.push(fn);
        },
      },
      lastError: null,
    },
  };

  return { chrome, localStore, syncStore, localCalls, syncCalls };
}

export function createClock(start = Date.UTC(2026, 0, 1, 12, 0, 0)) {
  let now = start;
  const RealDate = Date;
  function FakeDate(...args) {
    if (new.target) {
      if (args.length === 0) return new RealDate(now);
      return new RealDate(...args);
    }
    return RealDate(...(args.length ? args : [now]));
  }
  FakeDate.now = () => now;
  FakeDate.parse = RealDate.parse.bind(RealDate);
  FakeDate.UTC = RealDate.UTC.bind(RealDate);
  FakeDate.prototype = RealDate.prototype;
  Object.setPrototypeOf(FakeDate, RealDate);
  return {
    Date: FakeDate,
    set(value) {
      now = value;
    },
    advance(ms) {
      now += ms;
    },
    get now() {
      return now;
    },
  };
}

export function createNetwork() {
  const calls = [];
  let handler = async () => {
    throw new Error('unexpected fetch');
  };
  return {
    calls,
    setHandler(next) {
      handler = next;
    },
    fetchImpl: async (url, options) => {
      const record = { url: String(url), options };
      calls.push(record);
      return handler(record.url, options);
    },
  };
}

export function okRates(rates, extra = {}) {
  return {
    ok: true,
    status: 200,
    async json() {
      return { result: 'success', ...extra, rates };
    },
  };
}

export function loadBackground({
  chrome,
  clock,
  fetchImpl,
  source,
  filename,
  exportNames = [
    'fetchRates',
    'convertCurrency',
    'ratesKey',
    'normalizeBase',
    'usableEntry',
    'computeNextUpdateAt',
    'DEFAULT_CACHE_TTL_MS',
    'MAX_CACHE_TTL_MS',
    'EXCHANGE_API_URL',
    'BASE_PATTERN',
    'CURRENCY_SYMBOLS',
  ],
} = {}) {
  if (!chrome || !clock || !fetchImpl) {
    throw new Error('loadBackground requires chrome, clock, and fetchImpl');
  }
  const errors = [];
  const context = vm.createContext({
    chrome,
    fetch: fetchImpl,
    console: {
      error(...args) {
        errors.push(args.map(String).join(' '));
      },
      log() {},
      warn() {},
      info() {},
    },
    Date: clock.Date,
    URL,
    URLSearchParams,
    structuredClone,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    TextDecoder,
    TextEncoder,
    Math,
    Number,
    JSON,
    Array,
    Object,
    String,
    Error,
    TypeError,
    SyntaxError,
    Promise,
    RegExp,
  });

  const file = filename || path.join(root, 'background.js');
  const code = `${source ?? fs.readFileSync(file, 'utf8')}\n;globalThis.__api = { ${exportNames.join(', ')} };`;
  vm.runInContext(code, context, { filename: file });

  return {
    api: context.__api,
    context,
    errors,
    dispatch(request, sender) {
      return dispatchMessage(chrome, request, sender);
    },
  };
}

export function dispatchMessage(chrome, request, sender) {
  const listener = chrome.runtime.onMessage.listeners.at(-1);
  if (!listener) return Promise.reject(new Error('background listener was not registered'));
  const from = sender === undefined ? { id: chrome.runtime.id } : sender;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) reject(new Error(`no response for ${request && request.action}`));
    }, 1000);
    try {
      const keep = listener(request, from, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response);
      });
      if (!keep && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(undefined);
      }
    } catch (error) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    }
  });
}

export function bootBackground({ local, sync, now, source, exportNames } = {}) {
  const memory = createMemoryStorage({ local, sync });
  const clock = createClock(now);
  const network = createNetwork();
  const loaded = loadBackground({
    chrome: memory.chrome,
    clock,
    fetchImpl: network.fetchImpl,
    source,
    exportNames,
  });
  return { ...memory, clock, network, ...loaded };
}
