import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium } from '@playwright/test';
import { ROOT } from './load-background.js';

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function waitForServiceWorker(browserContext) {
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
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  }
  fs.cpSync(path.join(ROOT, 'icons'), path.join(dir, 'icons'), { recursive: true });
  const localesDir = path.join(ROOT, '_locales');
  if (fs.existsSync(localesDir)) {
    fs.cpSync(localesDir, path.join(dir, '_locales'), { recursive: true });
  }
  return dir;
}

export async function launchExtension() {
  const extensionPath = stageExtension();
  const baseArgs = [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--lang=en-US',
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
