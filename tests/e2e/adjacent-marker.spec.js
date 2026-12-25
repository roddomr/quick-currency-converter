import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { expect, test } from '@playwright/test';
import { launchExtension, waitForServiceWorker } from '../helpers/launch-extension.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API = 'https://open.er-api.com/v6/latest/';
const EUR_PER = {
  USD: 0.5,
  MXN: 0.1,
  CAD: 0.7,
  AUD: 0.6,
  BRL: 0.2,
  EUR: 1,
};
const USD_PER_EUR = 2;

function readableNumber(amount) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function tooltipAmount(amount, currency) {
  if (currency === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).formatToParts(amount)
      .filter((part) => part.type !== 'currency' && part.type !== 'literal')
      .map((part) => part.value)
      .join('');
  }
  if (/^[A-Z]{3}$/.test(currency) && Intl.supportedValuesOf('currency').includes(currency)) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  }
  return `${readableNumber(amount)} ${currency}`;
}

function ratesFor(base) {
  if (base === 'EUR') return { USD: USD_PER_EUR, EUR: 1 };
  return { EUR: EUR_PER[base], [base]: 1 };
}

let context;
let userDataDir;
let extensionStage;
let server;
let page;

function listen(port) {
  return new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
}

async function setTarget(currency) {
  const worker = await waitForServiceWorker(context);
  await worker.evaluate(async (next) => {
    await chrome.storage.sync.set({ sourceCurrency: 'USD', targetCurrency: next });
  }, currency);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#tcg-price');
  await page.waitForTimeout(300);
}

