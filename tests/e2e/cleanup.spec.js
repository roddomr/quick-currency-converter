import fs from 'fs';
import http from 'http';
import https from 'https';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { expect, test } from '@playwright/test';
import { launchExtension, waitForServiceWorker } from '../helpers/launch-extension.js';

const API = 'https://api.exchangerate-api.com/v4/latest/';
const RATES = { USD: 1, EUR: 0.92, GBP: 0.79, JPY: 149.25, MXN: 3.5, CAD: 1.36, AUD: 1.53 };
const ARTIFACTS = '/opt/cursor/artifacts';

let context;
let userDataDir;
let extensionStage;
const workerLogs = [];
const pageLogs = [];

function remember(worker) {
  worker.on('console', (msg) => workerLogs.push(msg.text()));
}

async function serveFixture() {
  const html = `<!DOCTYPE html><html><body><p id="price">$19.99</p></body></html>`;
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-cert-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert,
    '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1',
  ]);
  const secure = https.createServer({
    key: fs.readFileSync(key),
    cert: fs.readFileSync(cert),
  }, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => secure.listen(0, '127.0.0.1', resolve));
  return {
    httpUrl: `http://127.0.0.1:${server.address().port}/`,
    httpsUrl: `https://127.0.0.1:${secure.address().port}/`,
    async close() {
      server.closeAllConnections?.();
      secure.closeAllConnections?.();
      await Promise.all([
        new Promise((resolve) => server.close(resolve)),
        new Promise((resolve) => secure.close(resolve)),
      ]);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function selectPrice(page) {
  await page.evaluate(() => {
    const el = document.getElementById('price');
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.locator('#price').dispatchEvent('mouseup', { clientX: 30, clientY: 30 });
  await expect.poll(async () => page.locator('#currency-converter-tooltip .cct-original').textContent(), {
    timeout: 6000,
  }).toBe('19.99 USD');
  await expect(page.locator('#currency-converter-tooltip .cct-converted')).toHaveText('MX$69.96 MXN');
}

test.describe.serial('cleanup in Chrome for Testing', () => {
  let servers;

  test.beforeAll(async () => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    const launched = await launchExtension();
    context = launched.browserContext;
    userDataDir = launched.dir;
    extensionStage = launched.extensionPath;
    context.on('serviceworker', remember);
    for (const worker of context.serviceWorkers()) remember(worker);
    await context.route(`${API}*`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ rates: RATES }),
      });
    });
    servers = await serveFixture();
  });

  test.afterAll(async () => {
    if (servers) await servers.close();
    if (context) await context.close().catch(() => {});
    if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
    if (extensionStage) fs.rmSync(extensionStage, { recursive: true, force: true });
  });

  test('the extensions page lists the extension and the service worker stays quiet', async () => {
    const page = await context.newPage();
    const logs = [];
    page.on('console', (msg) => logs.push(msg.text()));
    page.on('pageerror', (error) => logs.push(error.message));
    await page.goto('chrome://extensions');
    await page.screenshot({ path: path.join(ARTIFACTS, 'pr3-extensions-page.png'), fullPage: true });
    const text = await page.evaluate(() => {
      function textOf(node) {
        let out = '';
        if (node.shadowRoot) out += textOf(node.shadowRoot);
        for (const child of node.childNodes || []) {
          if (child.nodeType === 3) out += child.textContent;
          else if (child.nodeType === 1) out += textOf(child);
        }
        return out;
      }
      return textOf(document.body);
    });
    expect(text).toContain('Quick Currency Converter');
    expect(text).not.toMatch(/Errors|This extension contains errors/i);
    expect(logs.join('\n')).not.toMatch(/Content Security Policy/);
    const worker = await waitForServiceWorker(context);
    const name = await worker.evaluate(() => chrome.runtime.getManifest().name);
    expect(name).toBe('Quick Currency Converter');
    expect(workerLogs.join('\n')).not.toMatch(/Error|Content Security Policy/);
  });

  test('the popup converts, keeps its inline style, and logs no CSP violation', async () => {
    const worker = await waitForServiceWorker(context);
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    page.on('console', (msg) => pageLogs.push(`${msg.type()}: ${msg.text()}`));
    page.on('pageerror', (error) => pageLogs.push(error.message));
    const dialogs = [];
    page.on('dialog', (dialog) => dialogs.push(dialog.message()));
    await page.goto(`chrome-extension://${id}/popup.html`);
    await expect(page.locator('#resultAmount')).toHaveText('350.00');
    await expect(page.locator('#resultCurrency')).toHaveText('MXN');
    await page.locator('#saveSettings').click();
    await expect(page.locator('#saveSettings')).toContainText('Saved!');
    const background = await page.locator('#saveSettings').evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(background).toContain('gradient');
    await page.screenshot({ path: path.join(ARTIFACTS, 'pr3-popup.png') });
    expect(pageLogs.join('\n')).not.toMatch(/Content Security Policy|Refused to/);
    expect(dialogs).toEqual([]);
  });

  test('selection converts on local http and https pages', async () => {
    for (const url of [servers.httpUrl, servers.httpsUrl]) {
      const page = await context.newPage();
      await page.goto(url);
      await selectPrice(page);
      await page.close();
    }
  });
});
