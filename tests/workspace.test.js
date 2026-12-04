import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDomGlobals } from './helpers/dom-env.js';
import {
  DEFAULT_OPTIONS,
  getCacheKey,
  normalizeReaderPresetId,
  resolveExtractionMode,
  state
} from '../src/workspace/state.js';
import {
  clampCoverZoom,
  computeAspectCropRect,
  clampCropRect,
  computeCoverExportOffset,
  computeCoverImageCenter,
  computeFitScale,
  resizeCropFromCorner
} from '../src/workspace/book/cover-editor.js';
import {
  applyExtractionMode,
  applyThemeChoice,
  populateAiModelSuggestions,
  populateRegistries,
  readOptionsFromUi,
  sanitizeCoverPreviewUrl,
  sanitizeImportedOptions,
  stripSensitiveOptions,
  stripSiteScopedOptions,
  syncMetadataToUi,
  syncOptionsToUi,
  updateAiProviderFieldsUi,
  updateEndPagePreview
} from '../src/workspace/settings/options-storage.js';
import {
  assignChapterVolume,
  deleteChapterAtIndex,
  handleRemoveUncheckedChapters,
  handleUndoRemoveChapters,
  renderAllChapterViews
} from '../src/workspace/book/chapters-ui.js';
import {
  buildGitHubParserIssueUrl,
  handleSmartAnalyzeWithAi,
  openReportIssueModal,
  renderSmartAssistant,
  resolveReportAutoPrefill,
  wireSmartAssistantEvents
} from '../src/workspace/assistant/smart-assistant-ui.js';
import { wireVolumeAndUrlModalEvents } from '../src/workspace/book/volume-modals.js';
import { genericHtmlParser } from '../src/parsers/generic-html.js';
import { novelBinParser } from '../src/parsers/novelbin.js';
import { clearBatchQueue, loadTabsIntoBatchQueue, saveActiveBookToQueue, selectBatchQueueItem } from '../src/workspace/export/batch-queue-ui.js';
import { wireSettingsIoEvents } from '../src/workspace/settings/settings-io.js';
import { computeExportProgressPct, evaluateShortChapter } from '../src/workspace/export/export-runner.js';
import { findSmartContentRoot } from '../src/core/smart/smart-extractor.js';
import { resetCurrentSeriesWorkspace } from '../src/workspace/book/series-loader.js';
import { injectWebPullBookPicker, registerPickerMessageListener } from '../src/workspace/tabs/tab-picker.js';
import { SNAPSHOTS, mockFetchRoutes, readFixture } from './helpers/parser-snapshot.js';
import { applyI18nToDom } from '../src/workspace/i18n.js';
import { sanitizeDomainRules } from '../src/workspace/settings/domain-rules-ui.js';
import {
  downloadBlobToChrome,
  handlePickSaveFolder,
  saveBookOutput,
  writeBlobToDirectoryHandle
} from '../src/workspace/export/download-storage.js';
import { hideToast, initConfirmModal, renderExportReport, showBanner, showToast } from '../src/workspace/ui/logger.js';
import {
  isDirectAnchorDownloadOnly,
  updatePathPreview,
  updateSaveLocationUi
} from '../src/workspace/export/directory-handle.js';
import {
  applyStaticIcons,
  createIcon,
  createIconButtonContent,
  setButtonLabel
} from '../src/workspace/icons.js';

let restoreDom;
let prevLocalStorage;
let prevChrome;
let prevWindow;

beforeEach(() => {
  restoreDom = installDomGlobals();
  prevLocalStorage = globalThis.localStorage;
  prevChrome = globalThis.chrome;
  prevWindow = globalThis.window;
});

afterEach(() => {
  globalThis.localStorage = prevLocalStorage;
  globalThis.chrome = prevChrome;
  if (prevWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = prevWindow;
  }
  restoreDom();
});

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

