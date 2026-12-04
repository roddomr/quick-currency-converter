import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  ROOT,
  THIRTY_MIN_MS,
  bootBackground,
  okRates,
} from '../helpers/load-background.js';
import { loadContentFile, loadContentSource } from '../helpers/load-content.js';
import { loadPopup } from '../helpers/load-popup.js';

const MAIN = '734056f5c77c3d5cbc9d35db4b65dcbee79a66ec';
const TRUNK = '23f2045fe9f507b2f41a13bfb3ebc25027289b74';
const CLEANUP = '92c99cc8ea29e380d34f26a4a3c78cb91ea7cbc8';
const HEAD = 'b59290456403d98ad8ad94a0032289803fa0844e';
const TABLE = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
const PAYLOAD = '<img src=x onerror=alert(1)>';

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function show(rev, file) {
  return git(['show', `${rev}:${file}`]);
}

function objectExists(rev) {
  try {
    git(['cat-file', '-e', `${rev}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function boot(source) {
  const bg = bootBackground({ source });
  bg.network.setHandler(async (url) => okRates({ ...TABLE, [url.slice(API_PREFIX.length)]: 1 }));
  return bg;
}

function pngSize(buf) {
  expect([...buf.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(buf.toString('ascii', 12, 16)).toBe('IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function outline(root) {
  const parts = [];
  function walk(node) {
    if (node.nodeType === 3) {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) parts.push(`#${text}`);
      return;
    }
    if (node.nodeType !== 1) return;
    parts.push(`${node.tagName}.${node.getAttribute('class') || ''}`);
    for (const child of node.childNodes) walk(child);
  }
  walk(root);
  return parts;
}

describe('icons', () => {
  it('the 16, 32, 48, and 128 files are PNGs at those pixel sizes', () => {
    for (const size of [16, 32, 48, 128]) {
      const file = path.join(ROOT, 'icons', `icon${size}.png`);
      const got = pngSize(fs.readFileSync(file));
      expect(got).toEqual({ width: size, height: size });
    }
    expect(fs.readdirSync(path.join(ROOT, 'icons')).filter((name) => name.endsWith('.svg'))).toEqual([]);
  });

  it('manifest icon paths exist', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    for (const group of [manifest.icons, manifest.action.default_icon]) {
      expect(Object.keys(group).sort()).toEqual(['128', '16', '32', '48']);
      for (const file of Object.values(group)) {
        expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
        expect(file.endsWith('.png')).toBe(true);
      }
    }
  });
});

