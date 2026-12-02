#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const TARGET_FILES = {
  chrome: ['_locales', 'icons', 'src', 'LICENSE'],
  firefox: ['_locales', 'icons', 'src', 'LICENSE', 'README.md', 'README.pt.md']
};

export function buildTargetManifest(baseManifest, target) {
  if (!baseManifest || typeof baseManifest !== 'object') {
    throw new Error('Invalid base manifest object');
  }
  if (target !== 'chrome' && target !== 'firefox') {
    throw new Error(`Unsupported packaging target: ${target}`);
  }

  const manifest = structuredClone(baseManifest);
  if (manifest.manifest_version !== 3) {
    throw new Error('manifest_version must be 3');
  }

  if (target === 'chrome') {
    if (typeof manifest.background?.service_worker !== 'string' || !manifest.background.service_worker.trim()) {
      throw new Error('Chrome manifest requires background.service_worker');
    }
    delete manifest.background.scripts;
    delete manifest.browser_specific_settings;

    if (manifest.background.scripts || manifest.browser_specific_settings) {
      throw new Error('Chrome manifest validation failed: unexpected Firefox-only keys remain');
    }
    return manifest;
  }

  if (!Array.isArray(manifest.background?.scripts) || manifest.background.scripts.length === 0) {
    throw new Error('Firefox manifest requires background.scripts');
  }
  delete manifest.background.service_worker;

  if (
    manifest.background.service_worker ||
    !manifest.browser_specific_settings?.gecko?.id ||
    !manifest.browser_specific_settings?.gecko_android?.strict_min_version
  ) {
    throw new Error('Firefox manifest validation failed: missing gecko/gecko_android settings or service_worker remained');
  }
  return manifest;
}

const ZIP_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = ZIP_CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFilesSorted(rootDir, relDir = '') {
  const fullDir = relDir ? path.join(rootDir, relDir) : rootDir;
  const entries = fs.readdirSync(fullDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectFilesSorted(rootDir, rel));
    } else if (entry.isFile()) {
      files.push({ rel, fullPath: path.join(rootDir, rel) });
    }
  }
  return files;
}

function writeZipDirectorySync(stageDir, zipPath) {
  const files = collectFilesSorted(stageDir);
  const now = new Date();
  const year = Math.max(1980, now.getFullYear());
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const rawBytes = new Uint8Array(fs.readFileSync(file.fullPath));
    const nameBytes = Buffer.from(file.rel, 'utf8');
    const crc = crc32(rawBytes);
    const deflated = rawBytes.length > 0 ? new Uint8Array(deflateRawSync(rawBytes, { level: 9 })) : null;
    const useDeflate = Boolean(deflated && deflated.length < rawBytes.length);
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : rawBytes;

    const localHeader = Buffer.alloc(30 + nameBytes.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBytes.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBytes.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBytes.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBytes.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBytes.copy(centralHeader, 46);

    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(zipPath, Buffer.concat([...localParts, ...centralParts, eocd]));
}

export function packageExtension({ target, outDir = 'dist', version = '', rootDir = process.cwd() }) {
  const entries = TARGET_FILES[target];
  if (!entries) {
    throw new Error(`Unsupported packaging target: ${target}`);
  }

  const baseManifestPath = path.join(rootDir, 'manifest.json');
  const baseManifest = JSON.parse(fs.readFileSync(baseManifestPath, 'utf8'));
  const targetManifest = buildTargetManifest(baseManifest, target);
  const resolvedVersion = String(version || baseManifest.version || '').trim();
  if (!resolvedVersion) {
    throw new Error('Unable to resolve extension version for packaging');
  }

  const resolvedOutDir = path.resolve(rootDir, outDir);
  fs.mkdirSync(resolvedOutDir, { recursive: true });
  const zipPath = path.join(resolvedOutDir, `WebPullBook-v${resolvedVersion}-${target}.zip`);
  fs.rmSync(zipPath, { force: true });

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpullbook-pkg-'));
  try {
    for (const rel of entries) {
      const srcPath = path.join(rootDir, rel);
      if (!fs.existsSync(srcPath)) {
        throw new Error(`Missing required package entry: ${rel}`);
      }
      fs.cpSync(srcPath, path.join(stageDir, rel), { recursive: true });
    }
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), `${JSON.stringify(targetManifest, null, 2)}\n`, 'utf8');

    try {
      execFileSync('zip', ['-9', '-r', '-q', zipPath, '.'], { cwd: stageDir, stdio: 'inherit' });
    } catch (err) {
      if (err?.code === 'ENOENT') {
        writeZipDirectorySync(stageDir, zipPath);
      } else {
        throw err;
      }
    }
    const sizeBytes = fs.statSync(zipPath).size;
    return { target, zipPath, sizeBytes, manifest: targetManifest };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

function parseCliArgs(argv) {
  let target = 'all';
  let outDir = 'dist';
  let version = '';

  for (const arg of argv) {
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim();
    } else if (arg.startsWith('--out-dir=')) {
      outDir = arg.slice('--out-dir='.length).trim() || 'dist';
    } else if (arg.startsWith('--version=')) {
      version = arg.slice('--version='.length).trim();
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (target !== 'all' && target !== 'chrome' && target !== 'firefox') {
    throw new Error(`Invalid --target value "${target}". Expected chrome, firefox, or all.`);
  }
  return { target, outDir, version };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { target, outDir, version } = parseCliArgs(process.argv.slice(2));
  const targets = target === 'all' ? ['chrome', 'firefox'] : [target];
  for (const t of targets) {
    const res = packageExtension({ target: t, outDir, version });
    console.log(`[OK] Packaged ${res.target}: ${res.zipPath} (${(res.sizeBytes / 1024).toFixed(1)} KB)`);
  }
}
