import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTargetManifest, packageExtension } from '../../scripts/package-extension.mjs';
import { readZipArchive } from '../helpers/zip-reader.js';

const ROOT_MANIFEST = JSON.parse(fs.readFileSync(new URL('../../manifest.json', import.meta.url), 'utf8'));

test('buildTargetManifest strips Firefox keys for chrome and strips service_worker for firefox', () => {
  const chromeManifest = buildTargetManifest(ROOT_MANIFEST, 'chrome');
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.background?.service_worker, 'src/background/service-worker.js');
  assert.equal(chromeManifest.background?.type, 'module');
  assert.equal(chromeManifest.background?.scripts, undefined);
  assert.equal(chromeManifest.browser_specific_settings, undefined);

  const firefoxManifest = buildTargetManifest(ROOT_MANIFEST, 'firefox');
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.deepEqual(firefoxManifest.background?.scripts, ['src/background/service-worker.js']);
  assert.equal(firefoxManifest.background?.type, 'module');
  assert.equal(firefoxManifest.background?.service_worker, undefined);
  assert.equal(firefoxManifest.browser_specific_settings?.gecko?.id, 'webpullbook@wiltongabriel.github.io');
  assert.equal(firefoxManifest.browser_specific_settings?.gecko_android?.strict_min_version, '142.0');

  assert.ok(Array.isArray(ROOT_MANIFEST.background?.scripts));
  assert.equal(typeof ROOT_MANIFEST.background?.service_worker, 'string');
});

test('packageExtension builds clean chrome and firefox ZIPs without dev files or cross-store manifest leftovers', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpullbook-pkg-test-'));
  try {
    const chromePkg = packageExtension({ target: 'chrome', outDir });
    const firefoxPkg = packageExtension({ target: 'firefox', outDir });

    assert.ok(fs.existsSync(chromePkg.zipPath));
    assert.ok(fs.existsSync(firefoxPkg.zipPath));
    assert.ok(chromePkg.sizeBytes > 0);
    assert.ok(firefoxPkg.sizeBytes > 0);

    const chromeArchive = await readZipArchive(fs.readFileSync(chromePkg.zipPath));
    const chromeNames = new Set(chromeArchive.files.keys());
    assert.equal(chromeNames.has('manifest.json'), true);
    assert.equal(chromeNames.has('src/background/service-worker.js'), true);
    assert.equal(chromeNames.has('LICENSE'), true);
    assert.equal(chromeNames.has('README.md'), false);
    assert.equal(chromeNames.has('CHROMEWEBSTORE.md'), false);
    assert.equal(
      [...chromeNames].some((n) => n.startsWith('docs/') || n.startsWith('tests/') || n.startsWith('website/')),
      false
    );

    const packagedChromeManifest = JSON.parse(chromeArchive.files.get('manifest.json').text());
    assert.equal(packagedChromeManifest.background?.scripts, undefined);
    assert.equal(packagedChromeManifest.browser_specific_settings, undefined);
    assert.equal(packagedChromeManifest.background?.service_worker, 'src/background/service-worker.js');

    const firefoxArchive = await readZipArchive(fs.readFileSync(firefoxPkg.zipPath));
    const firefoxNames = new Set(firefoxArchive.files.keys());
    assert.equal(firefoxNames.has('manifest.json'), true);
    assert.equal(firefoxNames.has('README.md'), true);
    assert.equal(firefoxNames.has('README.pt.md'), true);
    assert.equal(firefoxNames.has('CHROMEWEBSTORE.md'), false);

    const packagedFirefoxManifest = JSON.parse(firefoxArchive.files.get('manifest.json').text());
    assert.equal(packagedFirefoxManifest.background?.service_worker, undefined);
    assert.deepEqual(packagedFirefoxManifest.background?.scripts, ['src/background/service-worker.js']);
    assert.equal(packagedFirefoxManifest.browser_specific_settings?.gecko_android?.strict_min_version, '142.0');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
