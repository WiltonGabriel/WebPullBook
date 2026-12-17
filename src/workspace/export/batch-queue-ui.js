import { normalizeUrl, sanitizeFilename, sleep } from '../../core/parser-engine.js';
import { loadSeriesWithParser } from '../../parsers/index.js';
import { setButtonLabel } from '../icons.js';
import { $, getOriginDomain, isChapterCached, normalizeRuleDomain, state, t } from '../state.js';
import { appendLog, showBanner, showToast } from '../ui/logger.js';
import {
  readMetadataFromUi,
  sanitizeCoverPreviewUrl,
  saveLibrary,
  stripSiteScopedOptions,
  syncMetadataToUi
} from '../settings/options-storage.js';
import { ensureCustomDirWritable } from './download-storage.js';
import {
  hydrateChaptersFromCache,
  populateRangeSelects,
  renderAllChapterViews
} from '../book/chapters-ui.js';
import { generateDefaultCoverDataUrl } from '../book/cover-ui.js';
import { renderLibrary } from '../library/library-ui.js';
import { renderCacheSessions } from '../library/cache-sessions-ui.js';
import { handlePackEpub, waitWhilePaused } from './export-runner.js';
import { setLoadingOverlay } from '../book/series-loader.js';
import { renderSmartAssistant } from '../assistant/smart-assistant-ui.js';

export function saveActiveBookToQueue() {
  const idx = state.activeBatchQueueIndex;
  if (idx < 0 || idx >= state.batchQueue.length) return;
  const item = state.batchQueue[idx];
  if (!item) return;

  readMetadataFromUi();
  const checkedPackMode = document.querySelector('input[name="pack-mode"]:checked')?.value || 'by-volume';
  item.metadata = {
    ...state.metadata,
    genres: Array.isArray(state.metadata.genres) ? [...state.metadata.genres] : []
  };
  item.chapters = [...state.chapters];
  item.activeParser = state.activeParser;
  item.seriesRequiresTab = state.seriesRequiresTab;
  item.packMode = checkedPackMode;
  item.volumeFilter = state.volumeFilter;
}

export function clearBatchQueue() {
  state.batchQueue = [];
  state.activeBatchQueueIndex = -1;
  renderBatchQueueBar();
}

export function renderBatchQueueBar() {
  const bar = $('batch-queue-bar');
  const listEl = $('batch-queue-list');
  const summaryEl = $('batch-queue-summary');
  const packBtn = $('btn-pack-batch-queue');
  if (!bar || !listEl || !summaryEl || !packBtn) return;

  if (!Array.isArray(state.batchQueue) || state.batchQueue.length === 0) {
    bar.classList.add('hidden');
    listEl.replaceChildren();
    return;
  }

  bar.classList.remove('hidden');
  const selectedCount = state.batchQueue.filter((b) => b.included).length;
  summaryEl.textContent = t('batchQueueSummary', {
    total: state.batchQueue.length,
    selected: selectedCount
  });
  packBtn.disabled = selectedCount === 0 || state.running || state.batchRunning;
  setButtonLabel(packBtn, t('btnPackBatchQueue', { count: selectedCount }));

  const frag = document.createDocumentFragment();
  state.batchQueue.forEach((item, idx) => {
    const isActive = idx === state.activeBatchQueueIndex;
    const card = document.createElement('div');
    card.className = `batch-queue-card${isActive ? ' active' : ''}${item.included ? '' : ' unchecked'}`;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = item.included !== false;
    cb.disabled = state.batchRunning;
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      item.included = cb.checked;
      renderBatchQueueBar();
    });

    const safeCover = sanitizeCoverPreviewUrl(item.metadata?.coverUrl);
    let thumbEl;
    if (safeCover) {
      thumbEl = document.createElement('img');
      thumbEl.className = 'batch-queue-thumb';
      thumbEl.src = safeCover;
      thumbEl.alt = '';
    } else {
      thumbEl = document.createElement('div');
      thumbEl.className = 'batch-queue-thumb placeholder';
      thumbEl.textContent = String(idx + 1);
    }

    const info = document.createElement('div');
    info.className = 'batch-queue-info';

    const titleEl = document.createElement('strong');
    titleEl.className = 'batch-queue-title';
    titleEl.textContent = item.metadata?.title || item.url;
    titleEl.title = item.metadata?.title || item.url;

    const volCount = new Set((item.chapters || []).map((c) => c.volume || 'Volume 01')).size || 1;
    const metaEl = document.createElement('span');
    metaEl.className = 'batch-queue-meta';
    metaEl.textContent = t('batchQueueItemMeta', {
      chapters: item.chapters?.length || 0,
      vols: volCount
    });

    info.append(titleEl, metaEl);

    if (item.status && item.status !== 'ready') {
      const badge = document.createElement('span');
      badge.className = `status-pill ${item.status === 'done' ? 'ok' : item.status === 'error' ? 'error' : 'downloading'}`;
      badge.textContent =
        item.status === 'done'
          ? t('statusOk')
          : item.status === 'error'
            ? t('statusErrorShort')
            : t('statusDownloading');
      if (item.errorMsg) badge.title = item.errorMsg;
      info.appendChild(badge);
    }

    card.append(cb, thumbEl, info);
    card.addEventListener('click', () => {
      if (state.running || state.batchRunning) return;
      selectBatchQueueItem(idx);
    });
    frag.appendChild(card);
  });

  listEl.replaceChildren(frag);
}

