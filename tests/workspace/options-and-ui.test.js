import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MANIFEST_JSON_URL,
  WORKSPACE_HTML_URL,
  mountRealWorkspaceBody,
  registerWorkspaceTestHooks
} from '../helpers/workspace-env.js';
import {
  DEFAULT_OPTIONS,
  getCacheKey,
  normalizeReaderPresetId,
  state
} from '../../src/workspace/state.js';
import {
  clampCoverZoom,
  clampCropRect,
  computeAspectCropRect,
  computeFitScale
} from '../../src/workspace/book/cover-editor.js';
import {
  applyThemeChoice,
  populateRegistries,
  readOptionsFromUi,
  sanitizeImportedOptions,
  stripSensitiveOptions,
  syncOptionsToUi,
  updateEndPagePreview
} from '../../src/workspace/settings/options-storage.js';
import { wireSettingsIoEvents } from '../../src/workspace/settings/settings-io.js';
import { applyI18nToDom } from '../../src/workspace/i18n.js';
import {
  applyDomainRuleForUrl,
  buildOptionsFromDomainRule,
  handleSaveDomainRule,
  loadDomainRules,
  sanitizeDomainRules,
  toggleDomainRuleEnabled
} from '../../src/workspace/settings/domain-rules-ui.js';
import { openDomainRulesModal, wireDomainRulesModalEvents } from '../../src/workspace/settings/domain-rules-modal.js';
import { initSettingsNav, openSettingsCategory } from '../../src/workspace/settings/settings-nav-ui.js';
import { collectCachedIllustrations, setCoverViewMode } from '../../src/workspace/book/cover-ui.js';
import { formatAiDigestForClipboard } from '../../src/core/parser-engine.js';
import {
  applyStaticIcons,
  createIcon,
  createIconButtonContent,
  setButtonLabel
} from '../../src/workspace/icons.js';

registerWorkspaceTestHooks(beforeEach, afterEach);

test('sanitizeImportedOptions rejects invalid payloads, strips polluted keys, validates enums, and clamps numbers', () => {
  assert.throws(() => sanitizeImportedOptions(null), /Invalid options payload/);
  assert.throws(() => sanitizeImportedOptions([]), /Invalid options payload/);
  assert.throws(() => sanitizeImportedOptions('nope'), /Invalid options payload/);

  const malicious = JSON.parse(
    '{"__proto__":{"polluted":true},"uiLang":"en","theme":"midnight","saveTargetMode":"custom-dir","folderLayout":"custom","compressedFormat":"png","fontFamily":"serif","textAlign":"left","delayMs":999999,"concurrency":0,"lineHeight":9,"grayscaleImages":true,"unknownKey":"drop"}'
  );
  const clean = sanitizeImportedOptions(malicious);

  assert.equal({}.polluted, undefined);
  assert.equal(Object.hasOwn(clean, 'unknownKey'), false);
  assert.equal(clean.uiLang, 'en');
  assert.equal(clean.theme, 'midnight');
  assert.equal(clean.saveTargetMode, 'custom-dir');
  assert.equal(clean.folderLayout, 'custom');
  assert.equal(clean.delayMs, 30000);
  assert.equal(clean.concurrency, 1);
  assert.equal(clean.lineHeight, 2.4);
  assert.equal(clean.grayscaleImages, false);

  assert.equal(sanitizeImportedOptions({ outputFormat: 'pdf' }).outputFormat, 'pdf');
  const exportOpts = sanitizeImportedOptions({
    pdfPageSize: 'a5',
    pdfMargins: 'compact',
    pdfChapterBreak: false,
    mdYamlFrontmatter: true
  });
  assert.equal(exportOpts.pdfPageSize, 'a5');
  assert.equal(exportOpts.pdfMargins, 'compact');
  assert.equal(exportOpts.pdfChapterBreak, false);
  assert.equal(exportOpts.mdYamlFrontmatter, true);

  const fallbackEnum = sanitizeImportedOptions({
    saveTargetMode: 'invalid-target',
    outputFormat: 'docx',
    pdfPageSize: 'tabloid',
    pdfMargins: 'huge',
    parserId: 'nonexistent-parser',
    readerPreset: 'nonexistent-preset'
  });
  assert.equal(fallbackEnum.saveTargetMode, DEFAULT_OPTIONS.saveTargetMode);
  assert.equal(fallbackEnum.outputFormat, DEFAULT_OPTIONS.outputFormat);
  assert.equal(fallbackEnum.pdfPageSize, DEFAULT_OPTIONS.pdfPageSize);
  assert.equal(fallbackEnum.pdfMargins, DEFAULT_OPTIONS.pdfMargins);
  assert.equal(fallbackEnum.parserId, DEFAULT_OPTIONS.parserId);
  assert.equal(fallbackEnum.readerPreset, DEFAULT_OPTIONS.readerPreset);
});

