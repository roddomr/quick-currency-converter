import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../helpers/load-background.js';

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function gitBuffer(args) {
  return execFileSync('git', args, { cwd: ROOT });
}

function actions(source) {
  return [...source.matchAll(/action === '([^']+)'/g)].map((match) => match[1]);
}

// Pinned to the PR 1 commit and its first parent. origin/main moves, so a
// later merge would change this diff and these checks would stop describing PR 1.
const merged = '05e12bd514f6b7b590797a1649c52ba51156bbe6';
const beforeMerge = '626a45c38cfb175bba43a3969dd2426052f58647';

describe('AC13 AC14 AC15 scope of the merged cache', () => {
  const changed = git(['diff', '--name-only', beforeMerge, merged])
    .trim()
    .split('\n')
    .filter(Boolean)
    .sort();

  it('limits the merged feature diff to background.js, popup.js, and popup.css', () => {
    expect(changed).toEqual(['background.js', 'popup.css', 'popup.js']);
  });

  it('leaves icons, docs, popup markup, and the manifest byte-for-byte', () => {
    // content.js is the PR 2 change on this branch. PR 1 still left it untouched;
    // that commit-to-commit check lives in the PR2 scope block below.
    const unchanged = [
      'content.css',
      'popup.html',
      'manifest.json',
      'README.md',
      'index.html',
      'demo.html',
    ];
    for (const file of unchanged) {
      expect(fs.readFileSync(path.join(ROOT, file))).toEqual(gitBuffer(['show', `${merged}:${file}`]));
    }
    for (const icon of fs.readdirSync(path.join(ROOT, 'icons'))) {
      expect(fs.readFileSync(path.join(ROOT, 'icons', icon))).toEqual(
        gitBuffer(['show', `${merged}:icons/${icon}`]),
      );
    }
  });

  it('keeps message names and removes the cache globals', () => {
    const feature = git(['show', `${merged}:background.js`]);
    const previous = git(['show', `${beforeMerge}:background.js`]);
    expect(actions(feature)).toEqual(actions(previous));
    expect(actions(feature)).toEqual(['convert', 'getSymbols', 'getRates', 'forceRefresh']);
    expect(feature).not.toMatch(/\bratesCache\b|\blastFetchTime\b/);
    expect(previous).toMatch(/\bratesCache\b/);
    expect(previous).toMatch(/\blastFetchTime\b/);
  });

  it('adds no runtime dependency, API key, or manifest change', () => {
    expect(() => execFileSync('git', ['cat-file', '-e', `${merged}:package.json`], {
      cwd: ROOT,
      stdio: 'pipe',
    })).toThrow();
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.devDependencies.vitest).toBeTruthy();
    expect(pkg.devDependencies['@playwright/test']).toBeTruthy();
    const manifest = fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8');
    const background = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
    const popup = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
    for (const source of [manifest, background, popup]) {
      expect(source).not.toMatch(/api[_-]?key/i);
      expect(source).not.toMatch(/access_token|client_secret|authorization:\s*bearer/i);
    }
    expect(background).toContain('https://api.exchangerate-api.com/v4/latest/');
    expect(background).toContain('chrome.storage.local');
    expect(background).not.toMatch(/storage\.sync/);
    expect(popup).toContain("action: 'getRates'");
    expect(popup).toContain("action: 'forceRefresh'");
    expect(popup).toContain('chrome.storage.sync');
    expect(popup).not.toContain('chrome.storage.local');
    expect(manifest).not.toMatch(/"type"\s*:\s*"module"/);
    expect(fs.readFileSync(path.join(ROOT, 'manifest.json'))).toEqual(
      gitBuffer(['show', `${merged}:manifest.json`]),
    );
  });
});

// PR 4 was squash-merged, so the feature commits are not on main. These two
// commits are the merge and the main parent. Branch names would move.
const feature = '734056f5c77c3d5cbc9d35db4b65dcbee79a66ec';
const trunk = '05e12bd514f6b7b590797a1649c52ba51156bbe6';

describe('PR2 scope is content.js only', () => {
  it('the merged parsing commit differs from the previous main only in content.js', () => {
    const changed = git(['diff', '--name-only', trunk, feature])
      .trim()
      .split('\n')
      .filter(Boolean)
      .sort();
    expect(changed).toEqual(['content.js']);
  });

  it('does not edit feature code on this QA branch', () => {
    expect(fs.readFileSync(path.join(ROOT, 'content.js'))).toEqual(gitBuffer(['show', `${feature}:content.js`]));
    expect(fs.readFileSync(path.join(ROOT, 'background.js'))).toEqual(gitBuffer(['show', `${trunk}:background.js`]));
    expect(fs.readFileSync(path.join(ROOT, 'popup.js'))).toEqual(gitBuffer(['show', `${trunk}:popup.js`]));
  });

  it('keeps the content-script message name and storage keys', () => {
    const before = git(['show', `${trunk}:content.js`]);
    const after = git(['show', `${feature}:content.js`]);
    const actions = (source) => [...source.matchAll(/action:\s*'([^']+)'/g)].map((match) => match[1]);
    expect(actions(after)).toEqual(actions(before));
    expect(actions(after)).toEqual(['convert']);
    expect(after).toContain("chrome.storage.sync.get(['targetCurrency', 'sourceCurrency']");
    expect(before).toContain("chrome.storage.sync.get(['targetCurrency', 'sourceCurrency']");
    expect(after).toContain('changes.targetCurrency');
    expect(after).toContain('changes.sourceCurrency');
  });

  it('adds no runtime dependency beyond the QA devDependencies', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.devDependencies).toEqual({
      '@playwright/test': '^1.58.2',
      jsdom: '^27.0.1',
      vitest: '^3.2.4',
    });
    expect(git(['show', `${feature}:content.js`])).not.toMatch(/from\s+['"]|require\(/);
    expect(git(['diff', '--name-only', trunk, 'HEAD'])).not.toMatch(/^background\.js$|^popup\.js$|^manifest\.json$/m);
  });
});
