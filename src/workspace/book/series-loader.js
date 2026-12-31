/**
 * Series loading, SPA fallback handling, and workspace book reset controller.
 * Selector auto-detection & live validation live in selector-tester-ui.js.
 */
import {
  fetchDocumentWithOptions,
  sanitizeFilename
} from '../../core/parser-engine.js';
import { loadSeriesWithParser } from '../../parsers/index.js';
import { genericHtmlParser } from '../../parsers/generic-html.js';
import { setButtonLabel } from '../icons.js';
import { $, applyResolvedPackMode, normalizeRuleDomain, state, t } from '../state.js';
import { appendLog, hideBanner, openConfirmModal, showBanner } from '../ui/logger.js';
import { readOptionsFromUi, syncMetadataToUi, updateResetSeriesButtonState } from '../settings/options-storage.js';
import { applyDomainRuleForUrl, renderActiveDomainRuleBar } from '../settings/domain-rules-ui.js';
import { renderSmartAssistant, shouldAutoOpenSmartAssistant } from '../assistant/smart-assistant-ui.js';
import { getVolumeGroups, hydrateChaptersFromCache, populateRangeSelects, renderAllChapterViews } from './chapters-ui.js';
import { generateDefaultCoverDataUrl, renderCoverModeUi } from './cover-ui.js';
import { handleAutoDetectSelectors, handleTestSelectors } from './selector-tester-ui.js';

export { handleAutoDetectSelectors, handleTestSelectors };

let currentLoadSeq = 0;

export function setLoadingOverlay(visible, detailText = '') {
  const overlay = $('loading-overlay');
  if (!visible) {
    delete document.documentElement.dataset.initialLoading;
  }
  if (!overlay) return;
  const titleEl = $('loading-overlay-title');
  const detailEl = $('loading-overlay-detail');
  if (visible) {
    if (titleEl) titleEl.textContent = t('loadingOverlayTitle');
    if (detailEl) detailEl.textContent = detailText || t('loadingOverlayDetail');
    overlay.classList.remove('hidden');
    overlay.setAttribute('aria-busy', 'true');
  } else {
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-busy', 'false');
  }
}