test('sanitizeDomainRules ignores prototype keys and invalid domains while normalizing valid entries', () => {
  const malicious = JSON.parse(
    '{"__proto__":{"domain":"evil.org"},"constructor":{"domain":"constructor"},"prototype":{"domain":"prototype"},"bad":null,"https://WWW.Example.org/series/1":{"listSelector":".list a","contentSelector":".prose","renderWithTab":true}}'
  );
  const rules = sanitizeDomainRules(malicious);

  assert.equal(Object.hasOwn(rules, '__proto__'), false);
  assert.equal(Object.hasOwn(rules, 'constructor'), false);
  assert.equal(Object.hasOwn(rules, 'prototype'), false);
  assert.equal(Object.hasOwn(rules, 'bad'), false);
  assert.equal(Object.hasOwn(rules, 'www.example.org'), false);
  assert.equal(Object.hasOwn(rules, 'example.org'), true);
  assert.equal(rules['example.org'].domain, 'example.org');
  assert.equal(rules['example.org'].listSelector, '.list a');
  assert.equal(rules['example.org'].renderWithTab, true);
});

test('getCacheKey separates entries by explicit parserId and applyThemeChoice preserves system option', () => {
  const doc = new DOMParser().parseFromString(
    `<html data-theme="dark">
      <head><meta name="color-scheme" content="dark"></head>
      <body>
        <select id="opt-theme">
          <option value="system">Sistema</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </body>
    </html>`,
    'text/html'
  );
  globalThis.document = doc;
  const store = new Map([['wpb-color-scheme', 'dark']]);
  globalThis.localStorage = {
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k)
  };

  applyThemeChoice('system');
  assert.equal(doc.documentElement.dataset.theme, undefined);
  assert.equal(doc.getElementById('opt-theme').value, 'system');
  assert.equal(store.has('wpb-color-scheme'), false);

  const keyA = getCacheKey('https://example.org/ch1', 'royalroad');
  const keyB = getCacheKey('https://example.org/ch1', 'generic-html');
  assert.notEqual(keyA, keyB);
  assert.ok(keyA.includes('|royalroad|'));
  assert.equal(state.options.theme, DEFAULT_OPTIONS.theme);
});