describe('permissions, dependencies, and scope', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const previous = JSON.parse(show(MAIN, 'manifest.json'));

  it('permissions and host_permissions are equal or smaller than 734056f', () => {
    expect(previous.permissions).toEqual(['storage', 'activeTab']);
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toEqual(previous.host_permissions);
    expect(manifest.host_permissions).toEqual(['https://api.exchangerate-api.com/*']);
    expect(manifest.content_scripts[0].matches).toEqual(['<all_urls>']);
  });

  it('adds no runtime dependency and no donation link', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.dependencies).toBeUndefined();
    const sources = ['content.js', 'background.js', 'popup.js', 'popup.html', 'manifest.json', 'README.md']
      .map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8'))
      .join('\n');
    expect(sources).not.toMatch(/from\s+['"](?!node:)/);
    expect(sources).not.toMatch(/donate|ko-fi|paypal|buymeacoffee|patreon/i);
  });

  it('is one commit per item, and the message commit also adds a CSP', () => {
    // The pre-rebase objects stay pinned when this clone still has them.
    // CI of the rebased branch does not fetch that history.
    if (objectExists(CLEANUP) && objectExists('3beb179') && objectExists('3d1cdbc')) {
      expect(git(['log', '--reverse', '--format=%h %s', `${MAIN}..${CLEANUP}`]).trim().split('\n'))
        .toEqual([
          '3beb179 Add PNG icons generated from the existing SVG art.',
          '9c5c6e5 Remove unused CURRENCY_PATTERNS and the activeTab permission.',
          '74887d3 Format tooltip amounts with Intl currency style.',
          '3d1cdbc Validate extension messages and stop using innerHTML in the popup.',
          '92c99cc Add a node:test timing matrix for amount parsing.',
        ]);
      const oldCsp = git(['diff', '3d1cdbc^', '3d1cdbc', '--', 'manifest.json']);
      expect(oldCsp).toContain("script-src 'self'; object-src 'self'");
    }

    expect(git(['log', '--reverse', '--format=%h %s', `${TRUNK}..${HEAD}`]).trim().split('\n'))
      .toEqual([
        '4e143d4 Add PNG icons generated from the existing SVG art.',
        '23c49a7 Remove unused CURRENCY_PATTERNS and the activeTab permission.',
        'cc187e3 Format tooltip amounts with Intl currency style.',
        '3cd7726 Validate extension messages and stop using innerHTML in the popup.',
        '3eb3daa Add a node:test timing matrix for amount parsing.',
        'fd42883 Reject non-finite products and non-numeric rates.',
        'b592904 Update QA expectations for the cleanup behavior.',
      ]);
    expect(git(['diff-tree', '--no-commit-id', '--name-only', '-r', '4e143d4']).trim().split('\n').sort())
      .toEqual([
        'icons/icon128.png', 'icons/icon128.svg', 'icons/icon16.png', 'icons/icon16.svg',
        'icons/icon32.png', 'icons/icon48.png', 'icons/icon48.svg', 'manifest.json',
      ].sort());
    expect(git(['diff-tree', '--no-commit-id', '--name-only', '-r', 'fd42883']).trim()).toBe('background.js');
    expect(git(['diff-tree', '--no-commit-id', '--name-only', '-r', 'b592904']).trim().split('\n').sort())
      .toEqual([
        'tests/e2e/parsing.spec.js',
        'tests/helpers/load-background.js',
        'tests/unit/background.test.js',
        'tests/unit/parsing.test.js',
        'tests/unit/scope.test.js',
      ]);
    const featureRange = git(['diff', '--name-only', TRUNK, HEAD]).trim().split('\n').filter(Boolean).sort();
    expect(featureRange).toEqual([
      '.github/workflows/test.yml',
      'background.js',
      'content.js',
      'icons/icon128.png',
      'icons/icon128.svg',
      'icons/icon16.png',
      'icons/icon16.svg',
      'icons/icon32.png',
      'icons/icon48.png',
      'icons/icon48.svg',
      'manifest.json',
      'package.json',
      'popup.js',
      'tests/e2e/parsing.spec.js',
      'tests/helpers/load-background.js',
      'tests/parsing-timing.test.cjs',
      'tests/unit/background.test.js',
      'tests/unit/parsing.test.js',
      'tests/unit/scope.test.js',
    ]);
    const sinceHead = git(['diff', '--name-only', HEAD]).trim().split('\n').filter(Boolean);
    expect(sinceHead.every((name) => name.startsWith('tests/'))).toBe(true);
    for (const file of ['background.js', 'content.js', 'popup.js', 'manifest.json']) {
      expect(fs.readFileSync(path.join(ROOT, file))).toEqual(Buffer.from(show(HEAD, file)));
    }

    const csp = git(['diff', '3cd7726^', '3cd7726', '--', 'manifest.json']);
    expect(csp).toContain('+    "content_security_policy": {');
    expect(csp).toContain("script-src 'self'; object-src 'self'");
    expect(manifest.content_security_policy.extension_pages).toBe("script-src 'self'; object-src 'self'");
  });

  it('does not change parsing, the cache duration, or the storage key', () => {
    const diff = git(['diff', '-U0', MAIN, '--', 'content.js']);
    expect(diff).not.toMatch(/^[+-].*function extractAmount/m);
    expect(diff).not.toMatch(/^[+-].*function normalizeAmount/m);
    expect(diff).not.toMatch(/^[+-].*function detectCurrency/m);
    expect(diff).toMatch(/formatCurrency/);
    expect(diff).toMatch(/CURRENCY_PATTERNS/);
    const background = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
    expect(background).toContain('const CACHE_DURATION = 30 * 60 * 1000');
    expect(background).toContain('return `rates:${base}`;');
    expect(git(['diff', '-U0', MAIN, '--', 'background.js'])).not.toMatch(/^[+-].*CACHE_DURATION|^[+-].*ratesKey/m);
  });
});