export async function handleLoadSeries(url, { sourceTabId = null, allowDuringBatch = false } = {}) {
  if (state.running || (state.batchRunning && !allowDuringBatch)) {
    showBanner(t('msgLoadBlockedExportRunning'), 'error');
    return;
  }
  const loadSeq = ++currentLoadSeq;
  hideBanner();
  setLoadingOverlay(true, url);
  const loadStartedAt = Date.now();
  const currentDomain = normalizeRuleDomain(url);
  state.seriesRequiresTab = false;
  state.coverViewMode = 'cover';
  state.illustrations = [];
  state.activeIllustrationIndex = 0;
  renderCoverModeUi();
  if (state.lastLoadedDomain && currentDomain && state.lastLoadedDomain !== currentDomain) {
    $('opt-list-selector').value = '';
    $('opt-content-selector').value = '';
    $('opt-exclude-selector').value = '';
    if ($('opt-next-selector')) $('opt-next-selector').value = '';
    if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = '';
    if ($('opt-second-chapter-url')) $('opt-second-chapter-url').value = '';
    if ($('smart-first-url')) $('smart-first-url').value = '';
    if ($('smart-second-url')) $('smart-second-url').value = '';
    $('opt-strip-regex').value = '';
    state.options.customUrlIncludeRegex = '';
    state.options.customUrlExcludeRegex = '';
    state.options.customTitleSelector = '';
    state.options.customTitleExcludeSelector = '';
    state.options.customTitleStripRegex = '';
    state.options.customDomSteps = null;
    state.options.customSameOriginApi = null;
    state.options.customChapterOrder = 'auto';
    state.options.customBookTitleSelector = '';
    state.options.customAuthorSelector = '';
    state.options.customCoverSelector = '';
    state.options.customSynopsisSelector = '';
    state.options.customChapterTitleSelector = '';
    state.autoFilledSelectors = null;
    state.appliedRuleDomain = '';
    state.smartDiagnostics = null;
    state.smartAssistantOpen = false;
    state.aiResult = null;
    state.aiChatHistory = [];
  } else if (state.autoFilledSelectors && state.autoFilledSelectors.domain !== currentDomain) {
    const prevAuto = state.autoFilledSelectors;
    if ($('opt-list-selector').value === prevAuto.listSelector) $('opt-list-selector').value = '';
    if ($('opt-content-selector').value === prevAuto.contentSelector) $('opt-content-selector').value = '';
    if ($('opt-exclude-selector').value === prevAuto.excludeSelector) $('opt-exclude-selector').value = '';
    state.autoFilledSelectors = null;
  }
  if (currentDomain) {
    state.lastLoadedDomain = currentDomain;
  }

  applyDomainRuleForUrl(url);
  readOptionsFromUi();
  const initialUseTab = Boolean(state.options.renderWithTab || state.seriesRequiresTab);
  const btn = $('btn-load-series');
  btn.disabled = true;
  setButtonLabel(btn, t('btnLoadingSeries'));
  const extVer = typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : '';
  const customSelNote = state.options.customListSelector ? `, listSelector="${state.options.customListSelector}"` : '';
  appendLog(
    `[LOAD] Carregando URL: ${url} | WebPullBook v${extVer || 'dev'} | parser=${state.options.parserId}, spa=${initialUseTab}${customSelNote}`,
    'info'
  );

  try {
    const { parser, series, initialDoc, usedAutoSpa } = await loadSeriesWithParser(url, {
      ...state.options,
      renderWithTab: initialUseTab,
      sourceTabId,
      onLog: appendLog
    });
    if (loadSeq !== currentLoadSeq) return;

    state.activeParser = parser;
    const domainRuleTab = Boolean(
      state.appliedRuleDomain &&
        Object.hasOwn(state.domainRules || {}, state.appliedRuleDomain) &&
        state.domainRules[state.appliedRuleDomain]?.renderWithTab
    );
    state.seriesRequiresTab = Boolean(series.requiresTabRender || usedAutoSpa || domainRuleTab);
    state.pageDomCache.clear();
    if (initialDoc) {
      state.pageDomCache.set(url, initialDoc);
    }

    if (usedAutoSpa && !state.options.renderWithTab) {
      appendLog(
        '[SPA] Captura via aba usada automaticamente apenas para esta obra (opção global de Modo SPA preservada).',
        'info'
      );
    }

    if (
      parser.id === 'generic-html' &&
      !state.appliedRuleDomain &&
      initialDoc &&
      state.options.smartAutoFillSelectors !== false &&
      state.options.extractionMode !== 'manual'
    ) {
      const needList = !$('opt-list-selector').value.trim();
      const needContent = !$('opt-content-selector').value.trim();
      const needExclude = !$('opt-exclude-selector').value.trim();
      if (needList || needContent || needExclude) {
        let sampleChapterDoc = null;
        const sampleUrl = series.chapters?.[0]?.url || '';
        if (needContent && sampleUrl && sampleUrl !== url && /^https?:\/\//i.test(sampleUrl)) {
          try {
            sampleChapterDoc = await fetchDocumentWithOptions(sampleUrl, {
              renderWithTab: Boolean(series.requiresTabRender || state.seriesRequiresTab || state.options.renderWithTab),
              onLog: appendLog
            });
          } catch {
            sampleChapterDoc = null;
          }
          if (loadSeq !== currentLoadSeq) return;
        } else if (series.chapters.length <= 1) {
          sampleChapterDoc = initialDoc;
        }

        const scan = genericHtmlParser.suggestSelectors({
          indexDoc: initialDoc,
          chapterDoc: sampleChapterDoc,
          targetUrl: url
        });
        const filled = {
          domain: currentDomain,
          listSelector: '',
          contentSelector: '',
          excludeSelector: ''
        };
        let changed = false;
        if (needList && scan.listSelector && scan.listCount >= 2 && !genericHtmlParser._lastExpandedPagination) {
          $('opt-list-selector').value = scan.listSelector;
          filled.listSelector = scan.listSelector;
          changed = true;
        }
        if (needContent && scan.contentSelector && scan.contentChars >= 80) {
          $('opt-content-selector').value = scan.contentSelector;
          filled.contentSelector = scan.contentSelector;
          changed = true;
        }
        if (needExclude && scan.excludeSelector) {
          $('opt-exclude-selector').value = scan.excludeSelector;
          filled.excludeSelector = scan.excludeSelector;
          changed = true;
        }
        if (changed) {
          state.autoFilledSelectors = filled;
          readOptionsFromUi();
          appendLog(
            `[AUTO] Seletores detectados: list="${filled.listSelector || '-'}", content="${filled.contentSelector || '-'}", exclude="${filled.excludeSelector || '-'}"`,
            'debug'
          );
        }
      }
    }

    const resolvedCoverUrl =
      series.coverUrl ||
      series.coverThumbUrl ||
      generateDefaultCoverDataUrl({ title: series.title, author: series.author });
    if (!series.coverUrl && !series.coverThumbUrl && resolvedCoverUrl) {
      appendLog('[IMG] Capa original não detectada na página — capa padrão aplicada automaticamente.', 'debug');
    }

    const hydratedChapters = await hydrateChaptersFromCache(series.chapters);
    if (loadSeq !== currentLoadSeq) return;

    state.metadata = {
      ...series,
      isMergedTabs: false,
      coverUrl: resolvedCoverUrl,
      coverThumbUrl: series.coverThumbUrl || resolvedCoverUrl,
      originalCoverUrl: series.coverUrl || series.coverThumbUrl || '',
      originalCoverThumbUrl: series.coverThumbUrl || series.coverUrl || '',
      filename: sanitizeFilename(series.title, true)
    };
    state.chapters = hydratedChapters;
    state.lastRemovedChaptersSnapshot = null;
    state.aiResult = null;
    state.aiChatHistory = [];
    state.aiAssistantOpen = false;
    state.smartDiagnostics = series.smartDiagnostics || null;
    if (
      state.smartDiagnostics?.usedStrategy === 'nonlink-rows-auto-seed' &&
      state.smartDiagnostics?.autoSeedUrl &&
      !state.options.smartFirstChapterUrl
    ) {
      state.options.smartFirstChapterUrl = state.smartDiagnostics.autoSeedUrl;
      if ($('smart-first-url')) $('smart-first-url').value = state.smartDiagnostics.autoSeedUrl;
    }
    state.smartAssistantOpen =
      parser.id === 'generic-html' || hydratedChapters.length === 0
        ? shouldAutoOpenSmartAssistant(state.smartDiagnostics, hydratedChapters)
        : false;
    state.volumeFilter = null;
    state.lastClickedIdx = -1;
    state.lastClickedChapState = null;
    state.lastClickedVolIdx = -1;
    state.lastClickedVolState = null;

    const vols = getVolumeGroups().length;
    applyResolvedPackMode(vols);

    syncMetadataToUi();
    populateRangeSelects();
    renderAllChapterViews();
    renderSmartAssistant();
    renderActiveDomainRuleBar();

    const loadMs = Date.now() - loadStartedAt;
    appendLog(
      `Obra carregada (${parser.name}) em ${loadMs}ms: "${series.title}" | Autor: ${series.author} | ${series.chapters.length} capítulos em ${vols} volume(s).`
    );
    if (series.chapters.length === 0) {
      appendLog(
        `Aviso: nenhum capítulo localizado em ${url}. Tente Modo SPA ou Apontar em Configurações.`,
        'warn'
      );
      showBanner(t('msgLoadedZero'), 'info');
    } else {
      showBanner(
        t('msgLoadedSuccess', {
          parser: parser.name,
          count: series.chapters.length,
          vols
        }),
        'success'
      );
    }
  } catch (err) {
    if (loadSeq !== currentLoadSeq) return;
    appendLog(`ERRO ao carregar obra (${url}): ${err.message}`, 'error');
    showBanner(
      t('msgLoadError', { error: err.message }),
      'error',
      err.isAntiBotChallenge ? { label: t('btnOpenVerifyPage'), url } : null
    );
  } finally {
    if (loadSeq === currentLoadSeq) {
      setLoadingOverlay(false);
      btn.disabled = false;
      setButtonLabel(btn, t('btnLoadSeries'));
    }
  }
}