test('icons helpers build minimalist SVG icons via createElementNS and preserve icons on label updates', () => {
  const icon = createIcon('crosshair', { size: 16 });
  assert.equal(icon.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(icon.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(icon.getAttribute('stroke'), 'currentColor');
  assert.equal(icon.getAttribute('stroke-width'), '2');
  assert.equal(icon.getAttribute('fill'), 'none');
  assert.equal(icon.getAttribute('aria-hidden'), 'true');
  assert.ok(icon.querySelector('circle'));

  const doc = new DOMParser().parseFromString(
    `<button id="b1" data-wpb-icon="download"><span class="wpb-btn-label">Pack</span></button>
     <button id="b2" data-wpb-icon="x" data-wpb-icon-only="true" aria-label="Close">&times;</button>`,
    'text/html'
  );
  globalThis.document = doc;
  applyStaticIcons(doc);

  const b1 = doc.getElementById('b1');
  assert.ok(b1.querySelector('svg.wpb-icon'));
  setButtonLabel(b1, 'Exporting...');
  assert.ok(b1.querySelector('svg.wpb-icon'));
  assert.equal(b1.querySelector('.wpb-btn-label').textContent, 'Exporting...');

  const b2 = doc.getElementById('b2');
  assert.equal(b2.classList.contains('btn-icon-only'), true);
  assert.ok(b2.querySelector('svg.wpb-icon'));
  assert.equal(b2.textContent, '');

  const dyn = doc.createElement('button');
  createIconButtonContent(dyn, 'trash', 'Remove');
  assert.ok(dyn.querySelector('svg.wpb-icon'));
  assert.equal(dyn.querySelector('.wpb-btn-label').textContent, 'Remove');
});

test('populateRegistries tags parser auto option and output formats with data-i18n so language switches translate them', () => {
  const doc = new DOMParser().parseFromString(
    '<select id="opt-parser"></select><select id="output-format"></select>',
    'text/html'
  );
  globalThis.document = doc;
  state.options.uiLang = 'pt';
  populateRegistries();
  const autoOpt = doc.querySelector('#opt-parser option[value="auto"]');
  assert.equal(autoOpt.getAttribute('data-i18n'), 'parserAutoOption');
  assert.equal(autoOpt.textContent, 'Automático');

  const fmtOptsPt = Object.fromEntries(
    Array.from(doc.querySelectorAll('#output-format option')).map((o) => [o.value, o])
  );
  assert.equal(fmtOptsPt.epub.getAttribute('data-i18n'), 'formatEpub');
  assert.equal(fmtOptsPt.cbz.getAttribute('data-i18n'), 'formatCbz');
  assert.equal(fmtOptsPt.pdf.getAttribute('data-i18n'), 'formatPdf');
  assert.equal(fmtOptsPt.html.getAttribute('data-i18n'), 'formatHtml');
  assert.equal(fmtOptsPt.md.getAttribute('data-i18n'), 'formatMd');
  assert.equal(fmtOptsPt.txt.getAttribute('data-i18n'), 'formatTxt');
  assert.equal(fmtOptsPt.epub.textContent, 'EPUB');
  assert.equal(fmtOptsPt.cbz.textContent, 'CBZ');
  assert.equal(fmtOptsPt.pdf.textContent, 'PDF');
  assert.equal(fmtOptsPt.html.textContent, 'HTML Único');
  assert.equal(fmtOptsPt.md.textContent, 'Markdown');
  assert.equal(fmtOptsPt.txt.textContent, 'Texto Puro');

  applyI18nToDom('en');
  assert.equal(autoOpt.textContent, 'Automatic');
  assert.equal(fmtOptsPt.epub.textContent, 'EPUB');
  assert.equal(fmtOptsPt.cbz.textContent, 'CBZ');
  assert.equal(fmtOptsPt.pdf.textContent, 'PDF');
  assert.equal(fmtOptsPt.html.textContent, 'Single-File HTML');
  assert.equal(fmtOptsPt.md.textContent, 'Markdown');
  assert.equal(fmtOptsPt.txt.textContent, 'Plain Text');
});

test('workspace.html tab buttons declare minimalist SVG icons supported by icons.js', () => {
  const doc = globalThis.document;
  for (const iconName of ['book-open', 'library', 'sliders', 'terminal', 'info']) {
    const svg = createIcon(iconName);
    assert.ok(svg.children.length >= 2, `icon "${iconName}" should have SVG child shapes`);
  }
  const html = fs.readFileSync(WORKSPACE_HTML_URL, 'utf8');
  const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html');
  const tabs = Array.from(parsed.querySelectorAll('.tab-btn'));
  assert.equal(tabs.length, 5);
  for (const tab of tabs) {
    assert.ok(tab.getAttribute('data-wpb-icon'), `tab ${tab.id} missing data-wpb-icon`);
  }
});

test('manifest.json declares gecko_android strict_min_version 142.0 for Firefox for Android', () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_JSON_URL, 'utf8'));
  assert.equal(manifest.browser_specific_settings?.gecko?.strict_min_version, '128.0');
  assert.equal(manifest.browser_specific_settings?.gecko_android?.strict_min_version, '142.0');
});