describe('dead code and activeTab', () => {
  it('has no CURRENCY_PATTERNS and no tab or scripting grant', () => {
    const files = ['content.js', 'background.js', 'popup.js', 'manifest.json'];
    const source = files.map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
    expect(source).not.toContain('CURRENCY_PATTERNS');
    expect(source).not.toMatch(/chrome\.tabs|chrome\.scripting|browser\.tabs|browser\.scripting|activeTab/);
    expect(source).not.toMatch(/executeScript|contextMenus|chrome\.action/);
  });
});

describe('formatCurrency', () => {
  const current = loadContentFile();
  const previous = loadContentSource(show(MAIN, 'content.js'));
  const samples = [0, 0.01, 0.1, 0.99, 1, 10, 19.99, 100, 617, 1000, 1234.5, 1234.56, 1_000_000, -1.5, 9.99];

  it('keeps USD byte-identical to 734056f and formats EUR and JPY', () => {
    const rows = samples.map((amount) => {
      const before = previous.formatCurrency(amount, 'USD');
      const after = current.formatCurrency(amount, 'USD');
      return { amount, before, after, same: before === after };
    });
    expect(rows.every((row) => row.same)).toBe(true);
    expect(current.formatCurrency(12.5, 'EUR')).toBe('€12.50');
    expect(current.formatCurrency(1000, 'JPY')).toBe('¥1,000');
    expect(current.formatCurrency(1000, 'JPY')).not.toMatch(/\./);
  });

  it('gives a readable fallback for unusual codes and never throws', () => {
    for (const code of ['XAU', 'XYZ', '', null, undefined]) {
      expect(() => current.formatCurrency(1234.56, code)).not.toThrow();
      const text = current.formatCurrency(1234.56, code);
      expect(text).toMatch(/1,234\.56/);
      expect(text).not.toMatch(/NaN|throw/i);
    }
    expect(current.formatCurrency(1234.56, 'XAU')).toBe('1,234.56 XAU');
    expect(current.formatCurrency(1234.56, '')).toBe('1,234.56');
  });

  it('renders non-finite amounts as --', () => {
    for (const amount of [NaN, Infinity, -Infinity, null, undefined, '12']) {
      const text = current.formatCurrency(amount, 'USD');
      expect(text).toBe('--');
      expect(text).not.toContain('NaN');
    }
  });

  it('does not change the converted number', async () => {
    const feature = boot();
    const main = boot(show(MAIN, 'background.js'));
    for (const [amount, from, to] of [[100, 'USD', 'MXN'], [12.5, 'EUR', 'JPY'], [-4, 'USD', 'EUR'], [0, 'GBP', 'USD']]) {
      const rate = to === from ? 1 : TABLE[to];
      const featureResult = await feature.api.convertCurrency(amount, from, to);
      const mainResult = await main.api.convertCurrency(amount, from, to);
      expect(featureResult).toBe(mainResult);
      expect(featureResult).toBe(amount * rate);
    }
  });
});

