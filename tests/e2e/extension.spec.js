import fs from 'fs';
import { expect, test } from '@playwright/test';
import { launchExtension, waitForServiceWorker } from '../helpers/launch-extension.js';

const API = 'https://open.er-api.com/v6/latest/';
const USD_RATES = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
const EUR_RATES = { USD: 1.087, EUR: 1, GBP: 0.86, JPY: 162.2, MXN: 4, CAD: 1.48, AUD: 1.66 };
const GBP_RATES = { USD: 1.27, EUR: 1.16, GBP: 1, JPY: 188.9, MXN: 8, CAD: 1.72, AUD: 1.94 };

let context;
let userDataDir;
let extensionStage;
let launchMode = '';
let behavior = 'ok';
let customUsdMxn = null;
const hits = [];

function bodyFor(url) {
  const base = new URL(url).pathname.split('/').pop();
  const time_next_update_unix = Math.floor(Date.now() / 1000) + 6 * 3600;
  if (base === 'EUR') {
    return { result: 'success', base_code: 'EUR', time_next_update_unix, rates: EUR_RATES };
  }
  if (base === 'GBP') {
    return { result: 'success', base_code: 'GBP', time_next_update_unix, rates: GBP_RATES };
  }
  const rates = customUsdMxn == null ? USD_RATES : { ...USD_RATES, MXN: customUsdMxn };
  return { result: 'success', base_code: 'USD', time_next_update_unix, rates };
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
    await context.route('https://open.er-api.com/**', async (route) => {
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
    customUsdMxn = null;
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
    expect(typeof stored['rates:USD'].nextUpdateAt).toBe('number');
    expect(stored['rates:USD'].nextUpdateAt).toBeGreaterThan(stored['rates:USD'].fetchedAt);
  });

  test('serves the next popup from storage after the service worker stops before nextUpdateAt, and refetches after', async () => {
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
    expect(after['rates:USD'].nextUpdateAt).toBe(before['rates:USD'].nextUpdateAt);

    // Expire nextUpdateAt, stop the service worker again, and confirm refetch happens.
    const expiredFetchedAt = Date.now() - 25 * 60 * 60 * 1000;
    const expiredNextUpdateAt = Date.now() - 1000;
    await restarted.evaluate(async ({ fetchedAt, nextUpdateAt }) => {
      const stored = await chrome.storage.local.get('rates:USD');
      stored['rates:USD'].fetchedAt = fetchedAt;
      stored['rates:USD'].nextUpdateAt = nextUpdateAt;
      await chrome.storage.local.set({ 'rates:USD': stored['rates:USD'] });
    }, { fetchedAt: expiredFetchedAt, nextUpdateAt: expiredNextUpdateAt });

    customUsdMxn = 4.25;
    await stopServiceWorkers();
    await reloaded.close();

    const refreshedPopup = await openPopup();
    await expect(refreshedPopup.locator('#resultAmount')).toHaveText('425.00');
    await expect(refreshedPopup.locator('#resultBox')).not.toHaveClass(/has-error/);
    expect(hits).toEqual([`${API}USD`, `${API}USD`]);

    const refreshedWorker = await waitForServiceWorker(context);
    const refreshedEntry = await refreshedWorker.evaluate(async () => chrome.storage.local.get('rates:USD'));
    expect(refreshedEntry['rates:USD'].rates.MXN).toBe(4.25);
    expect(refreshedEntry['rates:USD'].nextUpdateAt).toBeGreaterThan(Date.now());
  });

  test('displays the ExchangeRate-API attribution link with safe attributes', async () => {
    const page = await openPopup();
    const link = page.locator('a[href="https://www.exchangerate-api.com"]');
    await expect(link).toBeVisible();
    await expect(link).toHaveText('Rates By Exchange Rate API');
    await expect(link).toHaveAttribute('href', 'https://www.exchangerate-api.com');
    await expect(link).toHaveAttribute('target', '_blank');
    const rel = (await link.getAttribute('rel')) || '';
    const relTokens = rel.trim().split(/\s+/);
    expect(relTokens).toContain('noopener');
    expect(relTokens).toContain('noreferrer');
  });

  test('shows the Ko-fi support link and ? tooltip inside the popup without contacting Ko-fi', async () => {
    const kofiRequests = [];
    const onRequest = (request) => {
      if (request.url().includes('ko-fi.com')) {
        kofiRequests.push(request.url());
      }
    };
    context.on('request', onRequest);

    try {
      const page = await openPopup();
      await expect(page.locator('#resultAmount')).toHaveText('350.00');
      await page.setViewportSize({ width: 360, height: 760 });

      const kofiLink = page.locator('a[href="https://ko-fi.com/rodolfomorelos"]');
      await expect(kofiLink).toBeVisible();
      await expect(kofiLink).toHaveText('Support on Ko-fi');
      await expect(kofiLink).toHaveAttribute('href', 'https://ko-fi.com/rodolfomorelos');
      await expect(kofiLink).toHaveAttribute('target', '_blank');
      const rel = (await kofiLink.getAttribute('rel')) || '';
      const relTokens = rel.trim().split(/\s+/);
      expect(relTokens).toContain('noopener');
      expect(relTokens).toContain('noreferrer');

      const helpBtn = page.locator('#kofiHelpBtn');
      const tooltip = page.locator('#kofiTooltip');
      await expect(helpBtn).toBeVisible();
      await expect(tooltip).toBeHidden();

      await helpBtn.click();
      await expect(tooltip).toBeVisible();
      await expect(helpBtn).toHaveAttribute('aria-expanded', 'true');

      const box = await tooltip.boundingBox();
      expect(box).not.toBeNull();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
      expect(box.y).toBeGreaterThanOrEqual(0);

      const widths = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      expect(widths.doc).toBeLessThanOrEqual(360);
      expect(widths.body).toBeLessThanOrEqual(360);

      const attributionLink = page.locator('a[href="https://www.exchangerate-api.com"]');
      await expect(attributionLink).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(tooltip).toBeHidden();
      await expect(helpBtn).toHaveAttribute('aria-expanded', 'false');

      expect(kofiRequests).toEqual([]);
    } finally {
      context.off('request', onRequest);
    }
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
    const agedAt = Date.now() - 25 * 60 * 60 * 1000;
    const expiredAt = Date.now() - 60 * 1000;
    await worker.evaluate(async ({ fetchedAt, nextUpdateAt }) => {
      const stored = await chrome.storage.local.get('rates:USD');
      stored['rates:USD'].fetchedAt = fetchedAt;
      stored['rates:USD'].nextUpdateAt = nextUpdateAt;
      await chrome.storage.local.set({ 'rates:USD': stored['rates:USD'] });
    }, { fetchedAt: agedAt, nextUpdateAt: expiredAt });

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
    expect(after['rates:USD'].nextUpdateAt).toBe(expiredAt);
    expect(hits).toEqual([`${API}USD`, `${API}USD`]);
  });

  test('loads localized manifest, shows the one-line hint once, and fits within 360px width', async () => {
    const page = await openPopup();
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    await page.setViewportSize({ width: 360, height: 760 });

    const manifest = await page.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.default_locale).toBe('en');
    expect(manifest.name).toBe('Quick Currency Converter');
    expect(manifest.description).toBe(
      'Select any currency amount and instantly convert it to your preferred currency',
    );

    const hintText = 'Select any price on a webpage to convert it instantly.';
    const hintMatches = page.getByText(hintText, { exact: true });
    await expect(hintMatches).toHaveCount(1);
    await expect(hintMatches.first()).toBeVisible();

    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(360);
    expect(widths.body).toBeLessThanOrEqual(360);
  });
});