test('normalizeReaderPresetId migrates legacy preset IDs and preserves format-independent options & cover geometry helpers', () => {
  assert.equal(normalizeReaderPresetId('modern'), 'standard');
  assert.equal(normalizeReaderPresetId('kobo'), 'compact');
  assert.equal(normalizeReaderPresetId('kindle-modern'), 'compact');
  assert.equal(normalizeReaderPresetId('kindle'), 'compat');
  assert.equal(normalizeReaderPresetId('legacy'), 'compat');
  assert.equal(normalizeReaderPresetId('unknown-x'), null);

  const migrated = sanitizeImportedOptions({
    readerPreset: 'kindle-modern',
    outputFormat: 'md',
    addInfoPage: false,
    includeTocPage: false,
    bookStartPage: 'toc'
  });
  assert.equal(migrated.readerPreset, 'compact');
  assert.equal(migrated.outputFormat, 'md');
  assert.equal(migrated.infoPageMode, 'none');
  assert.equal(migrated.tocPageMode, 'none');
  assert.equal(migrated.addInfoPage, false);
  assert.equal(migrated.includeTocPage, false);
  assert.equal(migrated.bookStartPage, 'toc');

  assert.equal(clampCoverZoom(0.1), 0.3);
  assert.equal(clampCoverZoom(5.0), 3.0);
  const rect = computeAspectCropRect(440, 440, 2 / 3, 24);
  assert.equal(Math.round(rect.h), 392);
  assert.ok(Math.abs(rect.w / rect.h - 2 / 3) < 0.01);
  const clamped = clampCropRect({ x: -10, y: 10, w: 500, h: 200 }, 440, 440);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.w, 440);
  assert.ok(computeFitScale(800, 1200, 200, 300, 'contain') <= computeFitScale(800, 1200, 200, 200, 'cover'));
});

test('End page pre-fills visible defaults, preserves edits, updates live preview, and respects language switch', () => {
  mountRealWorkspaceBody();
  state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt', endPageTitle: '', endPageMessage: '' };
  state.metadata = {
    ...state.metadata,
    startingUrl: 'https://novel.example.org/book/',
    title: 'Livro Teste',
    author: 'Autora Teste',
    language: 'pt'
  };
  state.chapters = [
    { id: 'c1', url: 'https://novel.example.org/book/c1', displayTitle: 'Cap 1', included: true },
    { id: 'c2', url: 'https://novel.example.org/book/c2', displayTitle: 'Cap 2', included: true }
  ];

  syncOptionsToUi();
  const titleInput = globalThis.document.getElementById('opt-end-title');
  const msgInput = globalThis.document.getElementById('opt-end-message');
  const previewEl = globalThis.document.getElementById('end-page-preview');
  assert.equal(titleInput.value, 'Fim do Livro');
  assert.equal(msgInput.value, 'Obrigado por ler!');
  assert.match(previewEl.textContent, /Fim do Livro/);
  assert.match(previewEl.textContent, /Obrigado por ler!/);
  assert.match(previewEl.textContent, /Livro Teste/);
  assert.match(previewEl.textContent, /Autora Teste • 2 capítulos/);
  assert.equal(
    previewEl.querySelector('.end-page-preview-meta p:nth-child(3)')?.textContent,
    'Fonte: https://novel.example.org/book/'
  );
  assert.match(previewEl.textContent, /Gerado com WebPullBook/);

  readOptionsFromUi();
  assert.equal(state.options.endPageTitle, '');
  assert.equal(state.options.endPageMessage, '');

  titleInput.value = 'Epílogo Especial';
  msgInput.value = 'Linha A\nLinha B';
  readOptionsFromUi();
  assert.equal(state.options.endPageTitle, 'Epílogo Especial');
  assert.equal(state.options.endPageMessage, 'Linha A\nLinha B');
  assert.match(previewEl.textContent, /Epílogo Especial/);
  assert.match(previewEl.textContent, /Linha A/);
  assert.match(previewEl.textContent, /Linha B/);

  globalThis.document.getElementById('opt-add-end-page').checked = false;
  updateEndPagePreview();
  assert.match(previewEl.textContent, /desativada/i);

  globalThis.document.getElementById('opt-add-end-page').checked = true;
  state.options.uiLang = 'en';
  state.metadata.language = 'en';
  state.options.endPageTitle = '';
  state.options.endPageMessage = '';
  syncOptionsToUi();
  assert.equal(titleInput.value, 'End of Book');
  assert.equal(msgInput.value, 'Thank you for reading!');
  assert.match(previewEl.textContent, /End of Book/);
  assert.match(previewEl.textContent, /Thank you for reading!/);
});

