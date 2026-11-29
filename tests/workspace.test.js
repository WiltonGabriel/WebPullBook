import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDomGlobals } from './helpers/dom-env.js';
import { DEFAULT_OPTIONS, getCacheKey, normalizeReaderPresetId, state } from '../src/workspace/state.js';
import {
  clampCoverZoom,
  computeAspectCropRect,
  clampCropRect,
  computeFitScale
} from '../src/workspace/cover-editor.js';
import {
  applyThemeChoice,
  populateRegistries,
  sanitizeCoverPreviewUrl,
  sanitizeImportedOptions
} from '../src/workspace/options-storage.js';
import { applyI18nToDom } from '../src/workspace/i18n.js';
import { sanitizeDomainRules } from '../src/workspace/domain-rules-ui.js';
import {
  downloadBlobToChrome,
  handlePickSaveFolder,
  saveBookOutput,
  writeBlobToDirectoryHandle
} from '../src/workspace/download-storage.js';
import { hideToast, showToast } from '../src/workspace/logger.js';
import {
  isDirectAnchorDownloadOnly,
  updatePathPreview,
  updateSaveLocationUi
} from '../src/workspace/directory-handle.js';
import {
  applyStaticIcons,
  createIcon,
  createIconButtonContent,
  setButtonLabel
} from '../src/workspace/icons.js';

let restoreDom;
let prevLocalStorage;
let prevChrome;

beforeEach(() => {
  restoreDom = installDomGlobals();
  prevLocalStorage = globalThis.localStorage;
  prevChrome = globalThis.chrome;
});

afterEach(() => {
  globalThis.localStorage = prevLocalStorage;
  globalThis.chrome = prevChrome;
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
  assert.equal(fmtOptsPt.pdf.textContent, 'PDF (Imprimir / Salvar PDF)');
  assert.equal(fmtOptsPt.html.textContent, 'HTML Único (Offline)');
  assert.equal(fmtOptsPt.txt.textContent, 'Texto Puro (.txt)');

  applyI18nToDom('en');
  assert.equal(autoOpt.textContent, 'Automatic (DOM Scoring)');
  assert.equal(fmtOptsPt.pdf.textContent, 'PDF (Print / Save as PDF)');
  assert.equal(fmtOptsPt.html.textContent, 'Single-File HTML (Offline)');
  assert.equal(fmtOptsPt.txt.textContent, 'Plain Text (.txt)');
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

  try {
    await downloadBlobToChrome(new Blob(['epub']), 'WebPullBook/Book/Book.epub');
    assert.equal(state.lastDownloadBrowserPrompted, true);
    assert.ok(state.logs.some((l) => l.level === 'warn' && l.msg.includes('Blocked by browser download policy')));
  } finally {
    AnchorProto.click = origAnchorClick;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});