export function selectBatchQueueItem(index, { saveCurrent = true } = {}) {
  if (index < 0 || index >= state.batchQueue.length) return;
  if (saveCurrent && state.activeBatchQueueIndex >= 0 && state.activeBatchQueueIndex !== index) {
    saveActiveBookToQueue();
  }
  const target = state.batchQueue[index];
  state.activeBatchQueueIndex = index;
  state.activeParser = target.activeParser;
  state.seriesRequiresTab = Boolean(target.seriesRequiresTab);
  state.metadata = {
    ...target.metadata,
    genres: Array.isArray(target.metadata?.genres) ? [...target.metadata.genres] : []
  };
  state.chapters = target.chapters || [];
  state.volumeFilter = target.volumeFilter || null;
  state.lastClickedIdx = -1;
  state.lastClickedChapState = null;
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = null;

  const modeRadio = document.querySelector(`input[name="pack-mode"][value="${target.packMode || 'by-volume'}"]`);
  if (modeRadio) modeRadio.checked = true;

  syncMetadataToUi();
  populateRangeSelects();
  renderAllChapterViews();
  renderSmartAssistant();
  renderBatchQueueBar();
}

export async function loadTabsIntoBatchQueue(chosenTabs) {
  if (!Array.isArray(chosenTabs) || chosenTabs.length === 0) return;
  if (state.running || state.batchRunning) {
    showBanner(t('msgLoadBlockedExportRunning'), 'error');
    return;
  }

  setLoadingOverlay(true, chosenTabs[0].url);
  const queueItems = [];
  const baseOpts = stripSiteScopedOptions(state.options);

  try {
    for (let i = 0; i < chosenTabs.length; i++) {
      const tab = chosenTabs[i];
      setLoadingOverlay(true, t('batchLoadingProgress', { done: i + 1, total: chosenTabs.length, title: tab.title }));
      try {
        const domain = normalizeRuleDomain(tab.url);
        const rule = domain && Object.hasOwn(state.domainRules || {}, domain) ? state.domainRules[domain] : null;
        const effectiveOpts = {
          ...baseOpts,
          ...(rule
            ? {
                customListSelector: rule.listSelector || '',
                customContentSelector: rule.contentSelector || '',
                customExcludeSelector: rule.excludeSelector || '',
                customStripPatterns: rule.stripPatterns || '',
                renderWithTab: typeof rule.renderWithTab === 'boolean' ? rule.renderWithTab : false
              }
            : { renderWithTab: Boolean(baseOpts.renderWithTab) }),
          sourceTabId: tab.tabId ?? null,
          onLog: appendLog
        };
        const { parser, series, usedAutoSpa } = await loadSeriesWithParser(tab.url, effectiveOpts);
        const resolvedCoverUrl =
          series.coverUrl ||
          series.coverThumbUrl ||
          generateDefaultCoverDataUrl({ title: series.title || tab.title, author: series.author });
        const hydratedChapters = await hydrateChaptersFromCache(series.chapters || []);
        const volCount = new Set(hydratedChapters.map((c) => c.volume || 'Volume 01')).size || 1;
        queueItems.push({
          id: `bq_${i}_${Date.now()}`,
          url: tab.url,
          tabId: tab.tabId,
          included: true,
          status: 'ready',
          errorMsg: '',
          metadata: {
            ...series,
            title: series.title || tab.title,
            coverUrl: resolvedCoverUrl,
            coverThumbUrl: series.coverThumbUrl || resolvedCoverUrl,
            originalCoverUrl: series.coverUrl || series.coverThumbUrl || '',
            originalCoverThumbUrl: series.coverThumbUrl || series.coverUrl || '',
            filename: sanitizeFilename(series.title || tab.title, true)
          },
          chapters: hydratedChapters,
          activeParser: parser,
          seriesRequiresTab: Boolean(series.requiresTabRender || usedAutoSpa),
          packMode: volCount > 1 ? 'by-volume' : 'single',
          volumeFilter: null
        });
      } catch (err) {
        appendLog(`[LOTE] Falha ao carregar aba "${tab.title}" (${tab.url}): ${err.message}`, 'warn');
        const fallbackCover = generateDefaultCoverDataUrl({ title: tab.title, author: '' });
        queueItems.push({
          id: `bq_${i}_${Date.now()}`,
          url: tab.url,
          tabId: tab.tabId,
          included: false,
          status: 'error',
          errorMsg: err.message,
          metadata: {
            startingUrl: tab.url,
            title: tab.title || tab.url,
            author: '<unknown>',
            language: state.options.uiLang === 'en' ? 'en' : 'pt',
            filename: sanitizeFilename(tab.title || tab.url, true),
            coverUrl: fallbackCover,
            coverThumbUrl: fallbackCover,
            genres: [],
            synopsis: '',
            status: ''
          },
          chapters: [],
          activeParser: null,
          seriesRequiresTab: false,
          packMode: 'single',
          volumeFilter: null
        });
      }
      if (i < chosenTabs.length - 1) {
        await sleep(150);
      }
    }

    state.batchQueue = queueItems;
    state.activeBatchQueueIndex = -1;
    selectBatchQueueItem(0, { saveCurrent: false });
    appendLog(`[LOTE] ${queueItems.length} obra(s) carregadas na fila.`);
    showBanner(t('msgBatchQueueLoaded', { count: queueItems.length }), 'success');
  } finally {
    setLoadingOverlay(false);
  }
}