test('stripSensitiveOptions removes aiApiKey and sanitizeImportedOptions validates aiProvider enum', () => {
  const stripped = stripSensitiveOptions({
    uiLang: 'pt',
    aiEnabled: true,
    aiProvider: 'gemini',
    aiApiKey: 'AIza-secret-should-not-export'
  });
  assert.equal(stripped.aiApiKey, '');
  assert.equal(stripped.uiLang, 'pt');
  assert.equal(stripped.aiProvider, 'gemini');

  const sanitized = sanitizeImportedOptions({
    aiProvider: 'ollama',
    aiModel: 'qwen2.5:7b',
    aiEnabled: true,
    aiApiKey: 'ignored-key'
  });
  assert.equal(sanitized.aiProvider, 'ollama');
  assert.equal(sanitized.aiModel, 'qwen2.5:7b');
  assert.equal(sanitized.aiEnabled, true);
  assert.equal(sanitized.aiApiKey, '');

  const invalidProvider = sanitizeImportedOptions({
    aiProvider: 'unknown-cloud-vendor'
  });
  assert.equal(invalidProvider.aiProvider, DEFAULT_OPTIONS.aiProvider);
});

test('Timeout options clamp cleanly and AI key saves in write-only mode without reveal', async () => {
  const clampedLow = sanitizeImportedOptions({ requestTimeoutSec: 1, spaTimeoutSec: 0 });
  assert.equal(clampedLow.requestTimeoutSec, 5);
  assert.equal(clampedLow.spaTimeoutSec, 5);

  const clampedHigh = sanitizeImportedOptions({ requestTimeoutSec: 999, spaTimeoutSec: 300 });
  assert.equal(clampedHigh.requestTimeoutSec, 120);
  assert.equal(clampedHigh.spaTimeoutSec, 60);

  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  const stored = {};
  globalThis.chrome = {
    storage: {
      local: {
        get: async (k) => ({ [k]: stored[k] }),
        set: async (obj) => Object.assign(stored, obj)
      }
    }
  };
  wireSettingsIoEvents({ applyLanguageChoice: () => {} });

  const keyInput = globalThis.document.getElementById('opt-ai-api-key');
  const saveKeyBtn = globalThis.document.getElementById('btn-save-ai-key');
  const clearKeyBtn = globalThis.document.getElementById('btn-clear-ai-key');
  const statusEl = globalThis.document.getElementById('ai-key-status');

  assert.equal(globalThis.document.getElementById('btn-toggle-ai-key-visibility'), null);
  assert.equal(keyInput.closest('.input-with-picker'), null, 'AI key input should be full-width outside inline button group');
  assert.equal(keyInput.type, 'password');
  assert.equal(clearKeyBtn.classList.contains('hidden'), true);

  keyInput.value = 'AIza-Secret-Write-Only-123';
  saveKeyBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(state.options.aiApiKey, 'AIza-Secret-Write-Only-123');
  assert.equal(keyInput.value, '');
  assert.equal(keyInput.placeholder, '••••••••••••••••••••••••••••••••');
  assert.equal(clearKeyBtn.classList.contains('hidden'), false);
  assert.equal(statusEl.classList.contains('hidden'), false);
  assert.match(statusEl.textContent, /não pode ser visualizada/i);

  const cbzSanitized = sanitizeImportedOptions({
    outputFormat: 'cbz',
    comicLayoutMode: 'manga-rtl',
    filterSmallComicImages: false,
    cbzIncludeComicInfo: true,
    scrollLazyImages: true
  });
  assert.equal(cbzSanitized.outputFormat, 'cbz');
  assert.equal(cbzSanitized.comicLayoutMode, 'manga-rtl');
  assert.equal(cbzSanitized.filterSmallComicImages, false);
  assert.equal(cbzSanitized.cbzIncludeComicInfo, true);
  assert.equal(cbzSanitized.scrollLazyImages, true);

  syncOptionsToUi();
  assert.equal(keyInput.value, '');
  assert.equal(state.options.aiApiKey, 'AIza-Secret-Write-Only-123');

  clearKeyBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.options.aiApiKey, '');
  assert.equal(clearKeyBtn.classList.contains('hidden'), true);
  assert.equal(statusEl.classList.contains('hidden'), true);
});

