import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium, expect, test } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API = 'https://api.exchangerate-api.com/v4/latest/';
const USD_RATES = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
const EUR_RATES = { USD: 1.087, EUR: 1, GBP: 0.86, JPY: 162.2, MXN: 4, CAD: 1.48, AUD: 1.66 };
const GBP_RATES = { USD: 1.27, EUR: 1.16, GBP: 1, JPY: 188.9, MXN: 8, CAD: 1.72, AUD: 1.94 };

let context;
let userDataDir;
let extensionStage;
let launchMode = '';
let behavior = 'ok';
const hits = [];

function bodyFor(url) {
  if (url.endsWith('/EUR')) return { rates: EUR_RATES };
  if (url.endsWith('/GBP')) return { rates: GBP_RATES };
  return { rates: USD_RATES };
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function waitForServiceWorker(browserContext) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    for (const worker of browserContext.serviceWorkers()) {
      if (!worker.url().includes('/background.js')) continue;
      try {
        const name = await withTimeout(
          worker.evaluate(() => chrome.runtime.getManifest().name),
          1000,
          'worker.evaluate',
        );
        if (name === 'Quick Currency Converter') return worker;
      } catch {
        // A stopped worker can stay in Playwright's list and never answer.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const urls = browserContext.serviceWorkers().map((worker) => worker.url());
  throw new Error(`service worker did not start (saw ${urls.join(', ') || 'none'})`);
}

function stageExtension() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-ext-src-'));
  for (const file of [
    'manifest.json',
    'background.js',
    'popup.html',
    'popup.js',
    'popup.css',
    'content.js',
    'content.css',
  ]) {
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  }
  fs.cpSync(path.join(root, 'icons'), path.join(dir, 'icons'), { recursive: true });
  return dir;
}

async function launchExtension() {
  const extensionPath = stageExtension();
  const baseArgs = [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--disable-background-networking',
  ];
  const attempts = [
    { label: 'headless-new', args: ['--headless=new', ...baseArgs] },
    { label: 'headed', args: baseArgs },
  ];
  const errors = [];
  for (const attempt of attempts) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-ext-'));
    let browserContext;
    try {
      browserContext = await chromium.launchPersistentContext(dir, {
        // Chrome for Testing (Playwright's Chromium). Branded Chrome ignores --load-extension.
        headless: false,
        ignoreDefaultArgs: ['--disable-extensions'],
        args: attempt.args,
        viewport: { width: 420, height: 760 },
      });
      await waitForServiceWorker(browserContext);
      return { browserContext, dir, extensionPath, mode: attempt.label };
    } catch (error) {
      errors.push(`${attempt.label}: ${error instanceof Error ? error.message : String(error)}`);
      if (browserContext) await browserContext.close().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  fs.rmSync(extensionPath, { recursive: true, force: true });
  throw new Error(`Could not load the extension\n${errors.join('\n')}`);
}

let cachedExtensionId = '';

async function extensionId() {
  if (cachedExtensionId) return cachedExtensionId;
  const worker = await waitForServiceWorker(context);
  cachedExtensionId = new URL(worker.url()).host;
  return cachedExtensionId;
}

async function openPopup() {
  const id = await extensionId();
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(15000);
  page.setDefaultTimeout(15000);
  // Opening the popup is what wakes a stopped MV3 worker, so do not wait for the
  // worker before navigating.
  await page.goto(`chrome-extension://${id}/popup.html`);
  await page.waitForSelector('#resultAmount');
  return page;
}

async function closePages() {
  await Promise.all(context.pages().map((page) => page.close().catch(() => {})));
}

async function clearStorage() {
  const worker = await waitForServiceWorker(context);
  await worker.evaluate(async () => {
    await chrome.storage.local.clear();
  });
}

async function extensionWorkerTargets(session) {
  const { targetInfos } = await session.send('Target.getTargets');
  return targetInfos.filter((target) => (
    target.type === 'service_worker' && target.url.includes(`/${cachedExtensionId}/background.js`)
  ));
}

async function stopServiceWorkers() {
  const session = await context.browser().newBrowserCDPSession();
  try {
    const workers = await extensionWorkerTargets(session);
    if (!workers.length) throw new Error('no extension service worker to stop');
    for (const worker of workers) {
      await session.send('Target.closeTarget', { targetId: worker.targetId });
    }
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const left = await extensionWorkerTargets(session);
      if (!left.length) return workers.map((worker) => worker.targetId);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('service worker target stayed open');
  } finally {
    await session.detach();
  }
}

test.describe.serial('extension popup', () => {
  test.beforeAll(async () => {
    const launched = await launchExtension();
    context = launched.browserContext;
    userDataDir = launched.dir;
    extensionStage = launched.extensionPath;
    launchMode = launched.mode;
    console.log(`extension launch mode: ${launchMode}`);
    await context.route('https://api.exchangerate-api.com/**', async (route) => {
      const url = route.request().url();
      hits.push(url);
      if (behavior === 'fail') {
        await route.abort('internetdisconnected');
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(bodyFor(url)),
      });
    });
  });

  test.afterAll(async () => {
    if (context) await context.close().catch(() => {});
    if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
    if (extensionStage) fs.rmSync(extensionStage, { recursive: true, force: true });
  });

  test.beforeEach(async () => {
    behavior = 'ok';
    hits.length = 0;
    await closePages();
    await clearStorage();
  });

  test('converts through the fixture and stores rates:USD', async () => {
    const page = await openPopup();
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    await expect(page.locator('#resultCurrency')).toHaveText('MXN');
    await expect(page.locator('#rateInfo')).toHaveText('1 USD = 3.5000 MXN');
    await expect(page.locator('#resultBox')).not.toHaveClass(/has-error/);
    expect(hits).toEqual([`${API}USD`]);

    const worker = await waitForServiceWorker(context);
    const stored = await worker.evaluate(async () => chrome.storage.local.get('rates:USD'));
    expect(stored['rates:USD'].rates.MXN).toBe(3.5);
    expect(typeof stored['rates:USD'].fetchedAt).toBe('number');
    expect(stored['rates:USD'].fetchedAt).toBeLessThanOrEqual(Date.now());
  });

  test('serves the next popup from storage after the service worker stops', async () => {
    const page = await openPopup();
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    expect(hits).toEqual([`${API}USD`]);
    const worker = await waitForServiceWorker(context);
    const before = await worker.evaluate(async () => chrome.storage.local.get('rates:USD'));

    const stoppedIds = await stopServiceWorkers();
    expect(stoppedIds.length).toBeGreaterThan(0);
    await page.close();

    const reloaded = await openPopup();
    await expect(reloaded.locator('#resultAmount')).toHaveText('350.00');
    await expect(reloaded.locator('#resultBox')).not.toHaveClass(/has-error/);
    expect(hits).toEqual([`${API}USD`]);
    const session = await context.browser().newBrowserCDPSession();
    const restartedIds = (await extensionWorkerTargets(session)).map((target) => target.targetId);
    await session.detach();
    // Chrome may reuse the target id. stopServiceWorkers already required the target
    // to disappear; a worker that answers again is the restarted one.
    expect(restartedIds.length).toBeGreaterThan(0);

    const restarted = await waitForServiceWorker(context);
    const after = await restarted.evaluate(async () => chrome.storage.local.get('rates:USD'));
    expect(after['rates:USD'].rates).toEqual(before['rates:USD'].rates);
    expect(after['rates:USD'].fetchedAt).toBe(before['rates:USD'].fetchedAt);
  });

  test('shows a readable error when the API fails, then clears it', async () => {
    behavior = 'fail';
    const page = await openPopup();
    await expect(page.locator('#resultBox')).toHaveClass(/has-error/);
    const errorText = (await page.locator('#resultAmount').innerText()).trim();
    expect(errorText.length).toBeGreaterThan(10);
    expect(errorText).toMatch(/rate|connection|try again/i);
    expect(errorText).not.toBe('0.00');
    expect(errorText).not.toBe('--');
    expect(errorText).not.toBe('350.00');
    expect(errorText).not.toMatch(/background\.js|TypeError|SyntaxError|\n\s+at /);
    await expect(page.locator('#resultCurrency')).toBeHidden();
    await expect(page.locator('#rateInfo')).toHaveText('');
    const color = await page.locator('#resultAmount').evaluate((element) => getComputedStyle(element).color);
    expect(color).toBe('rgb(254, 202, 202)');

    behavior = 'ok';
    hits.length = 0;
    await page.locator('#refreshRates').click();
    await expect(page.locator('#resultBox')).not.toHaveClass(/has-error/);
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    await expect(page.locator('#resultCurrency')).toHaveText('MXN');
    expect(hits).toEqual([`${API}USD`]);
  });

  test('exploratory: rapid edits, base switches, padded codes, and a second offline failure', async () => {
    const page = await openPopup();
    await expect(page.locator('#resultAmount')).toHaveText('350.00');

    for (const value of ['1', '20', '7', '4', '100']) {
      await page.fill('#amount', value);
    }
    await expect(page.locator('#resultAmount')).toHaveText('350.00');

    await page.selectOption('#fromCurrency', 'EUR');
    await expect(page.locator('#resultAmount')).toHaveText('400.00');
    expect(hits).toEqual([`${API}USD`, `${API}EUR`]);

    await page.selectOption('#fromCurrency', 'USD');
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    expect(hits).toEqual([`${API}USD`, `${API}EUR`]);

    const padded = await page.evaluate(() => new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'getRates', base: ' gbp ' }, resolve);
    }));
    expect(padded.success).toBe(true);
    expect(padded.stale).toBe(false);
    expect(padded.rates.MXN).toBe(8);
    expect(hits).toEqual([`${API}USD`, `${API}EUR`, `${API}GBP`]);

    const worker = await waitForServiceWorker(context);
    const stored = await worker.evaluate(async () => chrome.storage.local.get(null));
    expect(Object.keys(stored).sort()).toEqual(['rates:EUR', 'rates:GBP', 'rates:USD']);

    const cached = await page.evaluate(() => new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'getRates', base: '\tgbp\n' }, resolve);
    }));
    expect(cached.success).toBe(true);
    expect(hits).toHaveLength(3);

    behavior = 'fail';
    await page.selectOption('#fromCurrency', 'JPY');
    await expect(page.locator('#resultBox')).toHaveClass(/has-error/);
    const offline = (await page.locator('#resultAmount').innerText()).trim();
    expect(offline).toMatch(/[A-Za-z]{4,}/);
    expect(offline).not.toMatch(/^\d/);
    expect(offline).not.toMatch(/background\.js|TypeError/);
    expect(stored['rates:USD'].fetchedAt).toBe(
      (await worker.evaluate(async () => chrome.storage.local.get('rates:USD')))['rates:USD'].fetchedAt,
    );
  });

  test('convert reports a stale refresh as an error and leaves storage unchanged', async () => {
    const page = await openPopup();
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    const worker = await waitForServiceWorker(context);
    const agedAt = Date.now() - 31 * 60 * 1000;
    await worker.evaluate(async (fetchedAt) => {
      const stored = await chrome.storage.local.get('rates:USD');
      stored['rates:USD'].fetchedAt = fetchedAt;
      await chrome.storage.local.set({ 'rates:USD': stored['rates:USD'] });
    }, agedAt);

    behavior = 'fail';
    hits.length = 0;
    const response = await page.evaluate(() => new Promise((resolve) => {
      chrome.runtime.sendMessage({
        action: 'convert',
        amount: 100,
        from: 'USD',
        to: 'MXN',
      }, resolve);
    }));
    const rates = await page.evaluate(() => new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'getRates', base: 'USD' }, resolve);
    }));
    const after = await worker.evaluate(async () => chrome.storage.local.get('rates:USD'));

    expect(response).toEqual({
      success: false,
      error: 'Rates are out of date and could not be refreshed. Try again later.',
    });
    expect(response.result).toBeUndefined();
    expect(rates.success).toBe(true);
    expect(rates.stale).toBe(true);
    expect(rates.rates.MXN).toBe(3.5);
    expect(after['rates:USD'].fetchedAt).toBe(agedAt);
    expect(hits).toEqual([`${API}USD`, `${API}USD`]);
  });
});
