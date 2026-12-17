import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mountRealWorkspaceBody, registerWorkspaceTestHooks } from '../helpers/workspace-env.js';
import { SNAPSHOTS, mockFetchRoutes, readFixture } from '../helpers/parser-snapshot.js';
import { installIdbGlobals } from '../helpers/idb-env.js';
import { cacheStore } from '../../src/core/cache-store.js';
import { DEFAULT_OPTIONS, applyResolvedPackMode, getCacheKey, resolvePackMode, state } from '../../src/workspace/state.js';
import { renderAllChapterViews } from '../../src/workspace/book/chapters-ui.js';
import { renderCacheSessions, restoreCachedSession } from '../../src/workspace/library/cache-sessions-ui.js';
import { genericHtmlParser } from '../../src/parsers/generic-html.js';
import {
  sanitizeImportedOptions,
  syncMetadataToUi,
  syncOptionsToUi
} from '../../src/workspace/settings/options-storage.js';
import {
  clearBatchQueue,
  loadTabsIntoBatchQueue,
  saveActiveBookToQueue,
  selectBatchQueueItem
} from '../../src/workspace/export/batch-queue-ui.js';
import { wireSettingsIoEvents } from '../../src/workspace/settings/settings-io.js';
import { computeExportProgressPct, evaluateShortChapter, handlePackEpub } from '../../src/workspace/export/export-runner.js';
import { findSmartContentRoot } from '../../src/core/smart/smart-extractor.js';
import { resetCurrentSeriesWorkspace } from '../../src/workspace/book/series-loader.js';
import { applyI18nToDom } from '../../src/workspace/i18n.js';
import {
  downloadBlobToChrome,
  handlePickSaveFolder,
  saveBookOutput,
  writeBlobToDirectoryHandle
} from '../../src/workspace/export/download-storage.js';
import { hideToast, initConfirmModal, renderExportReport, showBanner, showToast } from '../../src/workspace/ui/logger.js';
import {
  isDirectAnchorDownloadOnly,
  updatePathPreview,
  updateSaveLocationUi
} from '../../src/workspace/export/directory-handle.js';

registerWorkspaceTestHooks(beforeEach, afterEach);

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
    globalThis.chrome = {};
    await downloadBlobToChrome(new Blob(['epub']), 'WebPullBook/My Novel/vol1.epub');
    assert.equal(clicked.length, 1);
    assert.deepEqual(clicked[0], { href: 'blob:mock-epub', download: 'vol1.epub', rel: 'noopener' });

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

  const origFetch = globalThis.fetch;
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

  showBanner('Concluído!', 'success');
  const banner = globalThis.document.getElementById('status-banner');
  assert.equal(banner.classList.contains('hidden'), false);
  banner.querySelector('.banner-close').click();
  assert.equal(banner.classList.contains('hidden'), true);
  assert.equal(dialog.hasAttribute('open'), false);

  showBanner('Falha ao baixar', 'error');
  assert.equal(banner.classList.contains('hidden'), false);
  banner.querySelector('.banner-close').click();
  assert.equal(dialog.hasAttribute('open'), true);
  assert.equal(banner.classList.contains('hidden'), false);
  await globalThis.document.getElementById('btn-confirm-reset-all').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(banner.classList.contains('hidden'), true);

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

test('restoreCachedSession syncs Smart Assistant visibility, clears stale diagnostics, and prunes unrelated chapterCache entries', async () => {
  const restoreIdb = installIdbGlobals();
  cacheStore._dbPromise = null;
  await cacheStore.clearAll();

  try {
    mountRealWorkspaceBody();
    applyI18nToDom('pt');
    state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt', cacheTtlDays: 7 };
    state.activeParser = genericHtmlParser;
    state.smartDiagnostics = { reason: 'no_list', extractionMode: 'assisted' };
    state.smartAssistantOpen = true;
    state.aiResult = { ok: false };
    state.aiAssistantOpen = true;
    state.chapterCache.set('https://other-series.example/c1|auto|false|true||', {
      chapterTitle: 'Old',
      subtitle: '',
      contentXml: '<p>Old</p>'
    });

    const targetUrl = 'https://novel.example/series/hail-the-king/cap-1/';
    const parserId = 'wp-lightnovel';
    const targetKey = getCacheKey(targetUrl, parserId);
    await cacheStore.putChapter({
      key: targetKey,
      seriesKey: 'https://novel.example/series/hail-the-king/',
      chapterUrl: targetUrl,
      chapterTitle: 'Cap 1',
      subtitle: '',
      nodes: [globalThis.document.createElement('p')]
    });

    await restoreCachedSession(
      {
        seriesKey: 'https://novel.example/series/hail-the-king/',
        parserId,
        metadata: {
          startingUrl: 'https://novel.example/series/hail-the-king/',
          title: 'Hail the King',
          author: 'Author',
          language: 'pt'
        },
        chapters: [
          {
            id: 'c1',
            index: 1,
            url: targetUrl,
            displayTitle: 'Cap 1',
            volume: 'Volume 01',
            included: true,
            status: 'ok'
          }
        ]
      },
      true
    );

    assert.equal(state.activeParser.id, 'wp-lightnovel');
    assert.equal(globalThis.document.getElementById('smart-seed-section').classList.contains('hidden'), true);
    assert.equal(state.smartDiagnostics, null);
    assert.equal(state.smartAssistantOpen, false);
    assert.equal(state.aiResult, null);
    assert.equal(state.aiAssistantOpen, false);
    assert.equal(state.chapterCache.has('https://other-series.example/c1|auto|false|true||'), false);
    assert.equal(state.cachedChapterKeys.has(targetKey), true);
    assert.equal(state.chapterCache.has(targetKey), false, 'Session restore should index keys without eagerly loading all XML bodies into RAM');
  } finally {
    cacheStore._dbPromise = null;
    restoreIdb();
  }
});