test('Domain Rules v2 support pause/resume, strategic active bar, native-parser conflict guard, and full CRUD modal', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  const EventCtor = globalThis.document.defaultView.Event;
  const rulesDialog = globalThis.document.getElementById('domain-rules-modal');
  rulesDialog.showModal = () => rulesDialog.setAttribute('open', '');
  rulesDialog.close = (val) => {
    rulesDialog.returnValue = val || '';
    rulesDialog.removeAttribute('open');
  };

  let confirmArgs = null;
  const confirmModal = globalThis.document.getElementById('confirm-reset-modal');
  confirmModal.showModal = () => confirmModal.setAttribute('open', '');
  confirmModal.close = () => confirmModal.removeAttribute('open');

  const stored = {
    wpbDomainRules: {
      'legacy.example': {
        domain: 'legacy.example',
        listSelector: '.legacy-list a',
        contentSelector: '.legacy-body'
      }
    }
  };
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: stored[key] }),
        set: async (obj) => Object.assign(stored, obj)
      }
    }
  };

  wireSettingsIoEvents({ applyLanguageChoice: () => {} });
  wireDomainRulesModalEvents({ onReloadCurrentSeries: () => {} });
  await loadDomainRules();

  // v1 -> v2 migration defaults
  assert.equal(state.domainRules['legacy.example'].enabled, true);
  assert.equal(state.domainRules['legacy.example'].source, 'manual');
  assert.equal(state.domainRules['legacy.example'].chapterOrder, 'auto');

  globalThis.document.getElementById('starting-url').value = 'https://legacy.example/book/1';
  state.metadata.startingUrl = 'https://legacy.example/book/1';
  assert.equal(applyDomainRuleForUrl('https://legacy.example/book/1'), true);

  const activeBar = globalThis.document.getElementById('active-domain-rule-bar');
  assert.equal(activeBar.classList.contains('hidden'), false);
  assert.match(activeBar.textContent, /legacy\.example/);
  assert.match(activeBar.textContent, /Regra ativa/);

  // Pausing rule disables auto-apply without deleting saved rule
  await toggleDomainRuleEnabled('legacy.example');
  assert.equal(state.domainRules['legacy.example'].enabled, false);
  assert.equal(globalThis.document.getElementById('opt-list-selector').value, '');
  assert.equal(applyDomainRuleForUrl('https://legacy.example/book/1'), false);
  assert.match(activeBar.textContent, /Regra pausada/);

  // Native-parser conflict triggers confirmation modal before saving custom rule
  state.activeParser = { id: 'wp-lightnovel', name: 'WordPress Novel Theme' };
  globalThis.document.getElementById('opt-list-selector').value = 'div.custom ul a';
  const immediateSave = await handleSaveDomainRule({ source: 'ai' });
  assert.equal(immediateSave, false);
  confirmArgs = globalThis.document.getElementById('confirm-reset-desc').textContent;
  assert.match(confirmArgs, /WordPress Novel Theme/);
  globalThis.document.getElementById('btn-confirm-reset-all').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.domainRules['legacy.example'].listSelector, 'div.custom ul a');
  assert.equal(state.domainRules['legacy.example'].source, 'ai');

  // CRUD Modal create & search (regression: pre-filled starting URL must NOT disable #rule-edit-domain in "New rule")
  globalThis.document.getElementById('starting-url').value = 'https://prefilled.example/novel';
  openDomainRulesModal();
  globalThis.document.getElementById('btn-new-domain-rule').click();
  assert.equal(rulesDialog.hasAttribute('open'), true);
  assert.equal(globalThis.document.getElementById('rule-edit-domain').value, 'prefilled.example');
  assert.equal(globalThis.document.getElementById('rule-edit-domain').disabled, false);
  globalThis.document.getElementById('rule-edit-domain').value = 'new-v2.example';
  globalThis.document.getElementById('rule-edit-list').value = '.v2-list li';
  globalThis.document.getElementById('rule-edit-url-exclude').value = '/pdf/';
  globalThis.document.getElementById('rule-edit-title-exclude').value = '.epl-date';
  globalThis.document.getElementById('btn-save-domain-rule-modal').click();
  await new Promise((r) => setTimeout(r, 20));
  globalThis.document.getElementById('starting-url').value = '';

  assert.equal(state.domainRules['new-v2.example'].titleExcludeSelector, '.epl-date');
  assert.equal(state.domainRules['new-v2.example'].urlExcludeRegex, '/pdf/');

  const searchInput = globalThis.document.getElementById('domain-rules-search');
  searchInput.value = 'new-v2';
  searchInput.dispatchEvent(new EventCtor('input', { bubbles: true }));
  assert.equal(globalThis.document.querySelectorAll('#domain-rules-manager-list .domain-rule-row-card').length, 1);

  assert.deepEqual(buildOptionsFromDomainRule({ enabled: false, listSelector: '.x a' }), { renderWithTab: false });
  const mappedOpts = buildOptionsFromDomainRule(state.domainRules['new-v2.example']);
  assert.equal(mappedOpts.customListSelector, '.v2-list li');
  assert.equal(mappedOpts.customUrlExcludeRegex, '/pdf/');
  assert.equal(mappedOpts.customTitleExcludeSelector, '.epl-date');

  const packModeClean = sanitizeImportedOptions({
    defaultPackMode: 'single',
    rememberLastPackMode: false,
    lastPackMode: 'by-volume'
  });
  assert.equal(packModeClean.defaultPackMode, 'single');
  assert.equal(packModeClean.rememberLastPackMode, false);
  assert.equal(packModeClean.lastPackMode, 'by-volume');

  const packModeInvalid = sanitizeImportedOptions({
    defaultPackMode: 'bogus',
    lastPackMode: 'bogus'
  });
  assert.equal(packModeInvalid.defaultPackMode, 'auto');
  assert.equal(packModeInvalid.lastPackMode, '');
});

