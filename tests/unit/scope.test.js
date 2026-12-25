import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../helpers/load-background.js';

function readText(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

describe('extension manifest, dependency, and secret invariants', () => {
  it('keeps minimal manifest permissions and extension CSP', () => {
    const manifest = JSON.parse(readText('manifest.json'));
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toEqual(['https://open.er-api.com/*']);
    expect(manifest.content_security_policy).toEqual({
      extension_pages: "script-src 'self'; object-src 'self'",
    });
  });

  it('uses the ExchangeRate-API v6 open endpoint with no legacy v4 endpoint references', () => {
    const legacyHost = ['api', 'exchangerate-api', 'com'].join('.');
    const background = readText('background.js');
    expect(background).toContain("const EXCHANGE_API_URL = 'https://open.er-api.com/v6/latest/';");
    for (const file of ['manifest.json', 'background.js', 'popup.html', 'popup.js', 'content.js', 'README.md', 'PRIVACY.md']) {
      expect(readText(file)).not.toContain(legacyHost);
    }
  });

  it('adds no runtime dependencies in package.json', () => {
    const pkg = JSON.parse(readText('package.json'));
    expect(pkg.dependencies).toBeUndefined();
  });

  it('contains no hardcoded API keys or auth secrets in extension files', () => {
    const files = ['manifest.json', 'background.js', 'popup.js', 'content.js'];
    for (const file of files) {
      const source = readText(file);
      expect(source).not.toMatch(/api[_-]?key/i);
      expect(source).not.toMatch(/access_token|client_secret|authorization:\s*bearer/i);
    }
  });
});