export function resetCurrentSeriesWorkspace({ clearBatch } = {}) {
  currentLoadSeq++;
  if (state.smartCrawlAbort) {
    state.smartCrawlAbort.abort();
    state.smartCrawlAbort = null;
  }
  if (state.aiAbortController) {
    state.aiAbortController.abort();
    state.aiAbortController = null;
  }

  if (state.batchQueue.length > 0) {
    if (typeof clearBatch === 'function') {
      clearBatch();
    } else {
      state.batchQueue = [];
      state.activeBatchQueueIndex = -1;
      $('batch-queue-bar')?.classList.add('hidden');
      $('batch-queue-list')?.replaceChildren();
    }
  }

  state.metadata = {
    startingUrl: '',
    title: '',
    author: '',
    language: state.options.uiLang || 'pt',
    filename: '',
    coverUrl: '',
    coverThumbUrl: '',
    originalCoverUrl: '',
    originalCoverThumbUrl: '',
    genres: [],
    synopsis: '',
    status: '',
    isMergedTabs: false,
    separateBooksMode: false
  };
  state.chapters = [];
  if (state.options.cacheTtlDays > 0 && state.batchQueue.length === 0) {
    state.chapterCache.clear();
  }
  state.cachedChapterKeys.clear();
  state.lastRemovedChaptersSnapshot = null;
  state.volumeFilter = null;
  state.lastClickedIdx = -1;
  state.lastClickedChapState = null;
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = null;
  state.activeParser = genericHtmlParser;
  state.seriesRequiresTab = false;
  state.coverViewMode = 'cover';
  state.illustrations = [];
  state.activeIllustrationIndex = 0;
  renderCoverModeUi();
  state.pageDomCache.clear();
  state.smartDiagnostics = null;
  state.smartAssistantOpen = false;
  state.aiAssistantOpen = false;
  state.aiResult = null;
  state.autoFilledSelectors = null;
  state.appliedRuleDomain = '';
  state.lastLoadedDomain = '';
  state.lastReport = null;

  for (const id of [
    'starting-url',
    'chapter-filter',
    'smart-first-url',
    'smart-second-url',
    'smart-last-url',
    'opt-first-chapter-url',
    'opt-second-chapter-url',
    'opt-next-selector',
    'opt-list-selector',
    'opt-content-selector',
    'opt-exclude-selector',
    'opt-strip-regex'
  ]) {
    const el = $(id);
    if (el) el.value = '';
  }

  state.options.customUrlIncludeRegex = '';
  state.options.customUrlExcludeRegex = '';
  state.options.customTitleSelector = '';
  state.options.customTitleExcludeSelector = '';
  state.options.customTitleStripRegex = '';
  state.options.customDomSteps = null;
  state.options.customSameOriginApi = null;
  state.options.customChapterOrder = 'auto';
  state.options.customBookTitleSelector = '';
  state.options.customAuthorSelector = '';
  state.options.customCoverSelector = '';
  state.options.customSynopsisSelector = '';
  state.options.customChapterTitleSelector = '';

  if ($('opt-ui-lang')) {
    readOptionsFromUi();
  } else {
    state.options.smartFirstChapterUrl = '';
    state.options.smartSecondChapterUrl = '';
    state.options.customNextSelector = '';
    state.options.customListSelector = '';
    state.options.customContentSelector = '';
    state.options.customExcludeSelector = '';
    state.options.customStripPatterns = '';
  }

  $('progress-box')?.classList.add('hidden');
  $('btn-retry-failed')?.classList.add('hidden');
  $('chapters-undo-bar')?.classList.add('hidden');
  const selectorTestEl = $('selector-test-result');
  if (selectorTestEl) {
    selectorTestEl.textContent = '';
    selectorTestEl.classList.add('hidden');
  }
  const smartTestEl = $('smart-selector-test-result');
  if (smartTestEl) {
    smartTestEl.textContent = '';
    smartTestEl.classList.add('hidden');
  }
  hideBanner();

  syncMetadataToUi();
  populateRangeSelects();
  renderAllChapterViews();
  renderSmartAssistant();
  renderActiveDomainRuleBar();
  updateResetSeriesButtonState();
  appendLog('[RESET] Obra atual limpa da tela.');
  showBanner(t('msgSeriesReset'), 'success');
}

export function handleResetSeries({ clearBatch } = {}) {
  if (state.running || state.batchRunning) {
    showBanner(t('msgLoadBlockedExportRunning'), 'error');
    return;
  }
  openConfirmModal({
    title: t('modalResetSeriesTitle'),
    desc: t('modalResetSeriesDesc'),
    confirmLabel: t('btnConfirmResetSeries'),
    onConfirm: () => {
      resetCurrentSeriesWorkspace({ clearBatch });
    }
  });
}