test('readOptionsFromUi and domain rule helpers preserve titleStripRegex, domSteps, and sameOriginApi', async () => {
  mountRealWorkspaceBody();
  const {
    buildOptionsFromDomainRule,
    sanitizeDomainRules
  } = await import('../../src/workspace/settings/domain-rules-ui.js');

  state.options.customTitleStripRegex = '\\s*Read\\s+\\d+w\\s+ago$';
  state.options.customDomSteps = [{ action: 'scroll_bottom', repeat: 2, waitMs: 300 }];
  state.options.customSameOriginApi = {
    endpoint: '/api/chapters?page={page}',
    itemsPath: 'data.items',
    titleField: 'title',
    urlTemplate: '/ch-{id}',
    startPage: 1,
    maxPages: 3
  };
  readOptionsFromUi();
  assert.equal(state.options.customTitleStripRegex, '\\s*Read\\s+\\d+w\\s+ago$');
  assert.equal(state.options.customDomSteps?.length, 1);
  assert.equal(state.options.customSameOriginApi?.endpoint, '/api/chapters?page={page}');

  const sanitized = sanitizeDomainRules({
    'v3.example': {
      domain: 'v3.example',
      listSelector: '.toc a',
      titleStripRegex: '\\s*Read\\s+\\d+w\\s+ago$',
      domSteps: [{ action: 'click', selector: 'button.load', waitMs: 250 }],
      sameOriginApi: {
        endpoint: '/api/list?page={page}',
        itemsPath: 'items',
        urlField: 'url'
      }
    }
  });
  const mapped = buildOptionsFromDomainRule(sanitized['v3.example']);
  assert.equal(mapped.customTitleStripRegex, '\\s*Read\\s+\\d+w\\s+ago$');
  assert.equal(mapped.customDomSteps?.length, 1);
  assert.equal(mapped.customSameOriginApi?.endpoint, '/api/list?page={page}');

  const withSummaries = sanitizeDomainRules({
    'sum.example': {
      domain: 'sum.example',
      listSelector: '.toc a',
      resolvedSummary: 'Extracted 50 clean chapters.',
      unresolvedNotes: 'Author missing on index.'
    }
  });
  assert.equal(withSummaries['sum.example'].resolvedSummary, 'Extracted 50 clean chapters.');
  assert.equal(withSummaries['sum.example'].unresolvedNotes, 'Author missing on index.');
});

