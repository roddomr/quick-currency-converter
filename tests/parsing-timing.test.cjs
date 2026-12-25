const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

// Each parse is timed inside the worker. A catastrophic regex either blows
// past 50ms or never returns; the watchdog then fails the test and kills it.
const LIMIT_MS = 50;
const WATCHDOG_MS = 500;

function loadApi() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
  const sandbox = {
    chrome: {
      runtime: {
        id: 'test',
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
    document: { addEventListener() {} },
    window: {},
    console,
    setTimeout,
    clearTimeout,
    Intl,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${source}\nglobalThis.__api = { extractAmount, detectCurrency, hasCurrencySymbol };`,
    sandbox,
    { filename: 'content.js' }
  );
  return sandbox.__api;
}

if (!isMainThread) {
  const api = loadApi();
  parentPort.on('message', (msg) => {
    const start = performance.now();
    let value;
    let error = null;
    try {
      value = api[msg.fn](msg.text);
    } catch (err) {
      error = err && err.message ? err.message : String(err);
    }
    parentPort.postMessage({
      id: msg.id,
      value,
      error,
      elapsed: performance.now() - start,
    });
  });
} else {
  let worker;
  let seq = 0;
  const pending = new Map();

  function startWorker() {
    worker = new Worker(__filename);
    worker.on('message', (msg) => {
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      clearTimeout(waiter.timer);
      waiter.resolve(msg);
    });
    worker.on('error', (err) => {
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(err);
      }
      pending.clear();
    });
  }

  function call(fn, text) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        const hung = worker;
        worker = null;
        hung.terminate();
        reject(new Error(`${fn} did not finish within ${WATCHDOG_MS}ms`));
      }, WATCHDOG_MS);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ id, fn, text });
    });
  }

  async function timed(fn, text) {
    const msg = await call(fn, text);
    assert.equal(msg.error, null, fn);
    assert.ok(
      msg.elapsed < LIMIT_MS,
      `${fn} took ${msg.elapsed.toFixed(1)}ms`
    );
    return msg.value;
  }

  test.before(() => {
    startWorker();
  });

  test.after(async () => {
    if (worker) await worker.terminate();
  });

  test('parsing timing matrix', async () => {
    const long = `${'word '.repeat(1200)} $1,234.56 ${'tail '.repeat(1200)}`;
    assert.ok(long.length > 10000);
    assert.equal(await timed('extractAmount', long), null);
    assert.equal(await timed('detectCurrency', long), 'USD');
    assert.equal(await timed('hasCurrencySymbol', long), false);

    assert.equal(await timed('extractAmount', ' '.repeat(10000)), null);
    assert.equal(await timed('detectCurrency', '\u00A0'.repeat(10000)), 'USD');
    assert.equal(await timed('hasCurrencySymbol', '\u202F'.repeat(10000)), false);

    assert.equal(await timed('extractAmount', '9'.repeat(10000)), null);

    for (const count of [28, 40, 100, 280]) {
      const text = `1${'\u00A0'.repeat(count)}x USD`;
      assert.ok(text.length <= 300, `nbsp run ${count} is ${text.length}`);
      assert.equal(await timed('detectCurrency', text), 'USD');
      assert.equal(await timed('hasCurrencySymbol', text), true);
      assert.equal(await timed('extractAmount', text), 1);
    }

    const capped = `1${'\u00A0'.repeat(1000)}USD`;
    assert.ok(capped.length > 300);
    assert.equal(await timed('extractAmount', capped), null);
    assert.equal(await timed('hasCurrencySymbol', capped), false);

    const under = `${'. '.repeat(140)}1..2 ${'.'.repeat(14)}`;
    assert.ok(under.length > 280 && under.length <= 300, String(under.length));
    const over = `${under} $5`;
    assert.ok(over.length > 300);
    assert.equal(await timed('extractAmount', under), null);
    assert.equal(await timed('detectCurrency', under), 'USD');
    assert.equal(await timed('hasCurrencySymbol', under), false);
    assert.equal(await timed('extractAmount', over), null);
    assert.equal(await timed('detectCurrency', `${' .'.repeat(90)} USD`), 'USD');
  });

  test('adjacent marker lookup stays under 50ms on a 10,000-node page', async () => {
    const { JSDOM } = await import('jsdom');
    const source = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

    const rows = [];
    for (let i = 0; i < 3500; i++) {
      if (i === 1750) {
        rows.push('<div style="display:flex"><span>$</span><span id="target-marked">15.21</span></div>');
      } else if (i === 3000) {
        rows.push('<div><span>Item </span><span id="target-bare">15.21</span></div>');
      } else {
        rows.push(`<div><span>row ${i}</span><span>${i}.00</span></div>`);
      }
    }
    const flatSpans = '<span>x</span>'.repeat(1000);
    const html = `<!DOCTYPE html><html><head><style>span{color:#333}</style></head><body>${rows.join('')}<p>${flatSpans}<span id="target-flat-bare">15.21</span>${flatSpans}</p></body></html>`;

    const dom = new JSDOM(html, {
      url: 'https://example.com/large',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
    });
    const { window } = dom;
    const { document } = window;
    assert.ok(document.querySelectorAll('*').length >= 10000, 'page must have >= 10,000 nodes');

    window.chrome = {
      runtime: {
        id: 'test',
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
    };
    window.eval(source);
    // Warm up jsdom's lazy CSS engine once during page setup (browsers parse styles on load).
    window.getComputedStyle(document.body).display;

    function selectEl(id) {
      const el = document.getElementById(id);
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return selection;
    }

    const markedSel = selectEl('target-marked');
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const result = window.findAdjacentMarkerCurrency(markedSel, '15.21');
      const elapsed = performance.now() - start;
      assert.equal(result, 'USD');
      assert.ok(elapsed < LIMIT_MS, `marked lookup #${i} took ${elapsed.toFixed(1)}ms`);
    }

    const bareSel = selectEl('target-bare');
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const result = window.findAdjacentMarkerCurrency(bareSel, '15.21');
      const elapsed = performance.now() - start;
      assert.equal(result, null);
      assert.ok(elapsed < LIMIT_MS, `bare lookup #${i} took ${elapsed.toFixed(1)}ms`);
    }

    const flatBareSel = selectEl('target-flat-bare');
    // Untimed warmup so the first timed flat bare lookup does not include cold-start overhead.
    assert.equal(window.findAdjacentMarkerCurrency(flatBareSel, '15.21'), null);
    assert.equal(window.findAdjacentMarkerCurrency(flatBareSel, '15.21'), null);
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const result = window.findAdjacentMarkerCurrency(flatBareSel, '15.21');
      const elapsed = performance.now() - start;
      assert.equal(result, null);
      assert.ok(elapsed < LIMIT_MS, `flat bare lookup #${i} took ${elapsed.toFixed(1)}ms`);
    }
  });
}
