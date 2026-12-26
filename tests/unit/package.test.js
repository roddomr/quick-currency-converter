import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { packageExtension } = require('../../scripts/package.cjs');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const EXPECTED_FILES = [
  '_locales/en/messages.json',
  '_locales/es/messages.json',
  'background.js',
  'content.css',
  'content.js',
  'icons/icon128.png',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'manifest.json',
  'popup.css',
  'popup.html',
  'popup.js',
];

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

function computeCrc32(buffer) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buffer) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parseZip(buffer) {
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let pos = buffer.length - 22; pos >= minOffset; pos -= 1) {
    if (buffer.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buffer.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buffer.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error('End of Central Directory record not found');
  }

  const diskNumber = buffer.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  expect(diskNumber).toBe(0);
  expect(cdStartDisk).toBe(0);
  expect(entriesOnDisk).toBe(totalEntries);
  expect(cdOffset + cdSize).toBe(eocdOffset);

  const entries = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);

    const method = buffer.readUInt16LE(cursor + 10);
    const cdCrc = buffer.readUInt32LE(cursor + 16);
    const cdCompressedSize = buffer.readUInt32LE(cursor + 20);
    const cdUncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');

    cursor += 46 + nameLen + extraLen + commentLen;

    expect(buffer.readUInt32LE(localHeaderOffset)).toBe(0x04034b50);
    const lhMethod = buffer.readUInt16LE(localHeaderOffset + 8);
    const lhCrc = buffer.readUInt32LE(localHeaderOffset + 14);
    const lhCompressedSize = buffer.readUInt32LE(localHeaderOffset + 18);
    const lhUncompressedSize = buffer.readUInt32LE(localHeaderOffset + 22);
    const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const lhName = buffer
      .subarray(localHeaderOffset + 30, localHeaderOffset + 30 + lhNameLen)
      .toString('utf8');

    expect(lhMethod).toBe(method);
    expect(lhCrc).toBe(cdCrc);
    expect(lhCompressedSize).toBe(cdCompressedSize);
    expect(lhUncompressedSize).toBe(cdUncompressedSize);
    expect(lhName).toBe(name);

    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + lhCompressedSize);

    let data;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressed);
    } else {
      throw new Error(`Unsupported compression method: ${method}`);
    }

    expect(data.length).toBe(cdUncompressedSize);
    expect(computeCrc32(data)).toBe(cdCrc);

    entries.push({
      name,
      method,
      crc: cdCrc,
      compressedSize: cdCompressedSize,
      uncompressedSize: cdUncompressedSize,
      data,
    });
  }

  expect(cursor).toBe(cdOffset + cdSize);
  return entries;
}

function collectManifestReferencedAssets(manifest) {
  const assets = new Set();
  for (const iconPath of Object.values(manifest.icons || {})) {
    assets.add(iconPath);
  }
  if (manifest.action?.default_popup) {
    assets.add(manifest.action.default_popup);
  }
  if (typeof manifest.action?.default_icon === 'string') {
    assets.add(manifest.action.default_icon);
  } else if (manifest.action?.default_icon) {
    for (const iconPath of Object.values(manifest.action.default_icon)) {
      assets.add(iconPath);
    }
  }
  if (manifest.background?.service_worker) {
    assets.add(manifest.background.service_worker);
  }
  for (const script of manifest.content_scripts || []) {
    for (const jsFile of script.js || []) assets.add(jsFile);
    for (const cssFile of script.css || []) assets.add(cssFile);
  }
  if (manifest.default_locale) {
    assets.add(`_locales/${manifest.default_locale}/messages.json`);
  }
  return Array.from(assets).sort();
}

