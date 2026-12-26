'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const RUNTIME_FILES = [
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

const RUNTIME_FILE_SET = new Set(RUNTIME_FILES);

// Fixed DOS timestamp (1980-01-01 00:00:00) for deterministic archives.
const DOS_TIME = 0x0000;
const DOS_DATE = 0x0021;
const ZIP_VERSION = 20;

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

function normalizeAssetPath(rawPath) {
  return String(rawPath).replace(/\\/g, '/').replace(/^\.\//, '');
}

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveRelativePath(rootDir, relPosixPath) {
  return path.join(rootDir, ...relPosixPath.split('/'));
}

function readManifest(rootDir) {
  const manifestPath = resolveRelativePath(rootDir, 'manifest.json');
  if (!isRegularFile(manifestPath)) {
    throw new Error('Missing required runtime file: manifest.json');
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid manifest.json: ${error.message}`);
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Invalid manifest.json: expected a JSON object');
  }

  if (typeof manifest.version !== 'string' || manifest.version.trim().length === 0) {
    throw new Error('Invalid manifest.json: missing valid "version" field');
  }

  return manifest;
}

function collectManifestAssets(manifest) {
  const assets = new Set();

  if (manifest.icons && typeof manifest.icons === 'object' && !Array.isArray(manifest.icons)) {
    for (const value of Object.values(manifest.icons)) {
      if (typeof value === 'string' && value.length > 0) {
        assets.add(normalizeAssetPath(value));
      }
    }
  }

  if (manifest.action && typeof manifest.action === 'object') {
    if (typeof manifest.action.default_popup === 'string' && manifest.action.default_popup.length > 0) {
      assets.add(normalizeAssetPath(manifest.action.default_popup));
    }
    const defaultIcon = manifest.action.default_icon;
    if (typeof defaultIcon === 'string' && defaultIcon.length > 0) {
      assets.add(normalizeAssetPath(defaultIcon));
    } else if (defaultIcon && typeof defaultIcon === 'object' && !Array.isArray(defaultIcon)) {
      for (const value of Object.values(defaultIcon)) {
        if (typeof value === 'string' && value.length > 0) {
          assets.add(normalizeAssetPath(value));
        }
      }
    }
  }

  if (
    manifest.background &&
    typeof manifest.background === 'object' &&
    typeof manifest.background.service_worker === 'string' &&
    manifest.background.service_worker.length > 0
  ) {
    assets.add(normalizeAssetPath(manifest.background.service_worker));
  }

  if (Array.isArray(manifest.content_scripts)) {
    for (const script of manifest.content_scripts) {
      if (!script || typeof script !== 'object') continue;
      if (Array.isArray(script.js)) {
        for (const file of script.js) {
          if (typeof file === 'string' && file.length > 0) {
            assets.add(normalizeAssetPath(file));
          }
        }
      }
      if (Array.isArray(script.css)) {
        for (const file of script.css) {
          if (typeof file === 'string' && file.length > 0) {
            assets.add(normalizeAssetPath(file));
          }
        }
      }
    }
  }

  if (typeof manifest.default_locale === 'string' && manifest.default_locale.length > 0) {
    assets.add(`_locales/${manifest.default_locale}/messages.json`);
  }

  return Array.from(assets).sort();
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const crc = computeCrc32(uncompressed);
    const deflated = zlib.deflateRawSync(uncompressed);
    const useDeflate = deflated.length < uncompressed.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : uncompressed;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(ZIP_VERSION, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DOS_TIME, 10);
    localHeader.writeUInt16LE(DOS_DATE, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(ZIP_VERSION, 4);
    centralHeader.writeUInt16LE(ZIP_VERSION, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DOS_TIME, 12);
    centralHeader.writeUInt16LE(DOS_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);

    centralParts.push(centralHeader, nameBuf);

    localOffset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

function packageExtension({ rootDir, outputPath } = {}) {
  const resolvedRootDir = path.resolve(rootDir || path.resolve(__dirname, '..'));
  const manifest = readManifest(resolvedRootDir);
  const version = manifest.version.trim();

  if (!outputPath && (/[\\/]/.test(version) || version === '.' || version === '..')) {
    throw new Error(`Invalid manifest.json version for output filename: ${version}`);
  }

  const manifestAssets = collectManifestAssets(manifest);
  const requiredFiles = Array.from(new Set([...RUNTIME_FILES, ...manifestAssets])).sort();
  const missingFiles = requiredFiles.filter(
    (relPath) => !isRegularFile(resolveRelativePath(resolvedRootDir, relPath))
  );
  if (missingFiles.length > 0) {
    throw new Error(`Missing required runtime file(s): ${missingFiles.join(', ')}`);
  }

  const unallowedAssets = manifestAssets.filter((asset) => !RUNTIME_FILE_SET.has(asset));
  if (unallowedAssets.length > 0) {
    throw new Error(
      `manifest.json references file(s) not included in the runtime allowlist: ${unallowedAssets.join(', ')}`
    );
  }

  const sortedFiles = RUNTIME_FILES.slice().sort();
  const entries = sortedFiles.map((name) => ({
    name,
    data: fs.readFileSync(resolveRelativePath(resolvedRootDir, name)),
  }));

  const zipBuffer = buildZipBuffer(entries);
  const resolvedOutputPath = path.resolve(
    outputPath || path.join(resolvedRootDir, 'dist', `quick-currency-converter-v${version}.zip`)
  );

  fs.mkdirSync(path.dirname(resolvedOutputPath), { recursive: true });
  fs.writeFileSync(resolvedOutputPath, zipBuffer);

  return {
    outputPath: resolvedOutputPath,
    version,
    files: sortedFiles,
    bytes: zipBuffer.length,
  };
}

module.exports = { packageExtension };

if (require.main === module) {
  try {
    const result = packageExtension();
    console.log(
      `Packaged ${result.files.length} files (v${result.version}) -> ${result.outputPath} (${result.bytes} bytes)`
    );
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