test('renderCacheSessions shows only Carregar na Obra for 100% cached sessions and shows Só Baixados for partial caches', async () => {
  const restoreIdb = installIdbGlobals();
  cacheStore._dbPromise = null;
  await cacheStore.clearAll();

  try {
    mountRealWorkspaceBody();
    applyI18nToDom('pt');
    state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt', cacheTtlDays: 7 };

    const kFull = getCacheKey('https://full.example/c1', 'auto');
    const kPart1 = getCacheKey('https://part.example/c1', 'auto');
    await cacheStore.putChapter({
      key: kFull,
      seriesKey: 'https://full.example/',
      chapterUrl: 'https://full.example/c1',
      chapterTitle: 'C1',
      subtitle: '',
      nodes: [globalThis.document.createElement('p')]
    });
    await cacheStore.putSession({
      seriesKey: 'https://full.example/',
      metadata: { startingUrl: 'https://full.example/', title: 'Complete Cached Book' },
      parserId: 'auto',
      chapters: [{ id: 'f1', index: 1, url: 'https://full.example/c1', displayTitle: 'C1', volume: 'Volume 01' }]
    });

    await cacheStore.putChapter({
      key: kPart1,
      seriesKey: 'https://part.example/',
      chapterUrl: 'https://part.example/c1',
      chapterTitle: 'P1',
      subtitle: '',
      nodes: [globalThis.document.createElement('p')]
    });
    await cacheStore.putSession({
      seriesKey: 'https://part.example/',
      metadata: { startingUrl: 'https://part.example/', title: 'Partial Cached Book' },
      parserId: 'auto',
      chapters: [
        { id: 'p1', index: 1, url: 'https://part.example/c1', displayTitle: 'P1', volume: 'Volume 01' },
        { id: 'p2', index: 2, url: 'https://part.example/c2', displayTitle: 'P2', volume: 'Volume 01' }
      ]
    });

    await renderCacheSessions();
    const cards = Array.from(globalThis.document.querySelectorAll('#cache-sessions-grid .lib-card'));
    assert.equal(cards.length, 2);

    const fullCard = cards.find((c) => c.textContent.includes('Complete Cached Book'));
    const partCard = cards.find((c) => c.textContent.includes('Partial Cached Book'));
    assert.ok(fullCard && partCard);

    const fullBtns = Array.from(fullCard.querySelectorAll('.lib-actions button')).map((b) => b.textContent.trim());
    const partBtns = Array.from(partCard.querySelectorAll('.lib-actions button')).map((b) => b.textContent.trim());
    assert.equal(fullBtns.includes('Carregar na Obra'), true);
    assert.equal(fullBtns.includes('Só Baixados'), false);
    assert.equal(partBtns.includes('Carregar na Obra'), true);
    assert.equal(partBtns.includes('Só Baixados'), true);
  } finally {
    cacheStore._dbPromise = null;
    restoreIdb();
  }
});

