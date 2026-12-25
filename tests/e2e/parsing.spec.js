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
  INR: 0.02,
  PLN: 0.25,
  GBP: 2,
  JPY: 0.01,
  SEK: 0.1,
  EUR: 1,
};
const USD_PER_EUR = 2;

function readableNumber(amount) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

// Tooltip display follows formatCurrency: USD stays a decimal string, and other
// real currencies use Intl currency style. The ISO code is still appended.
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
  if (currency === 'JPY') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'JPY',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);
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
  await page.waitForSelector('#usd');
  await page.waitForTimeout(400);
}

async function selectSpan(id) {
  await page.evaluate((spanId) => {
    const el = document.getElementById(spanId);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, id);
  await page.locator(`#${id}`).dispatchEvent('mouseup', { clientX: 40, clientY: 80 });
}

function shownTooltip() {
  return page.locator('#currency-converter-tooltip').evaluate((el) => {
    if (!el || getComputedStyle(el).display === 'none') return null;
    const content = el.querySelector('.cct-content');
    if (!content || content.style.display === 'none') return null;
    return {
      original: el.querySelector('.cct-original').textContent,
      converted: el.querySelector('.cct-converted').textContent,
      rate: el.querySelector('.cct-rate').textContent,
      error: el.querySelector('.cct-error').textContent,
    };
  }).catch(() => null);
}

async function expectConversion(id, amount, currency, target) {
  const rate = currency === 'EUR' ? USD_PER_EUR : EUR_PER[currency];
  const original = `${tooltipAmount(amount, currency)} ${currency}`;
  const converted = `${tooltipAmount(amount * rate, target)} ${target}`;
  await selectSpan(id);
  // The previous tooltip stays up until the debounced handler replaces it.
  await expect.poll(async () => (await shownTooltip())?.original ?? '', { timeout: 6000 }).toBe(original);
  const shown = await shownTooltip();
  expect(shown.error).toBe('');
  expect(shown.converted).toBe(converted);
  expect(shown.rate).toBe(`1 ${currency} = ${rate.toFixed(4)} ${target}`);
}

async function expectNoTooltip(id) {
  await selectSpan(id);
  await page.waitForTimeout(700);
  const shown = await page.locator('#currency-converter-tooltip').evaluate((el) => (
    !!el && getComputedStyle(el).display !== 'none'
  )).catch(() => false);
  expect(shown).toBe(false);
}

test.describe.serial('content-script parsing in Chrome for Testing', () => {
  test.beforeAll(async () => {
    const launched = await launchExtension();
    context = launched.browserContext;
    userDataDir = launched.dir;
    extensionStage = launched.extensionPath;
    console.log(`parsing extension launch mode: ${launched.mode}`);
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

    const html = fs.readFileSync(path.join(root, 'tests/fixtures/parsing-page.html'));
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

  test('$1,234 converts as 1234 USD', async () => {
    await expectConversion('usd', 1234, 'USD', 'EUR');
  });

  test('$100. keeps the sentence period from erasing the amount', async () => {
    await expectConversion('usd-sentence', 100, 'USD', 'EUR');
  });

  test('$.50 is half a dollar', async () => {
    await expectConversion('usd-leading', 0.5, 'USD', 'EUR');
  });

  test('$1.500 is 1.5 dollars', async () => {
    await expectConversion('usd-single-dot', 1.5, 'USD', 'EUR');
  });

  test('The price is $5... keeps the amount after the ellipsis', async () => {
    await expectConversion('usd-ellipsis', 5, 'USD', 'EUR');
  });

  test('₹1,23,456 converts as 123456 INR', async () => {
    await expectConversion('inr-indian', 123456, 'INR', 'EUR');
  });

  test('$1,234.56 is unchanged', async () => {
    await expectConversion('usd-decimals', 1234.56, 'USD', 'EUR');
  });

  test('$0.99 is unchanged', async () => {
    await expectConversion('usd-cents', 0.99, 'USD', 'EUR');
  });

  test('1000 USD is unchanged', async () => {
    await expectConversion('usd-code', 1000, 'USD', 'EUR');
  });

  test('MX$1,070 is 1070 MXN', async () => {
    await expectConversion('mx', 1070, 'MXN', 'EUR');
  });

  test('MX$1.500 is 1.5 MXN', async () => {
    await expectConversion('mx-single-dot', 1.5, 'MXN', 'EUR');
  });

  test('$100 MXN follows the ISO code', async () => {
    await expectConversion('mxn-code', 100, 'MXN', 'EUR');
  });

  test('£5 and ¥1000 are unchanged', async () => {
    await expectConversion('gbp', 5, 'GBP', 'EUR');
    await expectConversion('jpy', 1000, 'JPY', 'EUR');
  });

  test('100₹ and 100zł use the symbol after the number', async () => {
    await expectConversion('inr-after', 100, 'INR', 'EUR');
    await expectConversion('pln-after', 100, 'PLN', 'EUR');
  });

  test('100 kr is SEK', async () => {
    await expectConversion('sek', 100, 'SEK', 'EUR');
  });

  test('euro amounts use a space, NBSP, or narrow NBSP', async () => {
    await setTarget('USD');
    await expectConversion('space', 1234.56, 'EUR', 'USD');
    await expectConversion('nbsp', 1234.56, 'EUR', 'USD');
    await expectConversion('nnbsp', 1234.56, 'EUR', 'USD');
    await expectConversion('eur', 12.5, 'EUR', 'USD');
    await expectConversion('eur-thousands', 1500, 'EUR', 'USD');
    await expectConversion('eur-comma', 1.5, 'EUR', 'USD');
  });

  test('malformed input and a lone kr in prose show no tooltip', async () => {
    await expectNoTooltip('malformed');
    await expectNoTooltip('prose');
  });
});