describe('message validation', () => {
  const mainSource = show(MAIN, 'background.js');

  async function rejected(request, sender) {
    const bg = boot();
    const fetches = bg.network.calls.length;
    const before = structuredClone(bg.localStore);
    const sets = bg.localCalls.set;
    const response = await bg.dispatch(request, sender);
    expect(bg.network.calls.length).toBe(fetches);
    expect(bg.localCalls.set).toBe(sets);
    expect(bg.localStore).toEqual(before);
    return response;
  }

  it('rejects a missing or foreign sender id', async () => {
    for (const sender of [undefined, null, {}, { id: '' }, { id: 'other-extension' }, { id: 1 }]) {
      const used = sender === undefined ? {} : sender;
      const response = await rejected(
        { action: 'convert', amount: 1, from: 'USD', to: 'EUR' },
        used,
      );
      expect(response).toEqual({ success: false, error: 'Unauthorized' });
    }
  });

  it('rejects non-finite and non-number amounts, and still converts 0 and negatives', async () => {
    for (const amount of [NaN, Infinity, -Infinity, '100', null, undefined, {}, [], true]) {
      const response = await rejected({ action: 'convert', amount, from: 'USD', to: 'EUR' });
      expect(response).toEqual({ success: false, error: 'Invalid amount' });
    }
    const feature = boot();
    const main = boot(mainSource);
    const zero = await feature.dispatch({ action: 'convert', amount: 0, from: 'USD', to: 'MXN' });
    const negative = await feature.dispatch({ action: 'convert', amount: -2, from: 'USD', to: 'EUR' });
    const mainNegative = await main.dispatch({ action: 'convert', amount: -2, from: 'USD', to: 'EUR' });
    expect(zero).toEqual({ success: true, result: 0 });
    expect(negative.result).toBe(-2 * TABLE.EUR);
    expect(mainNegative.result).toBe(negative.result);
  });

  it('rejects a finite negative whose product is not finite', async () => {
    const feature = boot();
    feature.network.setHandler(async () => okRates({ USD: 1, EUR: 2 }));
    const response = await feature.dispatch({ action: 'convert', amount: -1e308, from: 'USD', to: 'EUR' });
    expect(response).toEqual({ success: false, error: 'Invalid amount' });
    expect(response.error).not.toMatch(/Infinity|NaN/);

    const finite = boot();
    const main = boot(mainSource);
    const featureFinite = await finite.dispatch({ action: 'convert', amount: -1.5, from: 'USD', to: 'EUR' });
    const mainFinite = await main.dispatch({ action: 'convert', amount: -1.5, from: 'USD', to: 'EUR' });
    expect(featureFinite).toEqual({ success: true, result: -1.5 * TABLE.EUR });
    expect(mainFinite.result).toBe(featureFinite.result);
  });

  it('rejects an owned rate that is null, a string, NaN, or Infinity', async () => {
    for (const rate of [null, '1.2', NaN, Infinity, -Infinity]) {
      const feature = boot();
      feature.network.setHandler(async () => okRates({ USD: 1, EUR: rate }));
      const response = await feature.dispatch({ action: 'convert', amount: 10, from: 'USD', to: 'EUR' });
      expect(response).toEqual({ success: false, error: 'Currency not found' });
    }
  });

  it('rejects currency codes that are not three uppercase letters', async () => {
    for (const code of ['usd', 'US', 'USDD', ' USD', 'US1', '', null, 100]) {
      const from = await rejected({ action: 'convert', amount: 1, from: code, to: 'EUR' });
      const to = await rejected({ action: 'convert', amount: 1, from: 'USD', to: code });
      expect(from).toEqual({ success: false, error: 'Invalid currency' });
      expect(to).toEqual({ success: false, error: 'Invalid currency' });
    }
  });

  it('gives unknown actions the same silence as 734056f, and the popup never sends one', async () => {
    const feature = boot();
    const main = boot(mainSource);
    const before = structuredClone(feature.localStore);
    for (const request of [{ action: 'nope' }, { type: 'convert', amount: 1 }, { action: '' }]) {
      expect(await feature.dispatch(request)).toBeUndefined();
      expect(await main.dispatch(request)).toBeUndefined();
    }
    expect(feature.network.calls).toEqual([]);
    expect(feature.localStore).toEqual(before);
    const popup = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
    const sent = [...popup.matchAll(/action:\s*'([^']+)'/g)].map((match) => match[1]);
    expect(sent).toEqual(['getRates', 'forceRefresh']);
    expect(popup).not.toMatch(/action:\s*'nope'|action:\s*'unknown'/);
  });

  it('matches 734056f on a valid convert, a cache hit, a stale refresh, and a forced refresh', async () => {
    async function script(source) {
      const bg = boot(source);
      const first = await bg.dispatch({ action: 'convert', amount: 100, from: 'USD', to: 'MXN' });
      const hit = await bg.dispatch({ action: 'getRates', base: 'USD' });
      bg.localStore['rates:USD'].fetchedAt = bg.clock.now - THIRTY_MIN_MS;
      bg.network.setHandler(async () => {
        throw new TypeError('Failed to fetch');
      });
      const stale = await bg.dispatch({ action: 'convert', amount: 5, from: 'USD', to: 'EUR' });
      const rates = await bg.dispatch({ action: 'getRates', base: 'USD' });
      return {
        first,
        hit: { success: hit.success, stale: hit.stale, mxn: hit.rates.MXN },
        stale,
        rates: { success: rates.success, stale: rates.stale, mxn: rates.rates.MXN },
        writesAfterFailure: bg.localCalls.set,
      };
    }
    const feature = await script();
    const main = await script(mainSource);
    expect(feature.first).toEqual({ success: true, result: 350 });
    expect(feature).toEqual(main);
  });
});