test('sanitizeCoverPreviewUrl allows safe HTTP/HTTPS and raster data URIs while blocking XSS vectors', () => {
  assert.equal(sanitizeCoverPreviewUrl('https://cdn.example.org/cover.jpg'), 'https://cdn.example.org/cover.jpg');
  assert.match(sanitizeCoverPreviewUrl('data:image/png;base64,iVBORw0KGgo='), /^data:image\/png;base64,/);
  assert.equal(sanitizeCoverPreviewUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeCoverPreviewUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeCoverPreviewUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
});

test('getCacheKey separates entries by explicit parserId and applyThemeChoice preserves system option', () => {
  const doc = new DOMParser().parseFromString(
    `<html data-theme="dark">
      <head><meta name="color-scheme" content="dark"></head>
      <body>
        <select id="opt-theme">
          <option value="system">Sistema (Automático)</option>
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

test('writeBlobToDirectoryHandle rejects traversal paths and aborts writable stream on write failure', async () => {
  let getDirCalls = 0;
  const mockRoot = {
    getDirectoryHandle: async () => {
      getDirCalls++;
      return mockRoot;
    },
    getFileHandle: async () => {
      throw new Error('Should not open file handle on traversal');
    }
  };

  await assert.rejects(
    () => writeBlobToDirectoryHandle(mockRoot, '../outside.epub', new Blob(['x'])),
    /Invalid relative output path/
  );
  await assert.rejects(
    () => writeBlobToDirectoryHandle(mockRoot, 'sub/./../escape.epub', new Blob(['x'])),
    /Invalid relative output path/
  );
  await assert.rejects(
    () => writeBlobToDirectoryHandle(mockRoot, 'sub/bad\x00name.epub', new Blob(['x'])),
    /Invalid relative output path/
  );
  assert.equal(getDirCalls, 0);

  let aborted = false;
  const failingRoot = {
    getDirectoryHandle: async () => failingRoot,
    getFileHandle: async (_name, opts) => {
      if (opts && opts.create === false) {
        const notFound = new Error('Not found');
        notFound.name = 'NotFoundError';
        throw notFound;
      }
      return {
        createWritable: async () => ({
          write: async () => {
            throw new Error('Disk full');
          },
          close: async () => {},
          abort: async () => {
            aborted = true;
          }
        })
      };
    }
  };
  await assert.rejects(
    () => writeBlobToDirectoryHandle(failingRoot, 'Book/ch.epub', new Blob(['x'])),
    /Disk full/
  );
  assert.equal(aborted, true);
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
  assert.equal(autoOpt.textContent, 'Automático (Pontuação DOM)');

  const fmtOptsPt = Object.fromEntries(
    Array.from(doc.querySelectorAll('#output-format option')).map((o) => [o.value, o])
  );
  assert.equal(fmtOptsPt.epub.getAttribute('data-i18n'), 'formatEpub');
  assert.equal(fmtOptsPt.pdf.getAttribute('data-i18n'), 'formatPdf');
  assert.equal(fmtOptsPt.html.getAttribute('data-i18n'), 'formatHtml');
  assert.equal(fmtOptsPt.md.getAttribute('data-i18n'), 'formatMd');
  assert.equal(fmtOptsPt.txt.getAttribute('data-i18n'), 'formatTxt');
  assert.equal(fmtOptsPt.epub.textContent, 'EPUB');
  assert.equal(fmtOptsPt.pdf.textContent, 'PDF');
  assert.equal(fmtOptsPt.html.textContent, 'HTML Único');
  assert.equal(fmtOptsPt.md.textContent, 'Markdown');
  assert.equal(fmtOptsPt.txt.textContent, 'Texto Puro');

  applyI18nToDom('en');
  assert.equal(autoOpt.textContent, 'Automatic (DOM Scoring)');
  assert.equal(fmtOptsPt.epub.textContent, 'EPUB');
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
  const html = fs.readFileSync(new URL('../src/workspace/workspace.html', import.meta.url), 'utf8');
  const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html');
  const tabs = Array.from(parsed.querySelectorAll('.tab-btn'));
  assert.equal(tabs.length, 5);
  for (const tab of tabs) {
    assert.ok(tab.getAttribute('data-wpb-icon'), `tab ${tab.id} missing data-wpb-icon`);
  }
});

test('manifest.json declares gecko_android strict_min_version 142.0 for Firefox for Android', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.browser_specific_settings?.gecko?.strict_min_version, '128.0');
  assert.equal(manifest.browser_specific_settings?.gecko_android?.strict_min_version, '142.0');
});

test('downloadBlobToChrome falls back to anchor download on mobile/Android when chrome.downloads is missing or unsupported', async () => {
  const doc = globalThis.document;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const AnchorProto = doc.defaultView.HTMLAnchorElement.prototype;
  const origAnchorClick = AnchorProto.click;
  const clicked = [];
  URL.createObjectURL = () => 'blob:mock-epub';
  URL.revokeObjectURL = () => {};
  AnchorProto.click = function mockClick() {
    clicked.push({
      href: this.getAttribute('href'),
      download: this.getAttribute('download'),
      rel: this.getAttribute('rel')
    });
  };

  try {
    // 1. Missing chrome.downloads (Firefox for Android)
    globalThis.chrome = {};
    await downloadBlobToChrome(new Blob(['epub']), 'WebPullBook/My Novel/vol1.epub');
    assert.equal(clicked.length, 1);
    assert.deepEqual(clicked[0], { href: 'blob:mock-epub', download: 'vol1.epub', rel: 'noopener' });

    // 2. chrome.downloads.download throws unsupported error -> falls back to <a download>
    globalThis.chrome = {
      downloads: {
        download: async () => {
          throw new Error('downloads.download is not supported on Android');
        }
      }
    };
    await downloadBlobToChrome(new Blob(['epub']), 'WebPullBook/My Novel/vol2.epub');
    assert.equal(clicked.length, 2);
    assert.equal(clicked[1].download, 'vol2.epub');

    // 3. User cancellation still rethrows without triggering anchor fallback
    globalThis.chrome = {
      downloads: {
        download: async () => {
          throw new Error('Download canceled by user');
        }
      }
    };
    await assert.rejects(() => downloadBlobToChrome(new Blob(['epub']), 'vol3.epub'), /canceled/i);
    assert.equal(clicked.length, 2);
  } finally {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    AnchorProto.click = origAnchorClick;
  }
});

test('saveBookOutput print delivery mounts hidden iframe, sets title, triggers print, and cleans up', async () => {
  const doc = globalThis.document;
  doc.title = 'WebPullBook';
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const origCreateElement = doc.createElement.bind(doc);
  let printedTitle = '';
  let printCalled = false;
  let removedAfter = false;

  URL.createObjectURL = () => 'blob:mock-print';
  URL.revokeObjectURL = () => {};
  doc.createElement = (tag, opts) => {
    const el = origCreateElement(tag, opts);
    if (String(tag).toLowerCase() === 'iframe') {
      const mockDoc = doc.implementation.createHTMLDocument('print');
      Object.defineProperty(el, 'contentDocument', { configurable: true, get: () => mockDoc });
      Object.defineProperty(el, 'contentWindow', {
        configurable: true,
        get: () => ({
          focus: () => {},
          print: () => {
            printCalled = true;
            printedTitle = doc.title;
          },
          addEventListener: (ev, fn) => {
            if (ev === 'afterprint') queueMicrotask(fn);
          },
          removeEventListener: () => {}
        })
      });
      const origRemove = el.remove.bind(el);
      el.remove = () => {
        removedAfter = true;
        origRemove();
      };
      queueMicrotask(() => el.dispatchEvent(new doc.defaultView.Event('load')));
    }
    return el;
  };

  try {
    const out = await saveBookOutput(new Blob(['<html></html>'], { type: 'text/html' }), 'WebPullBook/My Book.pdf', null, {
      deliveryMode: 'print'
    });
    assert.equal(out, 'PDF (My Book.pdf)');
    assert.equal(printCalled, true);
    assert.equal(printedTitle, 'My Book');
    assert.equal(removedAfter, true);
    assert.equal(doc.title, 'WebPullBook');
  } finally {
    doc.createElement = origCreateElement;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('directory-handle adapts save location and path preview on mobile anchor-only browsers', async () => {
  const doc = globalThis.document;
  doc.body.innerHTML = `<div id="save-folder-status"></div>
     <button id="btn-use-downloads-folder"></button>
     <button id="btn-pick-save-folder"></button>
     <small id="save-folder-note"></small>
     <span id="path-preview-text"></span>
     <select id="opt-folder-layout"><option value="root-title">Root</option></select>
     <select id="output-format"><option value="epub">EPUB</option></select>
     <input id="meta-title" value="My Story"/>
     <input id="meta-author" value="Author"/>
     <input id="meta-filename" value="My Story"/>
     <input id="meta-language" value="en"/>
     <input id="opt-root-folder" value="WebPullBook"/>
     <input id="opt-folder-template" value="%Root%/%Title%"/>
     <input id="opt-custom-filename" value="%Filename%"/>
     <input id="opt-remove-illegal" type="checkbox" checked/>`;
  globalThis.chrome = { runtime: { id: 'webpullbook-android' } };
  state.options.uiLang = 'en';
  state.options.saveTargetMode = 'downloads';

  assert.equal(isDirectAnchorDownloadOnly(), true);
  updateSaveLocationUi();
  updatePathPreview();

  assert.equal(doc.getElementById('save-folder-status').textContent, 'Device Downloads (saved directly without subfolders on mobile)');
  assert.equal(doc.getElementById('btn-pick-save-folder').classList.contains('hidden'), false);
  assert.equal(doc.getElementById('btn-pick-save-folder').classList.contains('is-unsupported'), true);
  assert.equal(doc.getElementById('path-preview-text').textContent, 'Downloads/My Story.epub');

  const AnchorProto = doc.defaultView.HTMLAnchorElement.prototype;
  const origAnchorClick = AnchorProto.click;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  AnchorProto.click = () => {};
  URL.createObjectURL = () => 'blob:mock-mobile';
  URL.revokeObjectURL = () => {};
  try {
    const out = await saveBookOutput(new Blob(['epub']), 'WebPullBook/My Story/My Story.epub');
    assert.equal(out, 'Downloads/My Story.epub');
  } finally {
    AnchorProto.click = origAnchorClick;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('showToast displays exact saved path, dismisses cleanly, and handlePickSaveFolder notifies when unsupported', async () => {
  const doc = globalThis.document;
  doc.body.innerHTML = `<div id="status-banner" class="banner hidden"></div>
    <div id="status-toast" class="status-toast hidden"></div>`;
  state.options.uiLang = 'pt';

  showToast('1 arquivo EPUB salvo em:', 'success', {
    title: 'Download concluído',
    location: 'Downloads/WebPullBook/Obra/Obra.epub',
    durationMs: 0
  });
  const toastEl = doc.getElementById('status-toast');
  assert.equal(toastEl.classList.contains('hidden'), false);
  assert.equal(toastEl.classList.contains('success'), true);
  assert.equal(toastEl.querySelector('strong').textContent, 'Download concluído');
  assert.equal(toastEl.querySelector('.toast-path').textContent, 'Downloads/WebPullBook/Obra/Obra.epub');

  toastEl.querySelector('.toast-close').click();
  assert.equal(toastEl.classList.contains('hidden'), true);

  const prevWindow = globalThis.window;
  globalThis.window = doc.defaultView;
  try {
    await handlePickSaveFolder();
    assert.equal(doc.getElementById('status-banner').classList.contains('hidden'), false);
    assert.equal(toastEl.classList.contains('hidden'), false);
    assert.match(toastEl.textContent, /Downloads/);
    hideToast();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('downloadBlobToChrome routes Firefox for Android directly to anchor download even when chrome.downloads exists', async () => {
  const doc = globalThis.document;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const AnchorProto = doc.defaultView.HTMLAnchorElement.prototype;
  const origAnchorClick = AnchorProto.click;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  let downloadsApiCalled = false;
  let clickedDownloadName = '';
  globalThis.chrome = {
    runtime: { id: 'webpullbook-fenix' },
    downloads: {
      download: () => {
        downloadsApiCalled = true;
        return new Promise(() => {});
      }
    }
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'Mozilla/5.0 (Android 17; Mobile; rv:161.0) Gecko/161.0 Firefox/161.0' }
  });
  AnchorProto.click = function () {
    clickedDownloadName = this.download;
  };
  URL.createObjectURL = () => 'blob:mock-fenix';
  URL.revokeObjectURL = () => {};

  try {
    assert.equal(isDirectAnchorDownloadOnly(), true);
    const out = await saveBookOutput(new Blob(['epub']), 'WebPullBook/Crônica E2E/Crônica E2E.epub');
    assert.equal(downloadsApiCalled, false);
    assert.equal(clickedDownloadName, 'Crônica E2E.epub');
    assert.equal(out, 'Downloads/Crônica E2E.epub');
  } finally {
    AnchorProto.click = origAnchorClick;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
  }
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

test('downloadBlobToChrome logs warning and flags lastDownloadBrowserPrompted when falling back during silent download', async () => {
  const doc = globalThis.document;
  doc.body.innerHTML = '<div id="log-output"></div><span id="log-badge"></span><span id="log-warn-badge"></span><span id="log-error-badge"></span>';
  const AnchorProto = doc.defaultView.HTMLAnchorElement.prototype;
  const origAnchorClick = AnchorProto.click;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  AnchorProto.click = () => {};
  URL.createObjectURL = () => 'blob:mock-dl-warn';
  URL.revokeObjectURL = () => {};

  state.logs = [];
  state.options.noSaveAs = true;
  state.lastDownloadBrowserPrompted = false;
  globalThis.chrome = {
    runtime: { id: 'webpullbook-desktop' },
    downloads: {
      download: async () => {
        throw new Error('Blocked by browser download policy');
      }
    }
  };

  let origFetch;

  origFetch = globalThis.fetch;
  try {
    await downloadBlobToChrome(new Blob(['epub']), 'WebPullBook/Book/Book.epub');
    assert.equal(state.lastDownloadBrowserPrompted, true);
    assert.ok(state.logs.some((l) => l.level === 'warn' && l.msg.includes('Blocked by browser download policy')));
  } finally {
    globalThis.fetch = origFetch;
    AnchorProto.click = origAnchorClick;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

function mountRealWorkspaceBody() {
  const html = fs.readFileSync(new URL('../src/workspace/workspace.html', import.meta.url), 'utf8');
  const match = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  globalThis.document.body.innerHTML = match ? match[1] : html;
}

test('Cover editor crop handle resizing keeps canvas image center fixed and computes accurate export offsets', () => {
  const cw = 440;
  const ch = 440;
  const offsetX = 14;
  const offsetY = -18;
  const rotDims = { w: 800, h: 1200 };
  const startCrop = computeAspectCropRect(cw, ch, 2 / 3, 24);
  const centerBefore = computeCoverImageCenter(cw, ch, offsetX, offsetY);

  // Dragging each corner handle in both free and aspect-locked (2:3) modes only changes crop, never image center
  for (const aspectKey of ['free', '2:3']) {
    for (const handle of ['nw', 'ne', 'sw', 'se']) {
      const targetPt = {
        x: handle.includes('w') ? startCrop.x + 30 : startCrop.x + startCrop.w - 30,
        y: handle.includes('n') ? startCrop.y + 40 : startCrop.y + startCrop.h - 40
      };
      const nextCrop = resizeCropFromCorner(handle, targetPt, startCrop, cw, ch, aspectKey, rotDims);
      const centerAfter = computeCoverImageCenter(cw, ch, offsetX, offsetY);
      assert.deepEqual(centerAfter, centerBefore);
      assert.ok(nextCrop.w >= 64 && nextCrop.h >= 64);
      if (aspectKey === '2:3') {
        assert.ok(Math.abs(nextCrop.w / nextCrop.h - 2 / 3) < 0.02);
      }

      const outScaleFactor = 2;
      const exportCenter = computeCoverExportOffset(centerAfter, nextCrop, outScaleFactor);
      assert.equal(exportCenter.x, (centerAfter.x - nextCrop.x) * outScaleFactor);
      assert.equal(exportCenter.y, (centerAfter.y - nextCrop.y) * outScaleFactor);
    }
  }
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

  // Leaving defaults unchanged keeps empty stored override so book/UI localization stays automatic
  readOptionsFromUi();
  assert.equal(state.options.endPageTitle, '');
  assert.equal(state.options.endPageMessage, '');

  // Customizing title & message persists non-default values and updates preview immediately
  titleInput.value = 'Epílogo Especial';
  msgInput.value = 'Linha A\nLinha B';
  readOptionsFromUi();
  assert.equal(state.options.endPageTitle, 'Epílogo Especial');
  assert.equal(state.options.endPageMessage, 'Linha A\nLinha B');
  assert.match(previewEl.textContent, /Epílogo Especial/);
  assert.match(previewEl.textContent, /Linha A/);
  assert.match(previewEl.textContent, /Linha B/);

  // Disabling End Page shows disabled notice in preview
  globalThis.document.getElementById('opt-add-end-page').checked = false;
  updateEndPagePreview();
  assert.match(previewEl.textContent, /desativada/i);

  // Switching UI language to EN with empty overrides shows English defaults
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

test('loadTabsIntoBatchQueue (Lote) loads independent parser books, preserves edits on card switch, and cleans up', async () => {
  mountRealWorkspaceBody();
  state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt', parserId: 'auto' };
  state.domainRules = {};
  clearBatchQueue();

  const origFetch = globalThis.fetch;
  mockFetchRoutes({
    [SNAPSHOTS['wp-lightnovel'].startingUrl]: readFixture('wp-lightnovel-index.html'),
    [SNAPSHOTS['madara-theme'].startingUrl]: readFixture('madara-index.html'),
    [SNAPSHOTS.royalroad.startingUrl]: readFixture('royalroad-index.html')
  });

  try {
    await loadTabsIntoBatchQueue([
      { tabId: 101, url: SNAPSHOTS['wp-lightnovel'].startingUrl, title: 'Tab WP' },
      { tabId: 102, url: SNAPSHOTS['madara-theme'].startingUrl, title: 'Tab Madara' },
      { tabId: 103, url: SNAPSHOTS.royalroad.startingUrl, title: 'Tab RR' }
    ]);

    assert.equal(state.batchQueue.length, 3);
    assert.equal(state.activeBatchQueueIndex, 0);
    assert.equal(state.activeParser.id, 'wp-lightnovel');
    assert.equal(state.metadata.title, SNAPSHOTS['wp-lightnovel'].title);
    assert.equal(globalThis.document.querySelectorAll('#batch-queue-list .batch-queue-card').length, 3);

    // Edit active book title, switch to card 1 (Madara), verify Madara parser/book loaded, then switch back
    globalThis.document.getElementById('meta-title').value = 'Torre Editada no Lote';
    selectBatchQueueItem(1);
    assert.equal(state.activeBatchQueueIndex, 1);
    assert.equal(state.activeParser.id, 'madara-theme');
    assert.equal(state.metadata.title, SNAPSHOTS['madara-theme'].title);

    selectBatchQueueItem(2);
    assert.equal(state.activeParser.id, 'royalroad');
    assert.equal(state.metadata.title, SNAPSHOTS.royalroad.title);

    saveActiveBookToQueue();
    selectBatchQueueItem(0);
    assert.equal(state.metadata.title, 'Torre Editada no Lote');
    assert.equal(state.activeParser.id, 'wp-lightnovel');

    clearBatchQueue();
    assert.equal(state.batchQueue.length, 0);
    assert.equal(globalThis.document.getElementById('batch-queue-bar').classList.contains('hidden'), true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Extraction Mode presets sync cleanly, flip to custom on toggle, and strip site-scoped URLs', () => {
  mountRealWorkspaceBody();
  state.options = { ...DEFAULT_OPTIONS };
  syncOptionsToUi();

  applyExtractionMode('manual');
  assert.equal(state.options.extractionMode, 'manual');
  assert.equal(state.options.smartAskAmbiguous, false);
  assert.equal(state.options.crawlNextLinks, false);
  assert.equal(globalThis.document.getElementById('adv-extraction-mode').value, 'manual');
  assert.equal(globalThis.document.getElementById('opt-extraction-mode').value, 'manual');
  assert.equal(globalThis.document.getElementById('opt-crawl-next').disabled, true);

  // Minimalist extraction mode dropdown labels have no parentheses
  applyI18nToDom('pt');
  assert.deepEqual(
    Array.from(globalThis.document.querySelectorAll('#adv-extraction-mode option'), (o) => o.textContent),
    ['Automático', 'Assistido', 'Manual', 'Personalizado']
  );
  applyI18nToDom('en');
  assert.deepEqual(
    Array.from(globalThis.document.querySelectorAll('#adv-extraction-mode option'), (o) => o.textContent),
    ['Automatic', 'Assisted', 'Manual', 'Custom']
  );

  applyExtractionMode('assisted');
  assert.equal(state.options.extractionMode, 'assisted');
  assert.equal(state.options.smartAskAmbiguous, true);
  assert.equal(globalThis.document.getElementById('opt-crawl-next').disabled, false);

  globalThis.document.getElementById('opt-smart-include-sidebar').checked = false;
  readOptionsFromUi({ markExtractionCustom: true });
  assert.equal(resolveExtractionMode(state.options), 'custom');
  assert.equal(state.options.extractionMode, 'custom');

  const stripped = stripSiteScopedOptions({
    ...state.options,
    smartFirstChapterUrl: 'https://book.example/c1',
    smartSecondChapterUrl: 'https://book.example/c2',
    customNextSelector: 'a.next-ep'
  });
  assert.equal(stripped.smartFirstChapterUrl, '');
  assert.equal(stripped.smartSecondChapterUrl, '');
  assert.equal(stripped.customNextSelector, '');
});

test('Chapters table uses Volume <select>, supports per-row delete, confirmed Remover desmarcados, and Undo restore', async () => {
  mountRealWorkspaceBody();
  initConfirmModal();
  state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt' };
  state.chapters = [
    { id: 'c1', index: 1, url: 'https://book.example/c1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true },
    { id: 'c2', index: 2, url: 'https://book.example/c2', displayTitle: 'Cap 2', volume: 'Volume 02', included: false },
    { id: 'c3', index: 3, url: 'https://book.example/c3', displayTitle: 'Cap 3', volume: 'Volume 01', included: true }
  ];
  renderAllChapterViews();

  const firstVolSelect = globalThis.document.querySelector('#chapters-tbody select.vol-inline-select');
  assert.ok(firstVolSelect, 'Volume control must render as <select>');
  assert.deepEqual(
    Array.from(firstVolSelect.options, (o) => o.value),
    ['Volume 01', 'Volume 02', '__new__']
  );

  assignChapterVolume(0, 'Volume 02');
  assert.equal(state.chapters[0].volume, 'Volume 02');

  // Delete single row + restore via Undo
  deleteChapterAtIndex(1);
  assert.equal(state.chapters.length, 2);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), false);
  handleUndoRemoveChapters();
  assert.equal(state.chapters.length, 3);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), true);

  // Confirmed Remove Unchecked -> opens confirmation dialog -> confirm removes & keeps Undo ready
  handleRemoveUncheckedChapters();
  const confirmModal = globalThis.document.getElementById('confirm-reset-modal');
  assert.equal(confirmModal.hasAttribute('open') || confirmModal.open, true);
  await globalThis.document.getElementById('btn-confirm-reset-all').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.chapters.length, 2);
  assert.equal(state.chapters.every((c) => c.included), true);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), false);

  handleUndoRemoveChapters();
  assert.equal(state.chapters.length, 3);
});

test('buildGitHubParserIssueUrl populates 04_parser_support.yml parameters respecting privacy toggle', () => {
  mountRealWorkspaceBody();
  state.metadata.startingUrl = 'https://custom-site.example/series/alpha';
  globalThis.document.getElementById('starting-url').value = 'https://custom-site.example/series/alpha';
  state.chapters = [{ url: 'https://custom-site.example/series/alpha/c1' }];

  const withUrl = new URL(buildGitHubParserIssueUrl({ includeUrl: true }));
  assert.equal(withUrl.searchParams.get('template'), '04_parser_support.yml');
  assert.equal(withUrl.searchParams.get('site_name'), 'custom-site.example');
  assert.equal(withUrl.searchParams.get('index_url'), 'https://custom-site.example/series/alpha');
  assert.equal(withUrl.searchParams.get('chapter_url'), 'https://custom-site.example/series/alpha/c1');

  const withoutUrl = new URL(buildGitHubParserIssueUrl({ includeUrl: false }));
  assert.equal(withoutUrl.searchParams.get('template'), '04_parser_support.yml');
  assert.equal(withoutUrl.searchParams.get('site_name'), null);
  assert.equal(withoutUrl.searchParams.get('index_url'), null);
});

test('Mandatory 1st-chapter URL section shows below More Metadata for Universal Smart Extractor and clears notice on input', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  wireSmartAssistantEvents();

  const seedSection = globalThis.document.getElementById('smart-seed-section');
  const notice = globalThis.document.getElementById('smart-seed-required-notice');
  const firstInput = globalThis.document.getElementById('smart-first-url');

  // Visible with required notice when generic-html is active and input is empty
  state.activeParser = genericHtmlParser;
  state.metadata = { ...state.metadata, isMergedTabs: false };
  state.options.smartFirstChapterUrl = '';
  renderSmartAssistant();
  assert.equal(seedSection.classList.contains('hidden'), false);
  assert.equal(notice.classList.contains('hidden'), false);
  assert.equal(notice.textContent.trim(), 'Por favor, coloque também a URL do primeiro capítulo.');

  // Notice disappears immediately once a URL is entered
  const EventCtor = globalThis.document.defaultView.Event;
  firstInput.value = 'https://scans.example/series/obra/capitulo-1';
  firstInput.dispatchEvent(new EventCtor('input'));
  assert.equal(notice.classList.contains('hidden'), true);

  // Notice reappears if cleared
  firstInput.value = '';
  firstInput.dispatchEvent(new EventCtor('input'));
  assert.equal(notice.classList.contains('hidden'), false);

  // Hidden for dedicated parsers and Merge Tabs
  state.activeParser = novelBinParser;
  renderSmartAssistant();
  assert.equal(seedSection.classList.contains('hidden'), true);

  state.activeParser = genericHtmlParser;
  state.metadata.isMergedTabs = true;
  renderSmartAssistant();
  assert.equal(seedSection.classList.contains('hidden'), true);
});

test('Edit URLs quick-add, manual line edits, and 1-step Undo work cleanly together', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  initConfirmModal();

  const editDialog = globalThis.document.getElementById('edit-urls-modal');
  const EventCtor = globalThis.document.defaultView.Event;
  editDialog.showModal = () => editDialog.setAttribute('open', '');
  editDialog.close = (val) => {
    editDialog.returnValue = val || '';
    editDialog.removeAttribute('open');
    editDialog.dispatchEvent(new EventCtor('close'));
  };

  wireVolumeAndUrlModalEvents();

  state.metadata.startingUrl = 'https://book.example/series/alpha';
  state.chapters = [
    { id: 'c1', index: 1, url: 'https://book.example/c1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true, status: 'pending', errorMsg: '' },
    { id: 'c2', index: 2, url: 'https://book.example/c2', displayTitle: 'Cap 2', volume: 'Volume 01', included: true, status: 'pending', errorMsg: '' }
  ];
  renderAllChapterViews();

  globalThis.document.getElementById('btn-edit-urls').click();
  assert.equal(editDialog.hasAttribute('open'), true);

  // Quick-add a 3rd chapter inside Edit URLs
  globalThis.document.getElementById('edit-urls-add-url').value = 'https://book.example/c3';
  globalThis.document.getElementById('edit-urls-add-title').value = 'Cap 3 (Extra)';
  globalThis.document.getElementById('btn-edit-urls-add-row').click();
  assert.match(globalThis.document.getElementById('edit-urls-textarea').value, /https:\/\/book\.example\/c3 \| Cap 3 \(Extra\) \| Volume 01/);

  // Apply -> now 3 chapters
  editDialog.close('save');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.chapters.length, 3);
  assert.equal(state.chapters[2].displayTitle, 'Cap 3 (Extra)');

  // Delete 2 lines in textarea -> 1 chapter + Undo bar active -> Undo restores 3
  globalThis.document.getElementById('btn-edit-urls').click();
  globalThis.document.getElementById('edit-urls-textarea').value = 'https://book.example/c1 | Cap 1 | Volume 01';
  editDialog.close('save');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.chapters.length, 1);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), false);

  handleUndoRemoveChapters();
  assert.equal(state.chapters.length, 3);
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

test('buildGitHubParserIssueUrl appends AI issueSummary when present in state.aiResult', () => {
  mountRealWorkspaceBody();
  state.metadata.startingUrl = 'https://unsupported.example/series/1';
  state.activeParser = { id: 'generic-html', name: 'Universal Smart Extractor' };
  state.aiResult = {
    ok: false,
    recommendReport: true,
    plan: {
      needsDedicatedParser: true,
      issueSummary: 'Requires authenticated GraphQL cursor pagination'
    }
  };
  const issueUrl = buildGitHubParserIssueUrl({ includeUrl: true });
  const parsed = new URL(issueUrl);
  assert.match(parsed.searchParams.get('notes') || '', /AI analysis: Requires authenticated GraphQL cursor pagination/);
  state.aiResult = null;
});

function setupPickerTestEnv(bodyHtml) {
  const doc = globalThis.document;
  globalThis.window = doc.defaultView;
  doc.body.innerHTML = bodyHtml;
  const sentMessages = [];
  globalThis.chrome = {
    runtime: {
      sendMessage: async (payload) => {
        sentMessages.push(payload);
      }
    }
  };
  const uiStrings = {
    liveFound: '{count} capítulo(s) destacado(s)',
    confirm: 'Concluir ({count})',
    done: 'Concluir',
    refine: 'Refinar (2º cap.)',
    scopeUp: '+ Escopo',
    scopeDown: '− Escopo',
    secondHint: 'Agora clique no 2º capítulo.',
    noHrefHint: '{count} item(ns) sem link direto.',
    backToApp: 'Colar 1º cap. no WebPullBook',
    pause: 'Pausar seleção',
    resume: 'Retomar seleção',
    pausedHint: 'Seleção pausada — feche anúncios e clique em Retomar seleção.',
    notChapterHint: 'Esse elemento não é um link de capítulo.',
    singleSelected: 'Selecionado: {selector}'
  };
  return { doc, sentMessages, uiStrings };
}

test('Visual picker Pause lets popup close clicks pass through and isolated non-link hides Paste button', () => {
  const { doc, sentMessages, uiStrings } = setupPickerTestEnv(`
    <div class="popup-modal"><button id="ad-close" type="button">X</button></div>
    <ul class="chapters">
      <li><a href="https://example.com/book/ch-1">Cap 1</a></li>
      <li><a href="https://example.com/book/ch-2">Cap 2</a></li>
    </ul>
  `);
  let popupCloseClicked = false;
  let popupDefaultPrevented = true;
  const closeBtn = doc.getElementById('ad-close');
  closeBtn.addEventListener('click', (e) => {
    popupCloseClicked = true;
    popupDefaultPrevented = e.defaultPrevented;
    doc.querySelector('.popup-modal').remove();
  });

  injectWebPullBookPicker('req_1', 'Clique na lista de capítulos', 'Cancelar', 'list', uiStrings);
  const hud = doc.getElementById('wpb-picker-hud');
  const hudBtns = Array.from(hud.querySelectorAll('button'));
  const findBtn = (label) => hudBtns.find((b) => b.textContent.includes(label));

  // Clicking isolated [X] while active shows non-chapter guidance and keeps backBtn hidden
  const MouseEv = doc.defaultView.MouseEvent;
  closeBtn.dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  assert.equal(popupCloseClicked, false);
  assert.equal(findBtn('Colar 1º cap. no WebPullBook').style.display, 'none');
  assert.match(hud.textContent, /não é um link de capítulo/);

  // Pausar seleção lets clicks reach popup [X] normally
  findBtn('Pausar seleção').click();
  assert.equal(Boolean(findBtn('Retomar seleção')), true);
  closeBtn.dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  assert.equal(popupCloseClicked, true);
  assert.equal(popupDefaultPrevented, false);
  assert.equal(doc.querySelector('.popup-modal'), null);

  // Resume, click a valid chapter link -> highlights & shows Concluir (2) -> click Concluir
  findBtn('Retomar seleção').click();
  doc.querySelector('.chapters a').dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  const doneBtn = findBtn('Concluir (2)');
  assert.equal(Boolean(doneBtn), true);
  assert.equal(doneBtn.style.display, '');
  doneBtn.click();

  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].type, 'wpb-selector-picked');
  assert.equal(sentMessages[0].matchedCount, 2);
  assert.equal(sentMessages[0].autoReload, true);
});

test('Visual picker Cancel stays on site tab and content/exclude modes confirm via Done', () => {
  const { doc, sentMessages, uiStrings } = setupPickerTestEnv(`
    <article class="chapter-prose">
      <div class="ad-banner">Banner</div>
      <p>Corpo do texto do capítulo.</p>
    </article>
  `);
  const MouseEv = doc.defaultView.MouseEvent;

  // Content mode requires Done before sending picked selector
  injectWebPullBookPicker('req_content', 'Clique no texto', 'Cancelar', 'content', uiStrings);
  const hudContent = doc.getElementById('wpb-picker-hud');
  doc.querySelector('.chapter-prose').dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  assert.equal(sentMessages.length, 0);
  const doneContentBtn = Array.from(hudContent.querySelectorAll('button')).find((b) => b.textContent === 'Concluir');
  assert.equal(doneContentBtn.style.display, '');
  doneContentBtn.click();
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].type, 'wpb-selector-picked');

  // Cancel sends wpb-selector-cancelled and registerPickerMessageListener must NOT switch back to workspace tab
  let messageListener = null;
  let switchedTabCount = 0;
  mountRealWorkspaceBody();
  globalThis.chrome = {
    runtime: {
      sendMessage: async (payload) => {
        sentMessages.push(payload);
      },
      onMessage: {
        addListener: (fn) => {
          messageListener = fn;
        }
      }
    },
    tabs: {
      getCurrent: (cb) => cb({ id: 99 }),
      update: async () => {
        switchedTabCount++;
      }
    }
  };
  registerPickerMessageListener();
  state.pickerRequest = { requestId: 'req_cancel', field: 'list', tabId: 42 };
  injectWebPullBookPicker('req_cancel', 'Clique na lista', 'Cancelar', 'list', uiStrings);
  const hudCancel = doc.getElementById('wpb-picker-hud');
  const cancelBtn = Array.from(hudCancel.querySelectorAll('button')).find((b) => b.textContent === 'Cancelar');
  cancelBtn.click();
  const cancelMsg = sentMessages.find((m) => m.requestId === 'req_cancel');
  assert.equal(cancelMsg?.type, 'wpb-selector-cancelled');
  messageListener(cancelMsg, { tab: { id: 42 } });
  assert.equal(switchedTabCount, 0);
  assert.equal(state.pickerRequest, null);
});

test('Timeout options clamp cleanly and AI key visibility toggle switches input type and aria-pressed', () => {
  const clampedLow = sanitizeImportedOptions({ requestTimeoutSec: 1, spaTimeoutSec: 0 });
  assert.equal(clampedLow.requestTimeoutSec, 5);
  assert.equal(clampedLow.spaTimeoutSec, 5);

  const clampedHigh = sanitizeImportedOptions({ requestTimeoutSec: 999, spaTimeoutSec: 300 });
  assert.equal(clampedHigh.requestTimeoutSec, 120);
  assert.equal(clampedHigh.spaTimeoutSec, 60);

  mountRealWorkspaceBody();
  wireSettingsIoEvents({ applyLanguageChoice: () => {} });
  const keyInput = globalThis.document.getElementById('opt-ai-api-key');
  const toggleBtn = globalThis.document.getElementById('btn-toggle-ai-key-visibility');
  assert.equal(keyInput.type, 'password');
  assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');

  toggleBtn.click();
  assert.equal(keyInput.type, 'text');
  assert.equal(toggleBtn.getAttribute('aria-pressed'), 'true');

  toggleBtn.click();
  assert.equal(keyInput.type, 'password');
  assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');
});

test('Chapters toolbar buttons all render minimalist SVG icons preserved on dynamic updates and visual picker P shortcut toggles pause', () => {
  mountRealWorkspaceBody();
  applyStaticIcons(globalThis.document);

  const toolbarButtons = Array.from(globalThis.document.querySelectorAll('.chapters-card .toolbar button'));
  assert.equal(toolbarButtons.length, 9);
  for (const btn of toolbarButtons) {
    assert.ok(btn.querySelector('svg.wpb-icon'), `Expected SVG icon inside toolbar button #${btn.id}`);
  }

  state.chapters = [
    { id: 'c1', index: 1, url: 'https://book.example/1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true, status: 'pending', errorMsg: '' },
    { id: 'c2', index: 2, url: 'https://book.example/2', displayTitle: 'Cap 2', volume: 'Volume 01', included: false, status: 'pending', errorMsg: '' }
  ];
  renderAllChapterViews();
  const removeBtn = globalThis.document.getElementById('btn-remove-unchecked');
  assert.ok(removeBtn.querySelector('svg.wpb-icon'), 'SVG icon must survive dynamic Remover desmarcados count label');
  assert.match(removeBtn.textContent, /1/);

  // Keyboard shortcut P toggles Pause/Resume in visual picker unless typing in an input
  const { doc, uiStrings } = setupPickerTestEnv(`
    <input id="site-search" type="text">
    <a href="https://example.com/book/ch-1">Cap 1</a>
  `);
  const KeyEv = doc.defaultView.KeyboardEvent;
  injectWebPullBookPicker('req_key', 'Clique', 'Cancelar', 'list', uiStrings);
  const hud = doc.getElementById('wpb-picker-hud');
  const findPause = () =>
    Array.from(hud.querySelectorAll('button')).find(
      (b) => b.textContent === 'Pausar seleção' || b.textContent === 'Retomar seleção'
    );

  assert.equal(findPause().textContent, 'Pausar seleção');
  // Typing P inside input should NOT toggle pause
  const searchEl = doc.getElementById('site-search');
  searchEl.focus();
  doc.dispatchEvent(new KeyEv('keydown', { key: 'p', bubbles: true, cancelable: true }));
  assert.equal(findPause().textContent, 'Pausar seleção');

  // Pressing P outside input toggles pause -> Retomar seleção, then back -> Pausar seleção
  searchEl.blur();
  doc.dispatchEvent(new KeyEv('keydown', { key: 'p', bubbles: true, cancelable: true }));
  assert.equal(findPause().textContent, 'Retomar seleção');
  doc.dispatchEvent(new KeyEv('keydown', { key: 'P', bubbles: true, cancelable: true }));
  assert.equal(findPause().textContent, 'Pausar seleção');
});

test('AI Assistant shows dismissible inline notice near Analyze button, disables key for Ollama, and populates model datalist', async () => {
  mountRealWorkspaceBody();
  wireSmartAssistantEvents();
  wireSettingsIoEvents({ applyLanguageChoice: () => {} });

  // Clicking Analyze with AI while disabled shows inline #smart-ai-notice near button (and dismiss X hides it)
  state.options.aiConsentAccepted = true;
  state.options.aiEnabled = false;
  syncOptionsToUi();
  await handleSmartAnalyzeWithAi();

  const notice = globalThis.document.getElementById('smart-ai-notice');
  const openBtn = globalThis.document.getElementById('btn-smart-open-ai-settings');
  const dismissBtn = globalThis.document.getElementById('btn-dismiss-smart-ai-notice');
  assert.equal(notice.classList.contains('hidden'), false);
  assert.equal(openBtn.classList.contains('hidden'), false);
  assert.match(notice.textContent, /Configurações/);

  // Clicking "Abrir Configurações de IA" jumps straight to Settings and opens #ai-settings-details
  openBtn.click();
  assert.equal(notice.classList.contains('hidden'), true);
  assert.equal(globalThis.document.getElementById('tab-btn-advanced').classList.contains('active'), true);
  assert.equal(globalThis.document.getElementById('tab-advanced').classList.contains('hidden'), false);
  assert.equal(globalThis.document.getElementById('ai-settings-details').hasAttribute('open'), true);

  // Clicking dismiss X also closes the inline notice
  await handleSmartAnalyzeWithAi();
  assert.equal(notice.classList.contains('hidden'), false);
  dismissBtn.click();
  assert.equal(notice.classList.contains('hidden'), true);

  // Ollama disables key input + eye button and updates provider explanation; Gemini re-enables them
  const provEl = globalThis.document.getElementById('opt-ai-provider');
  const keyInput = globalThis.document.getElementById('opt-ai-api-key');
  const keyBtn = globalThis.document.getElementById('btn-toggle-ai-key-visibility');
  const helpEl = globalThis.document.getElementById('ai-provider-help');

  provEl.value = 'ollama';
  updateAiProviderFieldsUi();
  assert.equal(keyInput.disabled, true);
  assert.equal(keyBtn.disabled, true);
  assert.match(helpEl.textContent, /OLLAMA_ORIGINS/);

  provEl.value = 'gemini';
  updateAiProviderFieldsUi();
  assert.equal(keyInput.disabled, false);
  assert.equal(keyBtn.disabled, false);
  assert.equal(keyInput.placeholder, 'AIza...');

  populateAiModelSuggestions(['gemini-3.6-flash', 'gemini-2.5-flash']);
  const opts = Array.from(globalThis.document.querySelectorAll('#opt-ai-model-list option')).map((o) => o.value);
  assert.deepEqual(opts, ['gemini-3.6-flash', 'gemini-2.5-flash']);
});

test('Assistant, AI, and Report buttons stay visible independently and GitHub issue prefill populates domain, title, URLs, and notes accurately', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  wireSmartAssistantEvents();

  const btnAssistant = globalThis.document.getElementById('btn-toggle-smart-assistant');
  const btnAi = globalThis.document.getElementById('btn-toggle-ai-assistant');
  const btnReport = globalThis.document.getElementById('btn-smart-report-issue');
  const cardAssistant = globalThis.document.getElementById('smart-assistant-card');
  const cardAi = globalThis.document.getElementById('ai-assistant-card');

  // All 3 header action buttons remain visible outside both assistant cards
  assert.equal(btnAssistant.classList.contains('hidden'), false);
  assert.equal(btnAi.classList.contains('hidden'), false);
  assert.equal(btnReport.classList.contains('hidden'), false);
  assert.equal(Boolean(cardAssistant.contains(btnReport)), false);
  assert.equal(Boolean(cardAi.contains(btnReport)), false);

  // Toggling Assistente and IA controls each card independently
  state.smartAssistantOpen = false;
  state.aiAssistantOpen = false;
  renderSmartAssistant();
  assert.equal(cardAssistant.classList.contains('hidden'), true);
  assert.equal(cardAi.classList.contains('hidden'), true);

  btnAssistant.click();
  assert.equal(cardAssistant.classList.contains('hidden'), false);
  assert.equal(cardAi.classList.contains('hidden'), true);
  assert.equal(btnAssistant.getAttribute('aria-pressed'), 'true');
  assert.equal(btnAi.getAttribute('aria-pressed'), 'false');

  btnAi.click();
  assert.equal(cardAssistant.classList.contains('hidden'), false);
  assert.equal(cardAi.classList.contains('hidden'), false);
  assert.equal(btnAi.getAttribute('aria-pressed'), 'true');

  globalThis.document.getElementById('btn-close-ai-assistant').click();
  assert.equal(cardAi.classList.contains('hidden'), true);
  assert.equal(cardAssistant.classList.contains('hidden'), false);

  // Auto-prefill resolves firstChap from autoSeedUrl / non-index chapter, sets [Parser]: <domain>, and fills modal inputs
  globalThis.document.getElementById('starting-url').value = 'https://novel-hub.example/series/starlight';
  state.metadata.startingUrl = 'https://novel-hub.example/series/starlight';
  state.activeParser = genericHtmlParser;
  state.smartDiagnostics = { reason: 'js_chapter_rows_need_seed', autoSeedUrl: 'https://novel-hub.example/series/starlight/cap-1' };
  state.chapters = [];
  state.aiResult = null;

  const prefill = resolveReportAutoPrefill();
  assert.equal(prefill.domain, 'novel-hub.example');
  assert.equal(prefill.firstChap, 'https://novel-hub.example/series/starlight/cap-1');

  const urlWithSeed = new URL(buildGitHubParserIssueUrl({ includeUrl: true }));
  assert.equal(urlWithSeed.searchParams.get('title'), '[Parser]: novel-hub.example');
  assert.equal(urlWithSeed.searchParams.get('site_name'), 'novel-hub.example');
  assert.equal(urlWithSeed.searchParams.get('generic_test'), 'Yes - failed completely');
  assert.equal(urlWithSeed.searchParams.get('chapter_url'), 'https://novel-hub.example/series/starlight/cap-1');

  // Dedicated parser failure marks generic_test as No and Fix broken existing parser
  state.activeParser = { id: 'madara-theme', name: 'Madara WordPress Theme' };
  state.smartDiagnostics = null;
  state.chapters = [{ url: 'https://novel-hub.example/series/starlight', status: 'error' }, { url: 'https://novel-hub.example/series/starlight/ch-2', status: 'error' }];
  const urlDedicated = new URL(buildGitHubParserIssueUrl({ includeUrl: true }));
  assert.equal(urlDedicated.searchParams.get('request_type'), 'Fix broken existing parser');
  assert.equal(urlDedicated.searchParams.get('generic_test'), 'No');
  assert.equal(urlDedicated.searchParams.get('chapter_url'), 'https://novel-hub.example/series/starlight/ch-2');
  assert.match(urlDedicated.searchParams.get('notes') || '', /Chapters detected: 2 \(2 failed\)/);

  // includeUrl: false strips title, site_name, index_url, and chapter_url
  const urlPrivate = new URL(buildGitHubParserIssueUrl({ includeUrl: false }));
  assert.equal(urlPrivate.searchParams.get('title'), null);
  assert.equal(urlPrivate.searchParams.get('site_name'), null);
  assert.equal(urlPrivate.searchParams.get('index_url'), null);
  assert.equal(urlPrivate.searchParams.get('chapter_url'), null);

  // openReportIssueModal populates editable modal inputs and summary
  openReportIssueModal();
  assert.equal(globalThis.document.getElementById('report-index-url').value, 'https://novel-hub.example/series/starlight');
  assert.equal(globalThis.document.getElementById('report-chapter-url').value, 'https://novel-hub.example/series/starlight/ch-2');
  assert.match(globalThis.document.getElementById('report-prefill-summary').textContent, /novel-hub\.example/);
});

test('Short-chapter settings default to disabled with 50 min words, wire cleanly without marking preset custom, and extract tiny thank-you chapters', async () => {
  assert.equal(DEFAULT_OPTIONS.skipShortChapters, false);
  assert.equal(DEFAULT_OPTIONS.minChapterWords, 50);

  const clampedLow = sanitizeImportedOptions({ skipShortChapters: true, minChapterWords: -10 });
  assert.equal(clampedLow.skipShortChapters, true);
  assert.equal(clampedLow.minChapterWords, 0);

  const clampedHigh = sanitizeImportedOptions({ minChapterWords: 99999 });
  assert.equal(clampedHigh.minChapterWords, 5000);

  const validCustom = sanitizeImportedOptions({ skipShortChapters: false, minChapterWords: 120 });
  assert.equal(validCustom.skipShortChapters, false);
  assert.equal(validCustom.minChapterWords, 120);

  assert.deepEqual(
    evaluateShortChapter({ wordCount: 8, imageCount: 0, skipShortChapters: false, minChapterWords: 50 }),
    { isShort: true, shouldSkip: false, minWords: 50 }
  );
  assert.deepEqual(
    evaluateShortChapter({ wordCount: 8, imageCount: 0, skipShortChapters: true, minChapterWords: 50 }),
    { isShort: true, shouldSkip: true, minWords: 50 }
  );
  assert.deepEqual(
    evaluateShortChapter({ wordCount: 0, imageCount: 1, skipShortChapters: true, minChapterWords: 50 }),
    { isShort: false, shouldSkip: false, minWords: 50 }
  );
  assert.deepEqual(
    evaluateShortChapter({ wordCount: 8, imageCount: 0, skipShortChapters: true, minChapterWords: 0 }),
    { isShort: false, shouldSkip: false, minWords: 0 }
  );
  assert.equal(
    evaluateShortChapter({ wordCount: 15, imageCount: 0, skipShortChapters: true, minChapterWords: 20 }).shouldSkip,
    true
  );
  assert.equal(
    evaluateShortChapter({ wordCount: 25, imageCount: 0, skipShortChapters: true, minChapterWords: 20 }).isShort,
    false
  );

  mountRealWorkspaceBody();
  state.options = { ...DEFAULT_OPTIONS, readerPreset: 'standard' };
  syncOptionsToUi();
  wireSettingsIoEvents({ applyLanguageChoice: () => {} });

  const skipToggle = globalThis.document.getElementById('opt-skip-short-chapters');
  const minInput = globalThis.document.getElementById('opt-min-chapter-words');
  assert.equal(skipToggle.checked, false);
  assert.equal(minInput.value, '50');

  const EventCtor = globalThis.document.defaultView.Event;
  skipToggle.checked = true;
  skipToggle.dispatchEvent(new EventCtor('change'));
  minInput.value = '25';
  minInput.dispatchEvent(new EventCtor('change'));
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(state.options.skipShortChapters, true);
  assert.equal(state.options.minChapterWords, 25);
  assert.equal(state.options.readerPreset, 'standard');

  const explicitDoc = new DOMParser().parseFromString(
    '<html><body><div class="chapter-content"><p>Obrigado por ler!</p></div></body></html>',
    'text/html'
  );
  const explicitRoot = findSmartContentRoot(explicitDoc);
  assert.ok(explicitRoot);
  assert.match(explicitRoot.textContent, /Obrigado por ler!/);

  const genericDoc = new DOMParser().parseFromString(
    '<html><body><header><nav><a href="/">Home</a></nav></header><div class="story-body"><p>Valeu pessoal!</p></div></body></html>',
    'text/html'
  );
  const genericRoot = findSmartContentRoot(genericDoc);
  assert.ok(genericRoot);
  assert.match(genericRoot.textContent, /Valeu pessoal!/);
});

test('Top notices dismiss immediately for success/clean and confirm for errors/warnings, Clear Series resets workspace, and phased progress stays below 100 until done', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  initConfirmModal();

  const dialog = globalThis.document.getElementById('confirm-reset-modal');
  const EventCtor = globalThis.document.defaultView.Event;
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = (val) => {
    dialog.returnValue = val || '';
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new EventCtor('close'));
  };

  // 1. Success banner closes immediately without opening confirmation dialog
  showBanner('Concluído!', 'success');
  const banner = globalThis.document.getElementById('status-banner');
  assert.equal(banner.classList.contains('hidden'), false);
  banner.querySelector('.banner-close').click();
  assert.equal(banner.classList.contains('hidden'), true);
  assert.equal(dialog.hasAttribute('open'), false);

  // 2. Error banner asks confirmation before closing
  showBanner('Falha ao baixar', 'error');
  assert.equal(banner.classList.contains('hidden'), false);
  banner.querySelector('.banner-close').click();
  assert.equal(dialog.hasAttribute('open'), true);
  assert.equal(banner.classList.contains('hidden'), false);
  await globalThis.document.getElementById('btn-confirm-reset-all').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(banner.classList.contains('hidden'), true);

  // 3. Clean export report closes directly; error export report asks confirmation
  renderExportReport({ okCount: 5, chapterErrors: [], imageWarnings: [] });
  const reportEl = globalThis.document.getElementById('export-report');
  assert.equal(reportEl.classList.contains('hidden'), false);
  reportEl.querySelector('.report-close').click();
  assert.equal(reportEl.classList.contains('hidden'), true);
  assert.equal(dialog.hasAttribute('open'), false);

  renderExportReport({
    okCount: 4,
    chapterErrors: [{ chapterIndex: 1, chapterTitle: 'Cap 1', message: 'HTTP 500' }],
    imageWarnings: []
  });
  assert.equal(reportEl.classList.contains('hidden'), false);
  reportEl.querySelector('.report-close').click();
  assert.equal(dialog.hasAttribute('open'), true);
  assert.equal(reportEl.classList.contains('hidden'), false);
  await globalThis.document.getElementById('btn-confirm-reset-all').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(reportEl.classList.contains('hidden'), true);

  // 4. Clear Series resets loaded series/UI without touching Library or Domain Rules
  state.library = [{ id: 'lib-1', title: 'Série Salva' }];
  state.domainRules = { 'example.org': { domain: 'example.org', listSelector: '.ch a' } };
  state.metadata = {
    ...state.metadata,
    startingUrl: 'https://example.org/book',
    title: 'Obra Carregada',
    author: 'Autor'
  };
  state.chapters = [
    { id: 'ch_1', index: 1, url: 'https://example.org/c1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true }
  ];
  syncOptionsToUi();
  syncMetadataToUi();
  globalThis.document.getElementById('progress-box').classList.remove('hidden');
  assert.equal(globalThis.document.getElementById('btn-reset-series').disabled, false);

  resetCurrentSeriesWorkspace();
  assert.equal(state.chapters.length, 0);
  assert.equal(state.metadata.startingUrl, '');
  assert.equal(state.metadata.title, '');
  assert.equal(globalThis.document.getElementById('starting-url').value, '');
  assert.equal(globalThis.document.getElementById('meta-title').value, '');
  assert.equal(globalThis.document.getElementById('progress-box').classList.contains('hidden'), true);
  assert.equal(globalThis.document.getElementById('btn-reset-series').disabled, true);
  assert.equal(state.library.length, 1);
  assert.equal(Object.hasOwn(state.domainRules, 'example.org'), true);

  // 5. Phased progress stays <= 99 until done
  assert.equal(computeExportProgressPct({ jobStartPct: 0, jobEndPct: 100, phase: 'chapters', done: 214, total: 214 }), 70);
  assert.equal(computeExportProgressPct({ jobStartPct: 0, jobEndPct: 100, phase: 'images', done: 180, total: 360 }), 83);
  assert.equal(computeExportProgressPct({ jobStartPct: 0, jobEndPct: 100, phase: 'packaging', done: 1, total: 1 }), 96);
  assert.equal(computeExportProgressPct({ jobStartPct: 0, jobEndPct: 100, phase: 'saving', done: 1, total: 1 }), 99);
  assert.equal(computeExportProgressPct({ jobStartPct: 0, jobEndPct: 100, phase: 'done', done: 1, total: 1 }), 100);
  const job1End = computeExportProgressPct({ jobStartPct: 0, jobEndPct: 50, phase: 'saving', done: 1, total: 1 });
  const job2Mid = computeExportProgressPct({ jobStartPct: 50, jobEndPct: 100, phase: 'chapters', done: 1, total: 2 });
  assert.ok(job1End <= 50);
  assert.ok(job2Mid > job1End && job2Mid < 99);
});