async function clearSelectionAndTooltip() {
  await page.evaluate(() => {
    window.getSelection().removeAllRanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
}

async function selectElementContents(id) {
  await page.evaluate((elId) => {
    const el = document.getElementById(elId);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, id);
  await page.locator(`#${id}`).dispatchEvent('mouseup', { clientX: 40, clientY: 80 });
}

async function selectSubstringIn(id, substring) {
  await page.evaluate(({ elId, sub }) => {
    const el = document.getElementById(elId);
    const textNode = el.firstChild;
    const start = textNode.data.indexOf(sub);
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + sub.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, { elId: id, sub: substring });
  await page.locator(`#${id}`).dispatchEvent('mouseup', { clientX: 40, clientY: 80 });
}

async function selectAcrossElements(startId, endId) {
  await page.evaluate(({ firstId, lastId }) => {
    const first = document.getElementById(firstId);
    const last = document.getElementById(lastId);
    const range = document.createRange();
    range.setStart(first.firstChild, 0);
    range.setEnd(last.firstChild, last.firstChild.data.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, { firstId: startId, lastId: endId });
  await page.locator(`#${startId}`).dispatchEvent('mouseup', { clientX: 40, clientY: 80 });
}

function shownTooltip() {
  return page.evaluate(() => {
    const el = document.getElementById('currency-converter-tooltip');
    if (!el || getComputedStyle(el).display === 'none') return null;
    const content = el.querySelector('.cct-content');
    if (!content || content.style.display === 'none') return null;
    return {
      original: el.querySelector('.cct-original').textContent,
      converted: el.querySelector('.cct-converted').textContent,
      rate: el.querySelector('.cct-rate').textContent,
      error: el.querySelector('.cct-error').textContent,
    };
  });
}

async function expectConversion(selectFn, amount, currency, target) {
  const rate = currency === 'EUR' ? USD_PER_EUR : EUR_PER[currency];
  const original = `${tooltipAmount(amount, currency)} ${currency}`;
  const converted = `${tooltipAmount(amount * rate, target)} ${target}`;
  await clearSelectionAndTooltip();
  await selectFn();
  await expect.poll(async () => (await shownTooltip())?.original ?? '', { timeout: 6000 }).toBe(original);
  const shown = await shownTooltip();
  expect(shown.error).toBe('');
  expect(shown.converted).toBe(converted);
  expect(shown.rate).toBe(`1 ${currency} = ${rate.toFixed(4)} ${target}`);
}

async function expectNoTooltip(selectFn) {
  await clearSelectionAndTooltip();
  await selectFn();
  await page.waitForTimeout(500);
  const shown = await page.evaluate(() => {
    const el = document.getElementById('currency-converter-tooltip');
    return !!el && getComputedStyle(el).display !== 'none';
  });
  expect(shown).toBe(false);
}

test.describe.serial('adjacent currency marker in Chrome for Testing', () => {
  test.beforeAll(async () => {
    const launched = await launchExtension();
    context = launched.browserContext;
    userDataDir = launched.dir;
    extensionStage = launched.extensionPath;
    console.log(`adjacent-marker extension launch mode: ${launched.mode}`);

    await context.route(`${API}*`, async (route) => {
      const base = new URL(route.request().url()).pathname.split('/').pop();
      const rates = ratesFor(base);
      if (rates.EUR == null && rates.USD == null) {
        await route.fulfill({ status: 404, body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          result: 'success',
          base_code: base,
          time_next_update_unix: Math.floor(Date.now() / 1000) + 24 * 3600,
          rates,
        }),
      });
    });

    const html = fs.readFileSync(path.join(root, 'tests/fixtures/adjacent-marker-page.html'));
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await listen(0);
    const { port } = server.address();
    page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(`http://127.0.0.1:${port}/`);
    await setTarget('EUR');
  });

  test.afterAll(async () => {
    if (context) {
      await Promise.race([
        context.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 10000)),
      ]);
    }
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
    if (extensionStage) fs.rmSync(extensionStage, { recursive: true, force: true });
  });

  test('converts bare number in TCGplayer-style adjacent span (<span>$</span><span>15.21</span>)', async () => {
    await expectConversion(() => selectElementContents('tcg-price'), 15.21, 'USD', 'EUR');
  });

  test('R1: converts bare number in flex container (blockified spans) and keeps div pair silent', async () => {
    await expectConversion(() => selectElementContents('flex-price'), 15.21, 'USD', 'EUR');
    await expectNoTooltip(() => selectElementContents('div-pair-price'));
  });

  test('R3: resolves supported prefix letters before $ and stays silent on unsupported prefixes', async () => {
    await expectConversion(() => selectSubstringIn('r3-mx', '286.68'), 286.68, 'MXN', 'EUR');
    await expectConversion(() => selectSubstringIn('r3-c', '14.50'), 14.5, 'CAD', 'EUR');
    await expectConversion(() => selectSubstringIn('r3-au', '14.50'), 14.5, 'AUD', 'EUR');
    await expectConversion(() => selectSubstringIn('r3-r', '14.50'), 14.5, 'BRL', 'EUR');
    await expectNoTooltip(() => selectSubstringIn('r3-nz', '100'));
    await expectNoTooltip(() => selectSubstringIn('r3-hk', '100'));
    await expectNoTooltip(() => selectSubstringIn('r3-xmx', '15'));
    await expectNoTooltip(() => selectSubstringIn('r3-lower', '15'));
  });

  test('converts nested inline spans, MX$ prefix, suffix code, and agreeing markers', async () => {
    await expectConversion(() => selectElementContents('nested-price'), 15.21, 'USD', 'EUR');
    await expectConversion(() => selectElementContents('mx-price'), 15.21, 'MXN', 'EUR');
    await expectConversion(() => selectElementContents('suffix-usd'), 15.21, 'USD', 'EUR');
    await expectConversion(() => selectElementContents('agree-usd'), 15.21, 'USD', 'EUR');
  });

  test('cases 20-22: converts US $14.50, MXN $286.68 (split spans), and full-text selections', async () => {
    await expectConversion(() => selectElementContents('us-space-price'), 14.5, 'USD', 'EUR');
    await expectConversion(() => selectElementContents('mxn-space-price'), 286.68, 'MXN', 'EUR');
    await expectConversion(() => selectElementContents('full-us-price'), 14.5, 'USD', 'EUR');
    await expectConversion(() => selectElementContents('full-mxn-price'), 286.68, 'MXN', 'EUR');
  });

  test('case 23: converts eBay glued word (14.50or) in split spans and single text node, plus glued code', async () => {
    await expectConversion(() => selectAcrossElements('ebay-num', 'ebay-word'), 14.5, 'USD', 'EUR');
    await expectConversion(() => selectSubstringIn('ebay-single', '14.50or'), 14.5, 'USD', 'EUR');
    await expectConversion(() => selectSubstringIn('ebay-single', '14.50or '), 14.5, 'USD', 'EUR');
    await expectConversion(() => selectSubstringIn('glued-agree', '14.50USD'), 14.5, 'USD', 'EUR');
  });

  test('applies comma-decimal parsing for adjacent € and glued EUR code', async () => {
    await setTarget('USD');
    await expectConversion(() => selectElementContents('eur-thousands'), 1500, 'EUR', 'USD');
    await expectConversion(() => selectSubstringIn('glued-eur', '14.50EUR'), 14.5, 'EUR', 'USD');
    await setTarget('EUR');
  });

  test('stays silent for bare numbers, extra spacing, and block/table boundaries', async () => {
    await expectNoTooltip(() => selectElementContents('bare-number'));
    await expectNoTooltip(() => selectSubstringIn('two-spaces', '15.21'));
    await expectNoTooltip(() => selectElementContents('td-separate'));
    await expectNoTooltip(() => selectElementContents('block-separated'));
  });

  test('stays silent for conflicting markers, partial numbers, ranges, and glued-word negatives', async () => {
    await expectNoTooltip(() => selectElementContents('conflict-price'));
    await expectNoTooltip(() => selectSubstringIn('partial-price', '5.21'));
    await expectNoTooltip(() => selectSubstringIn('range-price', '15.21'));
    await expectNoTooltip(() => selectSubstringIn('glued-conflict', '14.50EUR'));
    await expectNoTooltip(() => selectSubstringIn('glued-bare', '14.50or'));
    await expectNoTooltip(() => selectSubstringIn('glued-partial', '14.50or'));
  });

  test('stays silent for selections inside input and textarea elements', async () => {
    await expectNoTooltip(async () => {
      await page.evaluate(() => {
        const inp = document.getElementById('input-price');
        inp.focus();
        inp.setSelectionRange(0, inp.value.length);
      });
      await page.locator('#input-price').dispatchEvent('mouseup', { clientX: 40, clientY: 80 });
    });

    await expectNoTooltip(async () => {
      await page.evaluate(() => {
        const ta = document.getElementById('textarea-price');
        ta.focus();
        ta.setSelectionRange(0, ta.value.length);
      });
      await page.locator('#textarea-price').dispatchEvent('mouseup', { clientX: 40, clientY: 80 });
    });
  });
});