describe('popup markup', () => {
  it('does not use an HTML injection API', () => {
    const popup = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
    expect(popup).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it('renders the same text and structure as 734056f', async () => {
    const rates = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
    const handleMessage = async () => ({ success: true, rates, stale: false });
    const now = await loadPopup({ handleMessage });
    const then = await loadPopup({ handleMessage, source: show(MAIN, 'popup.js') });
    expect(now.document.getElementById('resultAmount').textContent).toBe('350.00');
    expect(outline(now.document.querySelector('.converter-section')))
      .toEqual(outline(then.document.querySelector('.converter-section')));
    expect(outline(now.document.getElementById('ratesGrid')))
      .toEqual(outline(then.document.getElementById('ratesGrid')));
    expect([...now.document.querySelectorAll('#fromCurrency option')].map((node) => node.textContent))
      .toEqual([...then.document.querySelectorAll('#fromCurrency option')].map((node) => node.textContent));
  });

  it('shows an injected error as literal text and runs no script', async () => {
    const alerts = [];
    const popup = await loadPopup({
      beforeScript(window) {
        window.alert = () => alerts.push('alert');
      },
      handleMessage: async () => ({ success: false, error: PAYLOAD }),
    });
    const amount = popup.document.getElementById('resultAmount');
    expect(amount.textContent).toBe(PAYLOAD);
    expect(amount.innerHTML).not.toContain('<img');
    expect(popup.document.querySelector('img')).toBeNull();
    expect(alerts).toEqual([]);
  });
});

describe('timing matrix', () => {
  it('is node:test and npm run test:timing runs the cjs file', () => {
    const source = fs.readFileSync(path.join(ROOT, 'tests/parsing-timing.test.cjs'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/test.yml'), 'utf8');
    expect(source).toContain("require('node:test')");
    expect(source).not.toContain('vitest');
    expect(source).toContain('const LIMIT_MS = 50');
    expect(source).toContain('const WATCHDOG_MS = 500');
    expect(pkg.scripts['test:timing']).toBe('node --test tests/parsing-timing.test.cjs');
    expect(pkg.scripts.test).toBe('vitest run');
    expect(workflow).toContain('npm run test:timing');
  });
});