test('Noctalia Settings navigation, search, Modified badge, inline Reset, and aiDepthMode sync cleanly', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt', aiDepthMode: 'deep', delayMs: 800 };
  initSettingsNav();
  syncOptionsToUi();

  assert.equal(globalThis.document.getElementById('opt-ai-depth-mode').value, 'deep');
  assert.equal(globalThis.document.getElementById('ai-depth-mode-quick').value, 'deep');

  openSettingsCategory('network');
  const netPanel = globalThis.document.querySelector('.settings-panel[data-settings-panel="network"]');
  assert.equal(netPanel.classList.contains('hidden'), false);
  const delayRow = netPanel.querySelector('.setting-row[data-opt-key="delayMs"]');
  assert.equal(delayRow.classList.contains('is-modified'), true);
  assert.ok(delayRow.querySelector('.setting-mod-badge'));

  const search = globalThis.document.getElementById('settings-search');
  search.value = 'Profundidade';
  search.dispatchEvent(new globalThis.document.defaultView.Event('input', { bubbles: true }));
  const aiPanel = globalThis.document.querySelector('.settings-panel[data-settings-panel="ai"]');
  assert.equal(aiPanel.classList.contains('hidden'), false);

  search.value = 'zzzz-sem-match';
  search.dispatchEvent(new globalThis.document.defaultView.Event('input', { bubbles: true }));
  assert.equal(globalThis.document.getElementById('settings-empty-state').classList.contains('hidden'), false);

  const digestJson = formatAiDigestForClipboard({ url: 'https://example.com', links: 4 });
  assert.match(digestJson, /example\.com/);
});

test('Capa / Ilustrações toggle hides arrows in Capa mode and harvests cached chapter images in Ilustrações mode', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  state.chapters = [
    {
      index: 1,
      url: 'https://book.example/ch-1',
      displayTitle: 'Cap. 1',
      included: true
    }
  ];
  const key = getCacheKey('https://book.example/ch-1');
  state.chapterCache = new Map([
    [
      key,
      {
        html:
          '<p>Texto</p>' +
          '<img src="https://book.example/icon.png" width="24" height="24">' +
          '<img src="data:image/svg+xml;base64,PHN2Zy8+" width="800" height="1200">' +
          '<img src="https://book.example/art-1.jpg" width="800" height="1200">' +
          '<img src="data:image/png;base64,iVBORw0KGgo=" width="600" height="900">'
      }
    ]
  ]);

  setCoverViewMode('cover');
  assert.equal(globalThis.document.getElementById('btn-illus-prev').classList.contains('hidden'), true);
  assert.equal(globalThis.document.getElementById('illustrations-bar').classList.contains('hidden'), true);

  const found = collectCachedIllustrations();
  assert.equal(found.length, 2);
  assert.equal(found[0].src, 'https://book.example/art-1.jpg');
  assert.equal(found[0].chapterUrl, 'https://book.example/ch-1');
  assert.equal(found[1].src, 'data:image/png;base64,iVBORw0KGgo=');

  setCoverViewMode('illustrations');
  assert.equal(globalThis.document.getElementById('btn-illus-prev').classList.contains('hidden'), false);
  assert.equal(globalThis.document.getElementById('illustrations-bar').classList.contains('hidden'), false);
  assert.equal(globalThis.document.getElementById('illustrations-counter').textContent, '1 / 2');
});