test('resolvePackMode and Output Mode settings honor defaultPackMode, rememberLastPackMode, and sessionPackMode without marking preset custom', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  state.options = { ...DEFAULT_OPTIONS, readerPreset: 'standard', defaultPackMode: 'auto', rememberLastPackMode: true, lastPackMode: '' };
  syncOptionsToUi();
  wireSettingsIoEvents({ applyLanguageChoice: () => {} });

  // Automatic fallback by volume count
  assert.equal(resolvePackMode(13), 'by-volume');
  assert.equal(resolvePackMode(1), 'single');

  // Remembered lastPackMode / sessionPackMode wins when rememberLastPackMode=true
  state.options.lastPackMode = 'single';
  assert.equal(resolvePackMode(13), 'single');
  assert.equal(resolvePackMode(13, { sessionPackMode: 'by-volume' }), 'by-volume');

  // When rememberLastPackMode is disabled, defaultPackMode takes precedence
  state.options.rememberLastPackMode = false;
  state.options.defaultPackMode = 'single';
  assert.equal(resolvePackMode(13, { sessionPackMode: 'by-volume' }), 'single');

  applyResolvedPackMode(13);
  assert.equal(globalThis.document.querySelector('input[name="pack-mode"]:checked').value, 'single');

  // Changing Output Mode settings in UI updates state without flipping readerPreset to custom
  const EventCtor = globalThis.document.defaultView.Event;
  const prefSel = globalThis.document.getElementById('opt-default-pack-mode');
  const remChk = globalThis.document.getElementById('opt-remember-pack-mode');
  prefSel.value = 'by-volume';
  prefSel.dispatchEvent(new EventCtor('change'));
  remChk.checked = true;
  remChk.dispatchEvent(new EventCtor('change'));
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(state.options.defaultPackMode, 'by-volume');
  assert.equal(state.options.rememberLastPackMode, true);
  assert.equal(state.options.readerPreset, 'standard');
});

test('handlePackEpub packs 450 pre-cached chapters in single-file Safe Mode without rebuilding the chapter table per wave', async () => {
  const restoreIdb = installIdbGlobals();
  cacheStore._dbPromise = null;
  await cacheStore.clearAll();

  const doc = globalThis.document;
  const AnchorProto = doc.defaultView.HTMLAnchorElement.prototype;
  const origAnchorClick = AnchorProto.click;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  let downloadedBlob = null;

  AnchorProto.click = () => {};
  URL.createObjectURL = (blob) => {
    downloadedBlob = blob;
    return 'blob:mock-large-epub';
  };
  URL.revokeObjectURL = () => {};

  try {
    globalThis.chrome = {};
    mountRealWorkspaceBody();
    applyI18nToDom('pt');
    state.options = {
      ...DEFAULT_OPTIONS,
      uiLang: 'pt',
      safeMode: true,
      skipImages: true,
      cacheTtlDays: 7,
      addInfoPage: false,
      infoPageMode: 'none',
      includeTocPage: false,
      tocPageMode: 'none',
      addEndPage: false
    };
    syncOptionsToUi();

    state.metadata = {
      startingUrl: 'https://novel.example/series/long/',
      title: 'Long Cached Novel',
      author: 'Author',
      language: 'pt',
      filename: 'Long Cached Novel',
      coverUrl: '',
      coverThumbUrl: '',
      genres: [],
      synopsis: ''
    };
    syncMetadataToUi();

    const chapters = [];
    for (let i = 0; i < 450; i++) {
      const url = `https://novel.example/series/long/cap-${i + 1}/`;
      const ch = {
        id: `c_${i + 1}`,
        index: i + 1,
        url,
        displayTitle: `Cap. ${i + 1}`,
        volume: `Volume ${String(Math.floor(i / 50) + 1).padStart(2, '0')}`,
        included: true,
        status: 'ok',
        errorMsg: ''
      };
      chapters.push(ch);
      state.chapterCache.set(getCacheKey(url), {
        chapterTitle: ch.displayTitle,
        subtitle: '',
        contentXml: `<p xmlns="http://www.w3.org/1999/xhtml">Conteúdo do capítulo ${i + 1}.</p>`
      });
    }
    state.chapters = chapters;

    const singleRadio = doc.querySelector('input[name="pack-mode"][value="single"]');
    if (singleRadio) singleRadio.checked = true;
    renderAllChapterViews();

    const tbody = doc.getElementById('chapters-tbody');
    const origReplaceChildren = tbody.replaceChildren.bind(tbody);
    let replaceCalls = 0;
    tbody.replaceChildren = (...args) => {
      replaceCalls++;
      return origReplaceChildren(...args);
    };

    const result = await handlePackEpub({ dirHandle: null });
    assert.equal(result.filesGenerated, 1);
    assert.equal(result.totalOkChapters, 450);
    assert.equal(result.totalFailedChapters, 0);
    assert.ok(downloadedBlob && downloadedBlob.size > 1024);
    assert.equal(replaceCalls, 1, 'Chapter table should only rebuild once in finally, never per wave');
  } finally {
    AnchorProto.click = origAnchorClick;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    cacheStore._dbPromise = null;
    restoreIdb();
  }
});
