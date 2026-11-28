#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

    execFileSync('zip', ['-9', '-r', '-q', zipPath, '.'], { cwd: stageDir, stdio: 'inherit' });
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
