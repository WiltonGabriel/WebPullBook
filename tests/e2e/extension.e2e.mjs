import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { readZipArchive } from '../helpers/zip-reader.js';
import { resolveEpubCheckRunner, runEpubCheck } from '../helpers/epubcheck.js';
import { inspectEpubFile } from './helpers/epub-inspector.mjs';
import { createMockNovelServer } from './helpers/mock-novel-server.mjs';

function resolveChromiumExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    const defaultBin = chromium.executablePath();
    if (defaultBin && fs.existsSync(defaultBin)) return undefined;
  } catch {
    // ignore and check local playwright cache
  }
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const dirs = fs
      .readdirSync(cacheDir)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.slice('chromium-'.length)) - Number(a.slice('chromium-'.length)));
    for (const d of dirs) {
      const candidate = path.join(cacheDir, d, 'chrome-linux64', 'chrome');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

async function runE2E() {
  const repoRoot = path.resolve('.');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wpb-e2e-profile-'));
  const headless = process.env.WPB_E2E_HEADED !== '1';
  const { server, serverState } = createMockNovelServer();

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const seriesUrl = `${origin}/series/e2e-book/`;

  let context;
  try {
    const executablePath = resolveChromiumExecutablePath();
    context = await chromium.launchPersistentContext(userDataDir, {
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless,
      acceptDownloads: true,
      args: [
        `--disable-extensions-except=${repoRoot}`,
        `--load-extension=${repoRoot}`,
        '--no-sandbox'
      ]
    });

    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extId = new URL(sw.url()).host;
    assert.ok(extId, 'Extension ID should resolve from MV3 service worker');

    const page = await context.newPage();
    await page.goto(`chrome-extension://${extId}/src/workspace/workspace.html?url=${encodeURIComponent(seriesUrl)}`);

    // Wait for automatic series loading
    await page.waitForFunction(
      () => document.querySelector('#meta-title')?.value === 'Crônica E2E',
      null,
      { timeout: 15000 }
    );
    assert.equal(await page.inputValue('#meta-author'), 'Autora E2E');

    const rowCount = await page.locator('#chapters-tbody tr').count();
    assert.equal(rowCount, 2, 'Should list both extracted chapters');
    assert.equal((await page.textContent('label.safe-mode-card strong')).trim(), 'Modo Seguro');

    // Test volume re-detection button restores volume labels cleanly
    await page.click('#btn-redetect-volumes');
    await page.waitForFunction(
      () => /Detecção de volumes concluída/i.test(document.querySelector('#status-banner')?.textContent || ''),
      null,
      { timeout: 10000 }
    );

    // Test volume toggle-all button (click once deselects all volumes, click again selects all volumes)
    await page.click('#btn-toggle-all-volumes');
    assert.match(await page.textContent('#chapter-count-badge'), /^0 \/ 2/);
    await page.click('#btn-toggle-all-volumes');
    assert.match(await page.textContent('#chapter-count-badge'), /^2 \/ 2/);

    // Unselect all via #btn-unselect-all (inside Ações menu), then select row 0 with Ctrl+Click and row 1 with Shift+Click
    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-unselect-all');
    assert.match(await page.textContent('#chapter-count-badge'), /^0 \/ 2/);
    await page.click('#chapters-tbody tr[data-chap-idx="0"] td.col-idx', { modifiers: ['Control'] });
    assert.match(await page.textContent('#chapter-count-badge'), /^1 \/ 2/);
    await page.click('#chapters-tbody tr[data-chap-idx="1"] td.col-idx', { modifiers: ['Shift'] });
    assert.match(await page.textContent('#chapter-count-badge'), /^2 \/ 2/);

    // 1. Test dry-run chapter preview modal
    await page.click('#btn-preview-chapter');
    await page.waitForSelector('#preview-modal[open]', { timeout: 10000 });
    await page.waitForFunction(
      () => /primeiro capítulo/i.test(document.querySelector('#preview-modal-content')?.textContent || ''),
      null,
      { timeout: 10000 }
    );
    await page.click('#preview-modal .dialog-footer form[method="dialog"] button');
    await page.waitForSelector('#preview-modal[open]', { state: 'detached' });

    // 2. Test Export Profile selector (standard, compact, textonly, compat, custom) & format independence
    const expectedPresetOrder = ['standard', 'compact', 'textonly', 'compat', 'custom'];
    for (const selId of ['#reader-preset', '#adv-reader-preset']) {
      assert.deepEqual(
        await page.$$eval(`${selId} option`, (opts) => opts.map((o) => o.value)),
        expectedPresetOrder,
        `${selId} option order`
      );
    }
    // Picking a profile must keep Output Format intact and overwrite related Advanced Options fields
    await page.selectOption('#output-format', 'md');
    await page.selectOption('#reader-preset', 'compact');
    assert.equal(await page.inputValue('#output-format'), 'md', 'Picking an Export Profile must not override Output Format');
    assert.match(await page.textContent('#reader-preset-summary'), /EPUB, HTML/i);
    await page.selectOption('#output-format', 'epub');

    await page.evaluate(() => {
      const el = document.getElementById('opt-line-height');
      el.value = '2';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(await page.inputValue('#reader-preset'), 'custom');
    await page.selectOption('#reader-preset', 'textonly');
    assert.equal(await page.isChecked('#opt-skip-images'), true, 'Text Only should skip images');
    assert.equal(await page.inputValue('#opt-line-height'), '1.55', 'Preset should reset line height');
    assert.equal(await page.inputValue('#opt-img-res'), '1080');
    assert.equal(await page.locator('#opt-delay-quick').count(), 0, 'Manual latency control should live only in Advanced Options');
    assert.equal(await page.locator('#opt-toc-position').count(), 0, 'TOC position selector should be removed (TOC always at start)');
    assert.equal(await page.isChecked('#opt-add-end-page'), true, 'End-of-Book page should be enabled by default');

    await page.click('[data-tab="advanced"]');
    await page.selectOption('#adv-reader-preset', 'compat');
    await page.click('[data-tab="main"]');
    assert.equal(await page.isChecked('#opt-skip-images'), false);
    assert.equal(await page.isChecked('#opt-popup-footnotes'), false, 'Compatibility profile disables pop-up footnotes');
    assert.equal(await page.isChecked('#opt-epub3'), false);
    assert.equal(await page.inputValue('#opt-img-res'), '1200');
    assert.equal(await page.inputValue('#opt-text-align'), 'justify');
    assert.equal(
      await page.evaluate(() => !document.getElementById('legacy-preset-warning').classList.contains('hidden')),
      true,
      'Compatibility warning note should be visible when compat preset is active'
    );
    await page.selectOption('#reader-preset', 'compact');
    assert.equal(await page.isChecked('#opt-epub3'), true, 'Compact preset should enable EPUB 3');
    assert.equal(await page.inputValue('#opt-img-res'), '1200', 'Compact preset should set 1200px resolution');
    assert.equal(await page.inputValue('#adv-reader-preset'), 'compact', 'Advanced preset selector should stay synced');
    assert.equal(await page.locator('#opt-grayscale-images').count(), 0, 'Grayscale option should be removed');
    await page.selectOption('#reader-preset', 'standard');
    assert.equal(await page.isChecked('#opt-epub3'), true, 'Standard preset should keep EPUB 3');
    assert.equal(
      await page.evaluate(() => document.getElementById('legacy-preset-warning').classList.contains('hidden')),
      true,
      'Compatibility warning note should hide when standard preset is selected'
    );

    // 3. Test Auto Cover generator + interactive Cover Editor modal, then restore original cover URL
    const origCoverUrl = await page.inputValue('#meta-cover-url');
    await page.click('#btn-generate-cover');
    const generatedCover = await page.inputValue('#meta-cover-url');
    assert.match(generatedCover, /^data:image\/jpeg;base64,/);

    await page.click('#btn-edit-cover');
    await page.waitForSelector('#cover-editor-modal[open]', { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector('#btn-apply-cover-edit')?.disabled, null, { timeout: 10000 });
    await page.selectOption('#cover-editor-aspect', '2:3');
    await page.click('#btn-cover-zoom-out');
    await page.click('#btn-apply-cover-edit');
    await page.waitForSelector('#cover-editor-modal[open]', { state: 'detached' });
    assert.match(await page.inputValue('#meta-cover-url'), /^data:image\/jpeg;base64,/);

    await page.click('#btn-reload-cover');
    await page.waitForFunction(
      (orig) => document.querySelector('#meta-cover-url')?.value === orig,
      origCoverUrl,
      { timeout: 10000 }
    );
    assert.equal(await page.inputValue('#meta-cover-url'), origCoverUrl, 'Reload Cover should restore the original series cover');
    const langLabels = await page.$$eval('#opt-ui-lang option', (opts) => opts.map((o) => o.textContent.trim()));
    assert.deepEqual(langLabels, ['Português', 'English']);
    const themeLabels = await page.$$eval('#opt-theme option', (opts) => opts.map((o) => o.textContent.trim()));
    assert.ok(themeLabels.every((l) => /^[\p{L}\- ()]+$/u.test(l)), `Theme options must have no emojis: ${themeLabels.join(', ')}`);
    await page.fill('#meta-cover-url', origCoverUrl);

    // 4. Test Domain Rule persistence & Library batch check
    await page.click('#btn-save-library');
    await page.click('[data-tab="library"]');
    await page.click('#btn-check-all-library');
    await page.waitForSelector('#library-grid .lib-status-pill', { timeout: 15000 });
    assert.match(await page.textContent('#library-grid .lib-status-pill'), /Em dia/i);

    await page.click('[data-tab="advanced"]');
    // Verify Capa <-> Ilustrações toggle hides arrows in Capa and shows them in Ilustrações
    await page.click('[data-tab="main"]');
    assert.equal(await page.isVisible('#btn-illus-prev'), false);
    await page.click('#btn-toggle-cover-mode');
    assert.equal(await page.isVisible('#btn-illus-prev'), true);
    assert.equal(await page.isVisible('#illustrations-bar'), true);
    await page.click('#btn-toggle-cover-mode');
    assert.equal(await page.isVisible('#btn-illus-prev'), false);
    await page.click('[data-tab="advanced"]');
    // Test Advanced preset sync + auto-switch to Custom when manual field changes
    await page.selectOption('#adv-reader-preset', 'compact');
    assert.equal(await page.inputValue('#reader-preset'), 'compact', 'Main preset should sync from Advanced');
    assert.equal(await page.isChecked('#opt-epub3'), true);
    // Presets are fixed: ANY advanced option edit (even one outside the preset fields) switches to Custom
    await page.click('#settings-nav [data-settings-cat="network"]');
    await page.fill('#opt-delay', '123');
    await page.dispatchEvent('#opt-delay', 'change');
    assert.equal(await page.inputValue('#opt-delay'), '123', 'Advanced #opt-delay should hold manual latency without Safe Mode');
    assert.equal(await page.inputValue('#adv-reader-preset'), 'custom', 'Editing delay must switch Advanced preset to custom');
    assert.equal(await page.inputValue('#reader-preset'), 'custom', 'Editing delay must switch Main preset to custom');
    await page.click('#settings-nav [data-settings-cat="general"]');
    await page.selectOption('#adv-reader-preset', 'compact');
    await page.click('#settings-nav [data-settings-cat="images"]');
    await page.fill('#opt-img-res', '900');
    await page.dispatchEvent('#opt-img-res', 'change');
    assert.equal(await page.inputValue('#adv-reader-preset'), 'custom', 'Manual change should switch Advanced preset to custom');
    assert.equal(await page.inputValue('#reader-preset'), 'custom', 'Manual change should switch Main preset to custom');

    // Test Export & Import JSON options bundle
    await page.click('#settings-nav [data-settings-cat="backup"]');
    const [exportedOptsDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('#btn-export-opts')
    ]);
    const exportedJsonPath = path.join(userDataDir, 'exported-opts.json');
    await exportedOptsDownload.saveAs(exportedJsonPath);
    const exportedJson = JSON.parse(fs.readFileSync(exportedJsonPath, 'utf8'));
    assert.equal(exportedJson.options.compressedResolution, 900);
    exportedJson.options.compressedResolution = 750;
    const importJsonPath = path.join(userDataDir, 'import-opts.json');
    fs.writeFileSync(importJsonPath, JSON.stringify(exportedJson, null, 2));
    await page.setInputFiles('#input-import-opts', importJsonPath);
    await page.waitForFunction(() => document.querySelector('#opt-img-res')?.value === '750', null, { timeout: 5000 });

    await page.click('#settings-nav [data-settings-cat="extraction"]');
    await page.click('.settings-subtabs[data-subtab-group="extraction"] [data-settings-subtab="selectors"]');
    await page.fill('#opt-content-selector', '.epcontent');
    await page.click('#btn-save-domain-rule');
    await page.click('.settings-subtabs[data-subtab-group="extraction"] [data-settings-subtab="rules"]');
    await page.waitForSelector('#domain-rules-list .domain-rule-chip');
    assert.match(await page.textContent('#domain-rules-list'), /127\.0\.0\.1/);

    // Verify custom folder name, organization presets, custom folder template, and live preview
    await page.click('#settings-nav [data-settings-cat="files"]');
    await page.fill('#opt-root-folder', 'Biblioteca/Novels');
    await page.selectOption('#opt-folder-layout', 'root-author-title');
    assert.match(await page.textContent('#path-preview-text'), /^Downloads\/Biblioteca\/Novels\//);

    await page.selectOption('#opt-folder-layout', 'custom');
    assert.equal(
      await page.evaluate(() => !document.getElementById('custom-folder-template-wrap').classList.contains('hidden')),
      true,
      'Custom folder template field should appear when layout is custom'
    );
    await page.fill('#opt-folder-template', '%Root%/%Format%/%Title%');
    assert.match(await page.textContent('#path-preview-text'), /Downloads\/Biblioteca\/Novels\/EPUB\//);

    // Verify section reset requires confirmation, resets ONLY its card, and displays section-specific banner
    await page.fill('#opt-custom-filename', '%Title%-Custom');
    await page.click('#settings-nav [data-settings-cat="network"]');
    await page.fill('#opt-retries', '4');
    await page.click('#btn-settings-reset-current');
    await page.waitForSelector('#confirm-reset-modal[open]');
    await page.click('#confirm-reset-modal button[value="cancel"]');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });
    assert.equal(await page.inputValue('#opt-retries'), '4', 'Cancelling section reset must keep retries');

    await page.click('#btn-settings-reset-current');
    await page.waitForSelector('#confirm-reset-modal[open]');
    await page.click('#btn-confirm-reset-all');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });
    assert.equal(await page.inputValue('#opt-retries'), '2', 'Network reset should restore retries');
    assert.equal(
      await page.inputValue('#opt-custom-filename'),
      '%Title%-Custom',
      'Network reset must NOT touch Files section'
    );
    assert.equal(await page.inputValue('#opt-root-folder'), 'Biblioteca/Novels');
    assert.match(await page.textContent('#status-banner'), /Rede/);

    // Verify Global Reset requires confirmation modal (cancel keeps edits, confirm resets all)
    await page.click('#settings-nav [data-settings-cat="backup"]');
    await page.click('#btn-reset-all-opts');
    await page.waitForSelector('#confirm-reset-modal[open]');
    await page.click('#confirm-reset-modal button[value="cancel"]');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });
    assert.equal(await page.inputValue('#opt-custom-filename'), '%Title%-Custom');

    await page.click('#btn-reset-all-opts');
    await page.waitForSelector('#confirm-reset-modal[open]');
    await page.click('#btn-confirm-reset-all');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });
    assert.equal(await page.inputValue('#opt-custom-filename'), '%Filename%');
    assert.equal(await page.inputValue('#opt-root-folder'), 'WebPullBook');
    assert.equal(await page.inputValue('#opt-folder-layout'), 'root-title');
    assert.match(await page.textContent('#status-banner'), /Todas as configurações foram restauradas/);

    // Configure custom root folder + author/title organization before exporting E2E EPUB
    await page.click('#settings-nav [data-settings-cat="files"]');
    await page.fill('#opt-root-folder', 'MinhaEstante');
    await page.selectOption('#opt-folder-layout', 'root-author-title');
    await page.click('#settings-nav [data-settings-cat="network"]');
    await page.fill('#opt-delay', '0');
    assert.equal(await page.inputValue('#opt-root-folder'), 'MinhaEstante');
    assert.match(await page.textContent('#path-preview-text'), /^Downloads\/MinhaEstante\/Autora E2E\/Crônica E2E\//);
    await page.click('[data-tab="main"]');

    // Trigger EPUB packaging and capture Chromium download event
    const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.click('#btn-pack-epub');
    const download = await downloadPromise;
    await page.waitForSelector('#export-report:not(.hidden)', { timeout: 15000 });
    assert.match(
      await page.textContent('#log-output'),
      /Arquivo salvo: Downloads\/MinhaEstante\//,
      'Log should reflect the configured custom root folder and organization'
    );

    const epubOutPath = path.join(userDataDir, 'downloaded-e2e.epub');
    await download.saveAs(epubOutPath);
    const epubBytes = fs.readFileSync(epubOutPath);
    assert.ok(epubBytes.length > 500, 'Downloaded EPUB should be non-empty');

    // Verify ZIP/EPUB contents (EPUB 3 under standard preset includes both nav.xhtml and clickable text/toc.xhtml)
    const zip = await readZipArchive(epubBytes);
    assert.equal(zip.entries[0].name, 'mimetype');
    assert.equal(zip.entries[0].text(), 'application/epub+zip');
    assert.ok(zip.files.has('OEBPS/nav.xhtml'), 'Standard preset should export EPUB 3 with nav.xhtml');
    assert.ok(zip.files.has('OEBPS/text/toc.xhtml'), 'EPUB 3 should include separate clickable OEBPS/text/toc.xhtml');
    assert.ok(zip.files.has('OEBPS/text/ch_0001.xhtml'));
    assert.ok(zip.files.has('OEBPS/text/ch_0002.xhtml'));
    assert.match(zip.files.get('OEBPS/text/ch_0001.xhtml').text(), /Primeiro Ato|Texto editado no E2E/);
    assert.doesNotMatch(zip.files.get('OEBPS/text/ch_0002.xhtml').text(), /blocked-403\.png/);

    // Verify always-visible Pause/Cancel buttons return disabled after export completes
    assert.equal(await page.isVisible('#btn-pause'), true, 'Pause button should always remain visible');
    assert.equal(await page.isDisabled('#btn-pause'), true, 'Pause button should be disabled when idle');
    assert.equal(await page.isDisabled('#btn-cancel'), true, 'Cancel button should be disabled when idle');

    // Verify Compatibility Preset Warning & no B&W badge
    await page.selectOption('#reader-preset', 'compat');
    await page.waitForSelector('#legacy-preset-warning:not(.hidden)', { timeout: 5000 });
    assert.equal(await page.locator('#cover-eink-badge').count(), 0, 'E-Ink B&W badge should be removed');
    await page.selectOption('#reader-preset', 'standard');
    await page.waitForSelector('#legacy-preset-warning.hidden', { state: 'attached', timeout: 5000 });

    // Verify diagnostic telemetry logs & filter controls
    await page.click('.tab-btn[data-tab="logs"]');
    await page.waitForSelector('#tab-logs:not(.hidden)', { timeout: 5000 });
    const allLogsText = await page.textContent('#log-output');
    assert.match(allLogsText, /\[PARSER\]/, 'Logs should contain parser diagnostic telemetry');
    assert.match(allLogsText, /\[IMG\]/, 'Logs should contain image download diagnostic telemetry');
    assert.match(allLogsText, /\[BUILD\]/, 'Logs should contain EPUB build timing telemetry');
    assert.equal(
      await page.evaluate(() => document.getElementById('loading-overlay')?.classList.contains('hidden')),
      true,
      'Loading overlay should be hidden once loading finishes'
    );
    const infoLogsBeforeFilter = await page.locator('.log-line.log-info').count();
    assert.ok(infoLogsBeforeFilter > 0, 'Logs should render info entries before filtering');
    await page.click('#log-filter-warn');
    assert.equal(await page.locator('.log-line.log-info').count(), 0, 'Warn filter should hide info lines');
    assert.equal(await page.locator('.log-line.log-error').count(), 0, 'Warn filter should hide error lines');
    await page.click('#log-filter-error');
    assert.equal(await page.locator('.log-line.log-warn').count(), 0, 'Error filter should hide warn lines');
    assert.equal(await page.locator('.log-line.log-info').count(), 0, 'Error filter should hide info lines');
    await page.click('#log-filter-all');
    assert.ok((await page.locator('.log-line.log-info').count()) > 0, 'All filter should restore info lines');
    assert.equal(await page.isVisible('#btn-copy-logs'), true, 'Copy logs button should be visible');
    await page.click('.tab-btn[data-tab="main"]');
    await page.waitForSelector('#tab-main:not(.hidden)', { timeout: 5000 });

    // Verify EPUBCheck on the real browser-generated EPUB if available
    if (resolveEpubCheckRunner()) {
      const checkRes = runEpubCheck(epubOutPath);
      assert.equal(checkRes.ok, true, `E2E EPUB failed EPUBCheck:\n${checkRes.output}`);
      console.log('[OK] E2E downloaded EPUB passed W3C EPUBCheck');
    } else if (process.env.REQUIRE_EPUBCHECK === '1') {
      assert.fail('REQUIRE_EPUBCHECK=1 is set, but EPUBCheck was not found.');
    }

    // Verify UI status, non-grave warning report, log badges, and click-to-log jump
    await page.waitForSelector('#export-report:not(.hidden)', { timeout: 10000 });
    const reportText = await page.textContent('#export-report');
    assert.match(reportText, /Não é grave/i);
    assert.match(reportText, /Avisos leves: 1/);

    const warnBadge = await page.textContent('#log-warn-badge');
    assert.equal(warnBadge.trim(), '1');
    const errorBadgeHidden = await page.locator('#log-error-badge').evaluate((el) => el.classList.contains('hidden'));
    assert.equal(errorBadgeHidden, true, 'Grave error badge should remain hidden on image-only 403 warning');

    // Report exposes direct clickable links to original chapter & failed image URL
    assert.equal(await page.locator('#export-report a.report-ext-link').count(), 2);

    // Click report link -> opens Logs tab, highlights log line, and renders clickable URLs inside log
    await page.click('#export-report .report-jump-btn');
    await page.waitForSelector('#tab-logs:not(.hidden)');
    const highlighted = await page.locator('#log-output .log-line.log-highlight').count();
    assert.equal(highlighted, 1);
    assert.ok((await page.locator('#log-output .log-line.log-highlight a.log-link').count()) >= 2);
    await page.click('.tab-btn[data-tab="main"]');
    await page.waitForSelector('#tab-main:not(.hidden)', { timeout: 5000 });

    // Verify Quick Chapter Edit in Preview Modal & Chapter Merge
    await page.click('#chapters-tbody tr:first-child .chap-preview-btn');
    await page.waitForSelector('#preview-modal[open]', { timeout: 10000 });
    await page.waitForSelector('#btn-preview-toggle-edit:not(.hidden)', { timeout: 10000 });
    await page.click('#btn-preview-toggle-edit');
    await page.fill('#preview-edit-title-input', 'Capítulo 1 — Editado E2E');
    await page.evaluate(() => {
      const pane = document.querySelector('#preview-modal-content');
      pane.innerHTML = '<p>Texto editado no E2E.</p>';
    });
    await page.click('#btn-preview-save-edit');
    await page.click('#preview-modal .dialog-footer form[method="dialog"] button');
    await page.waitForSelector('#preview-modal[open]', { state: 'detached' });
    await page.waitForSelector('#chapters-tbody tr:first-child .badge.edited', { timeout: 5000 });

    // Switch to Compatibility preset before re-packing and verify exported EPUB is actually EPUB 2 (no nav.xhtml)
    await page.selectOption('#reader-preset', 'compat');
    assert.equal(await page.isChecked('#opt-epub3'), false, 'Compatibility profile should set EPUB 2 in UI');
    assert.equal(await page.inputValue('#adv-reader-preset'), 'compat');
    const [editedDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 25000 }),
      page.click('#btn-pack-epub')
    ]);
    await page.waitForSelector('#progress-label:has-text("Concluído")', { timeout: 15000 });
    const editedEpubPath = path.join(userDataDir, 'downloaded-edited-e2e.epub');
    await editedDownload.saveAs(editedEpubPath);
    const editedZip = await readZipArchive(fs.readFileSync(editedEpubPath));
    assert.equal(editedZip.files.has('OEBPS/nav.xhtml'), false, 'Kindle (Antigo) preset must export EPUB 2 without nav.xhtml');
    assert.match(editedZip.files.get('OEBPS/text/ch_0001.xhtml').text(), /Texto editado no E2E\./);

    // Merge the 2 checked chapters into 1 combined chapter
    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-merge-chapters');
    await page.waitForSelector('#merge-chapters-modal[open]', { timeout: 5000 });
    await page.fill('#merge-chapters-title-input', 'Capítulo Único E2E');
    await page.click('#btn-confirm-merge-chapters');
    await page.waitForSelector('#merge-chapters-modal[open]', { state: 'detached' });
    assert.equal(await page.locator('#chapters-tbody tr').count(), 1);
    assert.match(await page.textContent('#chapters-tbody tr:first-child'), /Capítulo Único E2E/);

    // Verify Batch Download Updates & Optional Unified vs By-Site Library Organization (preserving origin badges)
    await page.click('[data-tab="library"]');
    assert.equal(await page.isVisible('#btn-download-library-updates'), true);
    assert.equal(await page.isVisible('#opt-library-view-mode'), true);
    await page.evaluate(async () => {
      const res = await chrome.storage.local.get('wpbLibrary');
      const list = Array.isArray(res?.wpbLibrary) ? res.wpbLibrary : [];
      list.push({
        id: 'https://second-site.example.org/series/other-novel/',
        startingUrl: 'https://second-site.example.org/series/other-novel/',
        sourceDomain: 'second-site.example.org',
        title: 'Obra de Outro Site',
        author: 'Outro Autor',
        totalChapters: 5,
        knownUrls: [],
        updatedAt: new Date().toISOString()
      });
      await chrome.storage.local.set({ wpbLibrary: list });
    });
    await page.waitForFunction(() => document.querySelectorAll('#library-grid .lib-card').length === 2, null, { timeout: 5000 });
    assert.equal(await page.locator('#library-grid .lib-source-badge').count(), 2, 'Unified mode must preserve origin badges on all cards');

    // Switch to Separated by Site mode (must group by origin without resetting reader preset!)
    await page.selectOption('#opt-library-view-mode', 'by-site');
    await page.waitForSelector('#library-grid.is-grouped .lib-site-group', { timeout: 5000 });
    assert.equal(await page.locator('#library-grid .lib-site-group').count(), 2, 'By-site mode should group library into 2 site sections');
    assert.equal(await page.inputValue('#reader-preset'), 'compat', 'Changing library view mode must not alter export profile');

    // Filter to a single site and then restore unified mode
    await page.selectOption('#library-site-filter', 'second-site.example.org');
    assert.equal(await page.locator('#library-grid .lib-card').count(), 1);
    await page.selectOption('#library-site-filter', 'all');
    await page.selectOption('#opt-library-view-mode', 'unified');
    await page.waitForFunction(() => document.querySelectorAll('#library-grid .lib-site-group').length === 0, null, { timeout: 5000 });
    assert.equal(await page.locator('#library-grid .lib-site-group').count(), 0);
    assert.equal(await page.locator('#library-grid .lib-card').count(), 2);

    // Verify Clear All Cache requires confirmation modal before deleting
    await page.click('#btn-clear-all-cache');
    await page.waitForSelector('#confirm-reset-modal[open]', { timeout: 5000 });
    await page.click('#confirm-reset-modal button[value="cancel"]');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });

    // Reload workspace tab and verify Export Profile ('compat') & Advanced Options persisted cleanly
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#reader-preset')?.value === 'compat', null, { timeout: 10000 });
    assert.equal(await page.inputValue('#adv-reader-preset'), 'compat');
    assert.equal(await page.isChecked('#opt-epub3'), false);
    assert.equal(await page.inputValue('#opt-img-res'), '1200');
    await page.selectOption('#reader-preset', 'standard');
    await page.click('[data-tab="main"]');

    // 5. Test interactive Merge Tabs modal (Unificar + Lote modes)
    const tab1 = await context.newPage();
    await tab1.goto(`http://127.0.0.1:${port}/series/e2e-book/cap-01/`);
    const tab2 = await context.newPage();
    await tab2.goto(`http://127.0.0.1:${port}/series/e2e-book/cap-02/`);
    await page.bringToFront();
    await page.click('[data-tab="main"]');
    await page.click('#btn-merge-tabs');
    await page.waitForSelector('#merge-tabs-modal[open]', { timeout: 10000 });
    assert.equal(await page.locator('#merge-tabs-list .merge-tab-row').count(), 2);

    // Preview first detected tab with eye button inside Merge modal
    await page.click('#merge-tabs-list .merge-tab-row:first-child button[title]');
    await page.waitForSelector('#preview-modal[open]', { timeout: 10000 });
    await page.waitForFunction(
      () => /primeiro capítulo|Texto editado/i.test(document.querySelector('#preview-modal-content')?.textContent || ''),
      null,
      { timeout: 10000 }
    );
    await page.click('#preview-modal .dialog-footer form[method="dialog"] button');
    await page.waitForSelector('#preview-modal[open]', { state: 'detached' });

    // Switch to separate-books mode under Unificar, uncheck 2nd tab, rename 1st book, and confirm
    await page.selectOption('#merge-organize-mode', 'separate-books');
    await page.fill('#merge-tabs-list .merge-tab-row:first-child input.merge-tab-vol', 'Livro Independente Teste');
    await page.uncheck('#merge-tabs-list .merge-tab-row:nth-child(2) input[type="checkbox"]');
    await page.click('#btn-confirm-merge-tabs');
    await page.waitForSelector('#merge-tabs-modal[open]', { state: 'detached' });
    assert.equal(await page.locator('#chapters-tbody tr').count(), 1);
    assert.equal(
      await page.isChecked('input[name="pack-mode"][value="by-volume"]'),
      true,
      'Separate books mode should activate by-volume pack mode'
    );

    // Test Lote mode (loads each selected tab as a full standalone book in #batch-queue-bar)
    await tab1.goto(`http://127.0.0.1:${port}/series/e2e-book/`);
    await tab2.goto(`http://127.0.0.1:${port}/generic-novel/`);
    await page.bringToFront();
    await page.click('#btn-merge-tabs');
    await page.waitForSelector('#merge-tabs-modal[open]', { timeout: 10000 });
    await page.check('input[name="merge-primary-mode"][value="batch"]');
    await page.click('#btn-confirm-merge-tabs');
    await page.waitForSelector('#merge-tabs-modal[open]', { state: 'detached' });
    await page.waitForSelector('#batch-queue-bar:not(.hidden)', { timeout: 15000 });
    assert.equal(await page.locator('#batch-queue-list .batch-queue-card').count(), 2);
    await page.click('#batch-queue-list .batch-queue-card:nth-child(2)');
    assert.equal(await page.inputValue('#meta-title'), 'Obra Genérica Auto-Detectada');
    await page.click('#btn-clear-batch-queue');
    await page.waitForSelector('#batch-queue-bar.hidden', { state: 'attached', timeout: 5000 });
    await tab1.close();
    await tab2.close();

    // 6. Remove saved 127.0.0.1 rule and test intelligent automatic selector prefill on unknown generic HTML site
    await page.click('[data-tab="advanced"]');
    await page.click('#settings-nav [data-settings-cat="extraction"]');
    await page.click('.settings-subtabs[data-subtab-group="extraction"] [data-settings-subtab="rules"]');
    await page.click('#domain-rules-list .domain-rule-chip button:last-child');
    await page.waitForSelector('#confirm-reset-modal[open]', { timeout: 5000 });
    await page.click('#btn-confirm-reset-all');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });
    await page.waitForFunction(() => document.querySelectorAll('#domain-rules-list .domain-rule-chip').length === 0);
    await page.click('[data-tab="main"]');
    await page.fill('#starting-url', `http://127.0.0.1:${port}/generic-novel/`);
    await page.click('#btn-load-series');
    await page.waitForFunction(
      () => document.querySelectorAll('#chapters-tbody tr').length === 2 && Boolean(document.querySelector('#opt-list-selector')?.value),
      null,
      { timeout: 10000 }
    );
    const autoListSel = await page.inputValue('#opt-list-selector');
    const autoContentSel = await page.inputValue('#opt-content-selector');
    assert.ok(autoListSel.includes('novel-toc'), `Expected auto-detected list selector, got "${autoListSel}"`);
    assert.ok(autoContentSel.includes('prose-story'), `Expected auto-detected content selector, got "${autoContentSel}"`);
    assert.match(
      await page.inputValue('#meta-cover-url'),
      /^data:image\/jpeg;base64,/,
      'Series without a detected cover should automatically receive the default WebPullBook cover'
    );

    // 6a. Test Volume <select>, confirmed Remove Unchecked + Undo, Extraction Mode sync, and Smart Assistant seed inference
    assert.equal(await page.locator('#chapters-tbody select.vol-inline-select').count(), 2);
    await page.uncheck('#chapters-tbody tr[data-chap-idx="1"] .col-check input[type="checkbox"]');
    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-remove-unchecked');
    await page.waitForSelector('#confirm-reset-modal[open]', { timeout: 5000 });
    await page.click('#btn-confirm-reset-all');
    await page.waitForSelector('#confirm-reset-modal[open]', { state: 'detached' });
    assert.equal(await page.locator('#chapters-tbody tr').count(), 1);
    await page.waitForSelector('#chapters-undo-bar:not(.hidden)', { timeout: 5000 });
    await page.click('#btn-undo-remove-chapters');
    assert.equal(await page.locator('#chapters-tbody tr').count(), 2);

    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-unselect-all');
    assert.match(await page.textContent('#chapter-count-badge'), /^0 \/ 2/);
    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-select-all');
    assert.match(await page.textContent('#chapter-count-badge'), /^2 \/ 2/);
    const firstRowBefore = (await page.textContent('#chapters-tbody tr[data-chap-idx="0"] td:nth-child(4) > span')).trim();
    await page.click('#btn-reverse-order');
    const firstRowAfter = (await page.textContent('#chapters-tbody tr[data-chap-idx="0"] td:nth-child(4) > span')).trim();
    assert.notEqual(firstRowAfter, firstRowBefore);
    await page.click('#btn-reverse-order');
    assert.equal((await page.textContent('#chapters-tbody tr[data-chap-idx="0"] td:nth-child(4) > span')).trim(), firstRowBefore);

    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-edit-urls');
    await page.waitForSelector('#edit-urls-modal[open]', { timeout: 5000 });
    await page.fill('#edit-urls-add-url', `http://127.0.0.1:${port}/generic-novel/ch-3`);
    await page.fill('#edit-urls-add-title', 'Ch 3 Added');
    await page.click('#btn-edit-urls-add-row');
    await page.click('#btn-save-edited-urls');
    await page.waitForFunction(() => document.querySelectorAll('#chapters-tbody tr').length === 3, null, { timeout: 5000 });
    await page.click('#chapters-tbody tr[data-chap-idx="2"] .chap-delete-btn');
    assert.equal(await page.locator('#chapters-tbody tr').count(), 2);
    await page.click('#chapters-actions-menu > summary');
    await page.click('#btn-edit-urls');
    await page.waitForSelector('#edit-urls-modal[open]', { timeout: 5000 });
    await page.click('#edit-urls-modal button[value="cancel"]');
    await page.waitForSelector('#edit-urls-modal[open]', { state: 'detached' });

    await page.click('#btn-toggle-smart-assistant');
    await page.waitForSelector('#smart-assistant-card:not(.hidden)', { timeout: 5000 });
    await page.waitForSelector('#smart-seed-section:not(.hidden)', { timeout: 5000 });
    await page.waitForSelector('#smart-seed-required-notice', { state: 'hidden', timeout: 5000 });
    await page.fill('#smart-first-url', `http://127.0.0.1:${port}/generic-novel/ch-1`);
    await page.waitForSelector('#smart-seed-required-notice', { state: 'hidden', timeout: 5000 });
    await page.click('#btn-smart-infer');
    await page.waitForFunction(
      () => document.querySelectorAll('#chapters-tbody tr').length === 2,
      null,
      { timeout: 10000 }
    );
    await page.fill('#smart-first-url', '');
    await page.waitForSelector('#smart-seed-required-notice', { state: 'hidden', timeout: 5000 });

    await page.click('[data-tab="advanced"]');
    await page.click('#settings-nav [data-settings-cat="extraction"]');
    await page.click('.settings-subtabs[data-subtab-group="extraction"] [data-settings-subtab="selectors"]');
    assert.equal(await page.inputValue('#opt-first-chapter-url'), '');
    await page.click('.settings-subtabs[data-subtab-group="extraction"] [data-settings-subtab="auto"]');
    await page.click('#settings-nav [data-settings-cat="general"]');
    await page.selectOption('#adv-extraction-mode', 'manual');
    await page.click('#settings-nav [data-settings-cat="extraction"]');
    assert.equal(await page.inputValue('#opt-extraction-mode'), 'manual');
    assert.equal(await page.isDisabled('#opt-crawl-next'), true);
    await page.click('#settings-nav [data-settings-cat="general"]');
    await page.selectOption('#adv-extraction-mode', 'auto');
    await page.click('#settings-nav [data-settings-cat="extraction"]');
    assert.equal(await page.inputValue('#opt-extraction-mode'), 'auto');
    await page.click('[data-tab="main"]');

    // 6b. Test inline "Test selectors" diagnostic (valid selectors + invalid CSS syntax error handling)
    await page.click('[data-tab="advanced"]');
    await page.click('#settings-nav [data-settings-cat="extraction"]');
    await page.click('.settings-subtabs[data-subtab-group="extraction"] [data-settings-subtab="selectors"]');
    await page.click('#btn-test-selectors');
    await page.waitForFunction(
      () => !document.querySelector('#selector-test-result')?.classList.contains('hidden') &&
        /2 capítulo|2 chapter/i.test(document.querySelector('#selector-test-result')?.textContent || ''),
      null,
      { timeout: 10000 }
    );
    await page.fill('#opt-content-selector', 'div[');
    await page.click('#btn-test-selectors');
    await page.waitForFunction(
      () => /inválido|invalid/i.test(document.querySelector('#selector-test-result')?.textContent || ''),
      null,
      { timeout: 5000 }
    );
    await page.fill('#opt-content-selector', autoContentSel);
    await page.click('[data-tab="main"]');

    // 7a. Test zero-network live DOM capture via sourceTabId against a real Chromium tab
    const liveSrcTab = await context.newPage();
    await liveSrcTab.goto(seriesUrl);
    await liveSrcTab.waitForLoadState('load');
    await liveSrcTab.evaluate(() => {
      document.querySelector('h1.entry-title').textContent = 'Crônica Live Tab DOM';
    });
    const liveTabId = await page.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({});
      return tabs.find((t) => t.url === targetUrl)?.id ?? null;
    }, seriesUrl);
    assert.ok(typeof liveTabId === 'number', 'Should resolve active tabId via chrome.tabs.query');

    const srcTabWorkspace = await context.newPage();
    await srcTabWorkspace.goto(
      `chrome-extension://${extId}/src/workspace/workspace.html?url=${encodeURIComponent(seriesUrl)}&sourceTabId=${liveTabId}`
    );
    await srcTabWorkspace.waitForFunction(
      () => document.querySelector('#meta-title')?.value === 'Crônica Live Tab DOM',
      null,
      { timeout: 15000 }
    );
    assert.equal(await srcTabWorkspace.locator('#chapters-tbody tr').count(), 2);
    await srcTabWorkspace.close();
    await liveSrcTab.close();

    // 7b. Test automatic SPA tab-render fallback (TabRenderPool + executeScript) in a fresh workspace tab
    const spaUrl = `http://127.0.0.1:${port}/spa-novel/`;
    const spaPage = await context.newPage();
    await spaPage.goto(`chrome-extension://${extId}/src/workspace/workspace.html?url=${encodeURIComponent(spaUrl)}`);
    await spaPage.waitForFunction(
      () => document.querySelector('#meta-title')?.value === 'Livro SPA E2E',
      null,
      { timeout: 20000 }
    );
    assert.equal(await spaPage.locator('#chapters-tbody tr').count(), 1);
    await spaPage.click('#btn-preview-chapter');
    await spaPage.waitForSelector('#preview-modal[open]', { timeout: 15000 });
    await spaPage.waitForFunction(
      () => /Prosa hidratada via JavaScript/i.test(document.querySelector('#preview-modal-content')?.textContent || ''),
      null,
      { timeout: 15000 }
    );
    await spaPage.click('#preview-modal .dialog-footer form[method="dialog"] button');
    await spaPage.waitForSelector('#preview-modal[open]', { state: 'detached' });
    await spaPage.close();

    // 8. Additional cross-browser functional matrix checks in Chromium
    await page.click('[data-tab="advanced"]');
    await page.fill('#settings-search', 'Profundidade');
    await page.waitForSelector('.settings-panel[data-settings-panel="ai"]:not(.hidden)', { timeout: 5000 });
    await page.fill('#settings-search', '');
    await page.click('#settings-nav [data-settings-cat="ai"]');
    await page.click('.wpb-segmented[data-segmented-for="opt-ai-depth-mode"] .seg-btn[data-value="deep"]');
    assert.equal(await page.inputValue('#opt-ai-depth-mode'), 'deep');
    assert.equal(await page.inputValue('#ai-depth-mode-quick'), 'deep');
    await page.click('.wpb-segmented[data-segmented-for="opt-ai-depth-mode"] .seg-btn[data-value="eco"]');
    assert.equal(await page.inputValue('#opt-ai-depth-mode'), 'eco');
    assert.equal(await page.inputValue('#ai-depth-mode-quick'), 'eco');

    await page.click('#settings-nav [data-settings-cat="general"]');
    await page.selectOption('#adv-reader-preset', 'compact');
    await page.click('#settings-nav [data-settings-cat="network"]');
    await page.uncheck('#opt-safe-mode');
    assert.equal(await page.inputValue('#reader-preset'), 'compact', 'Toggling Safe Mode must preserve active preset');
    await page.check('#opt-safe-mode');

    await page.click('#settings-nav [data-settings-cat="general"]');
    await page.selectOption('#opt-ui-lang', 'en');
    assert.equal(
      await page.textContent('#opt-parser option[value="auto"]'),
      'Automatic',
      'Switching to English should translate #opt-parser auto option'
    );
    assert.equal(await page.inputValue('#reader-preset'), 'compact', 'Changing language must preserve active preset');
    await page.selectOption('#opt-theme', 'midnight');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'midnight');
    assert.equal(await page.inputValue('#reader-preset'), 'compact', 'Changing theme must preserve active preset');
    await page.selectOption('#opt-theme', 'system');
    await page.selectOption('#opt-ui-lang', 'pt');

    // Verify Clear Logs asks for confirmation before clearing
    await page.click('[data-tab="logs"]');
    await page.click('#btn-clear-logs');
    await page.waitForSelector('#confirm-clear-logs-modal[open]', { timeout: 5000 });
    await page.click('#btn-confirm-clear-logs');
    await page.waitForSelector('#confirm-clear-logs-modal[open]', { state: 'detached' });
    assert.match(await page.textContent('#log-output'), /limpo/i);

    // Verify HTML/MD/TXT exporters on current chapters
    await page.click('[data-tab="main"]');
    for (const fmt of ['html', 'md', 'txt']) {
      await page.selectOption('#output-format', fmt);
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 20000 }),
        page.click('#btn-pack-epub')
      ]);
      const p = path.join(userDataDir, `export-${fmt}.${fmt}`);
      await dl.saveAs(p);
      assert.ok(fs.statSync(p).size > 40, `Expected non-empty ${fmt} export`);
    }
    await page.selectOption('#output-format', 'epub');
    await page.selectOption('#reader-preset', 'standard');

    // Verify Check New Chapters -> Batch Download Updates (preserving SVG icon & Referer DNR hotlink image)
    serverState.newChapterAdded = true;
    await page.click('[data-tab="library"]');
    await page.click('#btn-check-all-library');
    await page.waitForFunction(
      () => /1 novo/i.test(document.querySelector('#library-grid .lib-status-pill')?.textContent || ''),
      null,
      { timeout: 15000 }
    );
    const [batchDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 25000 }),
      page.click('#btn-download-library-updates')
    ]);
    await page.waitForFunction(
      () => {
        const b = document.querySelector('#btn-download-library-updates');
        return b && !b.disabled && /Atualizar/i.test(b.textContent || '');
      },
      null,
      { timeout: 25000 }
    );
    assert.equal(
      await page.locator('#btn-download-library-updates svg.wpb-icon').count(),
      1,
      'Batch update button must retain its SVG icon'
    );
    const batchOutPath = path.join(userDataDir, 'batch-update.epub');
    await batchDl.saveAs(batchOutPath);
    const batchAudit = await inspectEpubFile(batchOutPath, { expectedVersion: 3, minChapters: 1, requireImages: true });
    assert.equal(batchAudit.ok, true, `Chromium batch EPUB failed inspection:\n${batchAudit.issues.join('\n')}`);
    assert.ok(batchAudit.summary.chapterImageFiles.length >= 1, 'Chromium DNR Referer rule should bundle hotlink-pic.png');

    // Verify Retry Failed workflow & Pause/Cancel workflow
    await page.click('[data-tab="main"]');
    await page.fill('#starting-url', `${origin}/series/flaky-book/`);
    await page.click('#btn-load-series');
    await page.waitForFunction(() => document.querySelector('#meta-title')?.value === 'Livro Instável E2E', null, { timeout: 15000 });
    await page.click('[data-tab="advanced"]');
    await page.click('#settings-nav [data-settings-cat="network"]');
    await page.check('#opt-continue-on-error');
    await page.fill('#opt-retries', '0');
    await page.fill('#opt-delay', '0');
    await page.click('[data-tab="main"]');
    await page.click('#btn-pack-epub');
    await page.waitForSelector('#btn-retry-failed:not(.hidden)', { timeout: 25000 });
    const [retryDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 25000 }),
      page.click('#btn-retry-failed')
    ]);
    await page.waitForSelector('#btn-retry-failed.hidden', { state: 'attached', timeout: 15000 });
    const retryPath = path.join(userDataDir, 'retry.epub');
    await retryDl.saveAs(retryPath);
    const retryAudit = await inspectEpubFile(retryPath, { minChapters: 2 });
    assert.equal(retryAudit.ok, true, `Chromium retry EPUB failed:\n${retryAudit.issues.join('\n')}`);

    await page.fill('#starting-url', `${origin}/series/slow-book/`);
    await page.click('#btn-load-series');
    await page.waitForFunction(() => document.querySelector('#meta-title')?.value === 'Livro Lento E2E', null, { timeout: 15000 });
    await page.click('#btn-pack-epub');
    await page.waitForFunction(() => !document.querySelector('#btn-pause').disabled, null, { timeout: 10000 });
    await page.click('#btn-pause');
    assert.match(await page.textContent('#progress-label'), /Pausado|Paused/i);
    await page.click('#btn-cancel');
    await page.waitForSelector('#confirm-cancel-modal[open]', { timeout: 5000 });
    await page.click('#btn-confirm-cancel-run');
    await page.waitForFunction(() => document.querySelector('#btn-cancel').disabled, null, { timeout: 10000 });

    console.log('[OK] E2E extension flow passed end-to-end (load -> parse -> pack EPUB -> report -> merge tabs -> sourceTabId -> SPA -> DNR/retry/pause)');
  } finally {
    if (context) await context.close();
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

runE2E().catch((err) => {
  console.error('E2E test failed:', err);
  process.exit(1);
});