function copyRuntimeFilesTo(destDir) {
  for (const relPath of EXPECTED_FILES) {
    const src = path.join(REPO_ROOT, ...relPath.split('/'));
    const dest = path.join(destDir, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

const tempDirs = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcc-package-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('packageExtension (scripts/package.cjs)', () => {
  it('packages the exact 13 runtime files with valid ZIP structure, POSIX paths, and byte-for-byte parity', () => {
    const tmpDir = createTempDir();
    const outputPath = path.join(tmpDir, 'out', 'extension.zip');

    packageExtension({ rootDir: REPO_ROOT, outputPath });

    expect(fs.existsSync(outputPath)).toBe(true);
    const zipBuffer = fs.readFileSync(outputPath);
    const entries = parseZip(zipBuffer);

    const names = entries.map((entry) => entry.name);
    expect(names).toEqual(EXPECTED_FILES);

    for (const name of names) {
      expect(name).not.toContain('\\');
      expect(name.startsWith('/')).toBe(false);
      expect(name.startsWith('./')).toBe(false);
    }
    expect(names).toContain('manifest.json');

    const forbiddenPatterns = [
      /^tests\//,
      /^\.git\//,
      /^\.github\//,
      /^node_modules\//,
      /^dist\//,
      /^scripts\//,
      /^package.*\.json$/,
      /^(playwright|vitest)\.config\./,
      /\.md$/i,
      /^LICENSE$/,
      /^(index|demo)\.html$/,
      /^demo_(screenshot\.png|video\.webp)$/,
      /\.zip$/i,
      /\.DS_Store$/,
    ];
    for (const name of names) {
      for (const pattern of forbiddenPatterns) {
        expect(name).not.toMatch(pattern);
      }
    }

    const entryMap = new Map(entries.map((entry) => [entry.name, entry.data]));
    for (const relPath of EXPECTED_FILES) {
      const sourceBytes = fs.readFileSync(path.join(REPO_ROOT, ...relPath.split('/')));
      const extractedBytes = entryMap.get(relPath);
      expect(extractedBytes).toBeDefined();
      expect(extractedBytes.equals(sourceBytes)).toBe(true);
    }

    const manifest = JSON.parse(entryMap.get('manifest.json').toString('utf8'));
    const referencedAssets = collectManifestReferencedAssets(manifest);
    expect(referencedAssets.length).toBeGreaterThan(0);
    for (const asset of referencedAssets) {
      expect(entryMap.has(asset)).toBe(true);
    }
  });

  it('overwrites cleanly and produces identical bytes when run twice (deterministic)', () => {
    const tmpDir = createTempDir();
    const outputPath = path.join(tmpDir, 'quick-currency-converter.zip');

    packageExtension({ rootDir: REPO_ROOT, outputPath });
    const firstBytes = fs.readFileSync(outputPath);

    packageExtension({ rootDir: REPO_ROOT, outputPath });
    const secondBytes = fs.readFileSync(outputPath);

    expect(firstBytes.equals(secondBytes)).toBe(true);
    expect(parseZip(secondBytes).map((entry) => entry.name)).toEqual(EXPECTED_FILES);
  });

  it('uses <rootDir>/dist/quick-currency-converter-v<version>.zip by default', () => {
    const tmpRoot = createTempDir();
    copyRuntimeFilesTo(tmpRoot);

    const manifest = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'manifest.json'), 'utf8'));
    const expectedPath = path.join(tmpRoot, 'dist', `quick-currency-converter-v${manifest.version}.zip`);

    const result = packageExtension({ rootDir: tmpRoot });

    expect(result.outputPath).toBe(expectedPath);
    expect(fs.existsSync(expectedPath)).toBe(true);
    expect(parseZip(fs.readFileSync(expectedPath)).map((entry) => entry.name)).toEqual(EXPECTED_FILES);
  });

  it('throws a descriptive error and does not write a zip when a required runtime file is missing', () => {
    const tmpRoot = createTempDir();
    copyRuntimeFilesTo(tmpRoot);
    fs.unlinkSync(path.join(tmpRoot, 'background.js'));

    const outputPath = path.join(tmpRoot, 'dist', 'should-not-exist.zip');

    expect(() => packageExtension({ rootDir: tmpRoot, outputPath })).toThrow(/background\.js/);
    expect(fs.existsSync(outputPath)).toBe(false);
  });

  it('throws clearly when manifest.json is missing or invalid', () => {
    const missingRoot = createTempDir();
    copyRuntimeFilesTo(missingRoot);
    fs.unlinkSync(path.join(missingRoot, 'manifest.json'));
    const missingOut = path.join(missingRoot, 'dist', 'missing.zip');

    expect(() => packageExtension({ rootDir: missingRoot, outputPath: missingOut })).toThrow(
      /manifest\.json/
    );
    expect(fs.existsSync(missingOut)).toBe(false);

    const invalidRoot = createTempDir();
    copyRuntimeFilesTo(invalidRoot);
    fs.writeFileSync(path.join(invalidRoot, 'manifest.json'), '{ invalid json', 'utf8');
    const invalidOut = path.join(invalidRoot, 'dist', 'invalid.zip');

    expect(() => packageExtension({ rootDir: invalidRoot, outputPath: invalidOut })).toThrow(
      /manifest\.json/
    );
    expect(fs.existsSync(invalidOut)).toBe(false);
  });
});