test('AI result card renders start/end preview, button explanation, and paginated View more modal across pages', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');

  const previewDialog = globalThis.document.getElementById('ai-preview-modal');
  const EventCtor = globalThis.document.defaultView.Event;
  previewDialog.showModal = () => previewDialog.setAttribute('open', '');
  previewDialog.close = (val) => {
    previewDialog.returnValue = val || '';
    previewDialog.removeAttribute('open');
    previewDialog.dispatchEvent(new EventCtor('close'));
  };

  wireSmartAssistantEvents();

  const chapters = Array.from({ length: 60 }, (_, idx) => ({
    url: `https://example.org/cap-${idx + 1}`,
    numText: String(idx + 1),
    titleText: `Capítulo ${idx + 1}`,
    dateText: '',
    displayTitle: `Capítulo ${idx + 1}`,
    volume: 'Volume 01',
    included: true
  }));

  state.aiAssistantOpen = true;
  state.aiResult = {
    ok: true,
    plan: {
      strategy: 'css_links',
      listSelector: '.toc a',
      contentSelector: '.chapter-body',
      excludeSelector: '',
      nextSelector: '',
      requiresTabRender: false,
      explanation: 'Lista principal limpa.'
    },
    validation: {
      valid: true,
      chapters,
      contentChars: 4200,
      filteredNoiseCount: 60,
      reorderedToAscending: true
    }
  };

  renderSmartAssistant();

  const cardText = globalThis.document.getElementById('ai-result-area').textContent;
  assert.match(cardText, /#1 Capítulo 1/);
  assert.match(cardText, /#60 Capítulo 60/);
  assert.match(cardText, /Ordem crescente/);
  assert.match(cardText, /60 link\(s\) extra\(s\) ignorado\(s\)/);
  assert.match(cardText, /Regras por Domínio/);

  const viewMoreBtn = globalThis.document.getElementById('btn-smart-ai-view-more');
  assert.ok(viewMoreBtn);
  assert.match(viewMoreBtn.textContent, /Ver mais \(60\)/);

  viewMoreBtn.click();
  assert.equal(previewDialog.hasAttribute('open'), true);
  assert.match(globalThis.document.getElementById('ai-preview-page-info').textContent, /Página 1 de 3/);
  assert.equal(globalThis.document.querySelectorAll('#ai-preview-list .ai-preview-item').length, 25);

  globalThis.document.getElementById('btn-ai-preview-next').click();
  assert.match(globalThis.document.getElementById('ai-preview-page-info').textContent, /Página 2 de 3/);
  assert.match(globalThis.document.getElementById('ai-preview-list').textContent, /Capítulo 26/);

  const pageSelect = globalThis.document.getElementById('ai-preview-page-select');
  pageSelect.value = '3';
  pageSelect.dispatchEvent(new EventCtor('change', { bubbles: true }));
  assert.match(globalThis.document.getElementById('ai-preview-page-info').textContent, /Página 3 de 3/);
  assert.equal(globalThis.document.querySelectorAll('#ai-preview-list .ai-preview-item').length, 10);
  assert.match(globalThis.document.getElementById('ai-preview-list').textContent, /Capítulo 60/);

  // Verify responsive Settings columns wrapper exists without empty card voids
  assert.ok(globalThis.document.querySelector('#tab-advanced .adv-columns'));
  assert.equal(globalThis.document.querySelectorAll('#tab-advanced .adv-col').length, 2);
});