export async function handlePackBatchQueue() {
  if (state.running || state.batchRunning || state.batchQueue.length === 0) return;
  saveActiveBookToQueue();

  const targets = state.batchQueue
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.included && (item.chapters || []).some((c) => c.included));
  if (targets.length === 0) {
    showBanner(t('msgSelectAtLeastOne'), 'error');
    return;
  }

  state.batchRunning = true;
  state.paused = false;
  state.abortController = new AbortController();
  const { signal } = state.abortController;
  $('btn-pause').disabled = false;
  $('btn-cancel').disabled = false;
  $('btn-pause').textContent = t('btnPause');
  renderBatchQueueBar();

  let doneBooks = 0;
  let totalFiles = 0;

  try {
    const batchDirHandle = await ensureCustomDirWritable();
    for (const { item, idx } of targets) {
      await waitWhilePaused(signal);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      item.status = 'running';
      item.errorMsg = '';
      selectBatchQueueItem(idx, { saveCurrent: false });

      const res = await handlePackEpub({ externalSignal: signal, dirHandle: batchDirHandle });
      if (signal.aborted || res?.cancelled) {
        item.status = 'ready';
        throw new DOMException('Aborted', 'AbortError');
      }
      if (res?.filesGenerated > 0 && res?.totalFailedChapters === 0) {
        item.status = 'done';
        doneBooks++;
        totalFiles += res.filesGenerated;
      } else if (res?.filesGenerated > 0) {
        item.status = 'done';
        doneBooks++;
        totalFiles += res.filesGenerated;
      } else {
        item.status = 'error';
        item.errorMsg = t('statusErrorShort');
      }
      renderBatchQueueBar();
    }

    const msg = t('msgBatchQueueDone', { books: doneBooks, files: totalFiles });
    showBanner(msg, doneBooks > 0 ? 'success' : 'error');
    showToast(msg, doneBooks > 0 ? 'success' : 'error', { title: t('toastDownloadDoneTitle') });
  } catch (err) {
    if (err.name === 'AbortError') {
      showBanner(t('msgPackCancelled'), 'info');
    } else {
      appendLog(`[LOTE] ERRO na fila de obras: ${err.message}`, 'error');
      showBanner(`Erro: ${err.message}`, 'error');
    }
  } finally {
    state.batchRunning = false;
    state.paused = false;
    state.abortController = null;
    if (!state.running) {
      $('btn-pause').disabled = true;
      $('btn-cancel').disabled = true;
      $('btn-pause').textContent = t('btnPause');
    }
    renderBatchQueueBar();
  }
}

export async function handleSaveQueueToLibrary() {
  if (state.batchQueue.length === 0) return;
  saveActiveBookToQueue();
  const checked = state.batchQueue.filter((item) => item.included && item.metadata?.startingUrl);
  if (checked.length === 0) return;

  for (const item of checked) {
    const url = normalizeUrl(item.metadata.startingUrl);
    const chapters = item.chapters || [];
    const okChs = chapters.filter((c) => c.status === 'ok' || isChapterCached(c, item.activeParser?.id || 'auto'));
    const lastCh = okChs[okChs.length - 1] || chapters[chapters.length - 1] || null;
    await saveLibrary(
      {
        upsertEntry: {
          id: url,
          startingUrl: url,
          sourceDomain: getOriginDomain(url),
          title: item.metadata.title || 'WebPullBook',
          author: item.metadata.author || '<unknown>',
          coverUrl: item.metadata.coverUrl || '',
          language: item.metadata.language || 'pt',
          parserId: item.activeParser?.id || 'auto',
          totalChapters: chapters.length,
          knownUrls: chapters.map((c) => normalizeUrl(c.url)),
          lastDownloadedUrl: lastCh ? normalizeUrl(lastCh.url) : '',
          lastDownloadedTitle: lastCh ? lastCh.displayTitle : '',
          updatedAt: new Date().toISOString()
        }
      },
      null
    );
  }
  renderLibrary();
  await renderCacheSessions();
  showBanner(t('msgQueueSavedLibrary', { count: checked.length }), 'success');
}
