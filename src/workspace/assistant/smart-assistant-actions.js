/**
 * Smart Extraction Assistant actions: chapter list application, RSS loading,
 * 1st/2nd chapter seed inference, Next-chapter sequential crawl, numeric range generation,
 * and open-tab seed picking.
 */
import {
  assertSafeHttpUrl,
  canUseTabScripting,
  decodeHtmlBytes,
  detectNonLinkChapterRows,
  extractSelectChapters,
  fetchDocumentWithOptions,
  findNextChapterCandidate,
  generateNumericUrlRange,
  inferChaptersFromNonLinkRowsAndSeed,
  inferChaptersFromSeed,
  parseRssAtomFeed,
  verifyNextChapterCandidate
} from '../../core/parser-engine.js';
import { genericHtmlParser } from '../../parsers/generic-html.js';
import { getVolumeGroups, hydrateChaptersFromCache, populateRangeSelects, renderAllChapterViews } from '../book/chapters-ui.js';
import { appendLog, showBanner } from '../ui/logger.js';
import { readOptionsFromUi, syncMetadataToUi } from '../settings/options-storage.js';
import { $, applyResolvedPackMode, normalizeRuleDomain, state, t } from '../state.js';

let actionHooks = {
  renderSmartAssistant: null,
  updateSmartSeedUi: null
};

export function registerSmartActionHooks(hooks = {}) {
  actionHooks = { ...actionHooks, ...hooks };
}

export async function applySmartChaptersList(rawChapters, { sourceLabel = '', suggestedSelector = '', silent = false } = {}) {
  const normalized = (rawChapters || []).map((ch, idx) => ({
    ...ch,
    id: `ch_${idx + 1}`,
    index: idx + 1,
    included: ch.included !== false,
    status: ch.status || 'pending',
    errorMsg: ''
  }));
  const hydrated = await hydrateChaptersFromCache(normalized);
  state.chapters = hydrated;
  state.lastRemovedChaptersSnapshot = null;
  state.volumeFilter = null;
  state.lastClickedIdx = -1;
  state.lastClickedChapState = null;
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = null;

  if (suggestedSelector && state.options.smartAutoFillSelectors !== false && state.options.extractionMode !== 'manual') {
    if ($('opt-list-selector')) $('opt-list-selector').value = suggestedSelector;
    readOptionsFromUi();
  }

  const vols = getVolumeGroups().length;
  applyResolvedPackMode(vols);

  syncMetadataToUi();
  populateRangeSelects();
  renderAllChapterViews();

  if (!silent) {
    appendLog(`[SMART] Lista aplicada (${sourceLabel || 'assistente'}): ${hydrated.length} capítulo(s) em ${vols} volume(s).`, 'info');
    showBanner(t('smartChaptersAppliedMsg', { count: hydrated.length }), hydrated.length > 0 ? 'success' : 'info');
  }
}

export async function handleSmartLoadRss(feed) {
  if (!feed?.url) return;
  const indexUrl = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
  try {
    const safeFeedUrl = assertSafeHttpUrl(feed.url);
    const res = await fetch(safeFeedUrl, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const xmlText = decodeHtmlBytes(bytes, res.headers);
    const parsed = parseRssAtomFeed(xmlText, safeFeedUrl, indexUrl);
    if (!parsed.chapters.length) {
      showBanner(t('smartRssEmptyMsg'), 'info');
      return;
    }
    state.smartDiagnostics = {
      ...(state.smartDiagnostics || {}),
      confidence: parsed.matchesCurrentPath ? 'high' : 'ambiguous',
      reason: 'rss_feed_preview',
      pendingRssPreview: {
        feedTitle: parsed.feedTitle || feed.title,
        matchesCurrentPath: parsed.matchesCurrentPath,
        chapters: parsed.chapters
      }
    };
    actionHooks.renderSmartAssistant?.();
  } catch (err) {
    showBanner(t('smartRssErrorMsg', { error: err.message }), 'error');
  }
}

export async function handleSmartStartNextCrawl(startUrlOverride = '') {
  if (state.smartCrawlAbort) return;
  const resolvedStartUrl = (startUrlOverride || $('starting-url')?.value || state.metadata.startingUrl || '').trim();
  if (!resolvedStartUrl) return;

  readOptionsFromUi();
  const controller = new AbortController();
  state.smartCrawlAbort = controller;
  actionHooks.renderSmartAssistant?.();

  const progressCb = ({ count, title }) => {
    const liveEl = $('smart-crawl-live-msg');
    if (liveEl) {
      liveEl.textContent = t('smartCrawlLiveProgress', { count, title });
    }
  };

  try {
    const useTab = Boolean(state.options.renderWithTab || state.seriesRequiresTab);
    let startDoc = state.pageDomCache.get(resolvedStartUrl);
    if (!startDoc) {
      startDoc = await fetchDocumentWithOptions(resolvedStartUrl, { renderWithTab: useTab, onLog: appendLog }, controller.signal);
    }
    const chapters = await genericHtmlParser.crawlConfirmedNextChapters(
      startDoc,
      resolvedStartUrl,
      {
        ...state.options,
        renderWithTab: useTab,
        pageDomCache: state.pageDomCache,
        onLog: appendLog,
        onCrawlProgress: progressCb
      },
      controller.signal
    );
    state.smartCrawlAbort = null;
    if (chapters.length > 0) {
      state.smartDiagnostics = {
        ...(state.smartDiagnostics || {}),
        confidence: 'high',
        reason: 'next_crawl_complete',
        nextCandidate: null
      };
      state.smartAssistantOpen = false;
      await applySmartChaptersList(chapters, { sourceLabel: 'next-crawl' });
    }
    actionHooks.renderSmartAssistant?.();
  } catch (err) {
    state.smartCrawlAbort = null;
    actionHooks.renderSmartAssistant?.();
    if (err?.name !== 'AbortError') {
      showBanner(t('msgLoadError', { error: err.message }), 'error');
    }
  }
}

export function handleSmartStopNextCrawl() {
  if (!state.smartCrawlAbort) return;
  state.smartCrawlAbort.abort();
  state.smartCrawlAbort = null;
  actionHooks.renderSmartAssistant?.();
  appendLog('[SMART] Coleta pelo botão "Próximo" interrompida pelo usuário.', 'info');
}

export async function handleSmartInferFromSeed() {
  const indexUrl = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
  let firstUrl = ($('smart-first-url')?.value || $('opt-first-chapter-url')?.value || '').trim();
  const secondUrl = ($('smart-second-url')?.value || $('opt-second-chapter-url')?.value || '').trim();
  const lastUrlInput = ($('smart-last-url')?.value || '').trim();
  if (
    (!firstUrl || !/^https?:\/\//i.test(firstUrl)) &&
    lastUrlInput &&
    /^https?:\/\//i.test(lastUrlInput) &&
    state.chapters?.[0]?.url
  ) {
    firstUrl = state.chapters[0].url;
    if ($('smart-first-url')) $('smart-first-url').value = firstUrl;
  }

  if (!firstUrl || !/^https?:\/\//i.test(firstUrl)) {
    showBanner(t('smartNeedFirstUrlMsg'), 'error');
    actionHooks.updateSmartSeedUi?.();
    $('smart-first-url')?.focus?.();
    return;
  }
  if (!indexUrl || !/^https?:\/\//i.test(indexUrl)) {
    showBanner(t('smartNeedIndexUrlMsg'), 'error');
    return;
  }

  if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = firstUrl;
  if ($('opt-second-chapter-url')) $('opt-second-chapter-url').value = secondUrl;
  readOptionsFromUi();
  actionHooks.updateSmartSeedUi?.();

  const btn = $('btn-smart-infer');
  if (btn) btn.disabled = true;

  try {
    const useTab = Boolean(state.options.renderWithTab || state.seriesRequiresTab);
    let indexDoc = state.pageDomCache.get(indexUrl);
    if (!indexDoc) {
      indexDoc = await fetchDocumentWithOptions(indexUrl, { renderWithTab: useTab, onLog: appendLog });
      state.pageDomCache.set(indexUrl, indexDoc);
    }

    const resolveOnDoc = (doc) => {
      const linkSeed = inferChaptersFromSeed(doc, indexUrl, firstUrl, secondUrl);
      if (linkSeed.found && linkSeed.chapters.length >= 2) return linkSeed;
      return inferChaptersFromNonLinkRowsAndSeed(doc, firstUrl);
    };

    let seedRes = resolveOnDoc(indexDoc);

    // Retry once via rendered SPA tab if static index HTML doesn't contain the chapters yet
    if ((!seedRes.found || seedRes.chapters.length < 2) && !useTab && canUseTabScripting()) {
      try {
        const spaDoc = await fetchDocumentWithOptions(indexUrl, { renderWithTab: true, onLog: appendLog });
        const spaSeed = resolveOnDoc(spaDoc);
        if (spaSeed.found && spaSeed.chapters.length >= 2) {
          indexDoc = spaDoc;
          seedRes = spaSeed;
          state.seriesRequiresTab = true;
          state.pageDomCache.set(indexUrl, spaDoc);
        }
      } catch {
        // Keep static result if tab capture is unavailable
      }
    }

    if (seedRes.found && seedRes.chapters.length >= 2) {
      const lastUrl = ($('smart-last-url')?.value || '').trim();
      if (lastUrl && /^https?:\/\//i.test(lastUrl)) {
        const ranged = generateNumericUrlRange(firstUrl, lastUrl, 2000);
        if (ranged.valid && ranged.chapters.length > seedRes.chapters.length) {
          state.smartAssistantOpen = false;
          await applySmartChaptersList(ranged.chapters, { sourceLabel: 'numeric-range' });
          actionHooks.renderSmartAssistant?.();
          return;
        }
      }
      state.smartDiagnostics = {
        ...(state.smartDiagnostics || {}),
        confidence: seedRes.confidence,
        reason: seedRes.strategy,
        suggestedSelector: seedRes.selector || '',
        nextCandidate: null,
        candidates: [
          {
            id: 'seed_inferred',
            source: seedRes.strategy,
            label: seedRes.selector || 'Seed URL',
            selector: seedRes.selector || '',
            count: seedRes.chapters.length,
            sampleTitles: seedRes.sampleTitles,
            chapters: seedRes.chapters
          }
        ]
      };
      if (seedRes.confidence === 'high' && state.options.extractionMode !== 'assisted') {
        state.smartAssistantOpen = false;
      }
      await applySmartChaptersList(seedRes.chapters, {
        sourceLabel: seedRes.strategy,
        suggestedSelector: seedRes.selector
      });
      actionHooks.renderSmartAssistant?.();
      return;
    }

    const fallbackLastUrl = ($('smart-last-url')?.value || '').trim();
    if (fallbackLastUrl && /^https?:\/\//i.test(fallbackLastUrl)) {
      const ranged = generateNumericUrlRange(firstUrl, fallbackLastUrl, 2000);
      if (ranged.valid && ranged.chapters.length >= 2) {
        state.smartAssistantOpen = false;
        await applySmartChaptersList(ranged.chapters, { sourceLabel: 'numeric-range' });
        actionHooks.renderSmartAssistant?.();
        return;
      }
    }

    // Seed was NOT on the index page: inspect the 1st chapter itself for <select> or "Next"
    let ch1Doc =
      state.pageDomCache.get(firstUrl) ||
      (await fetchDocumentWithOptions(firstUrl, { renderWithTab: useTab, onLog: appendLog }));
    state.pageDomCache.set(firstUrl, ch1Doc);

    let selectCands = extractSelectChapters(ch1Doc, firstUrl);
    if (selectCands.length > 0 && selectCands[0].chapters.length >= 2) {
      await applySmartChaptersList(selectCands[0].chapters, { sourceLabel: 'chapter-select' });
      state.smartAssistantOpen = false;
      actionHooks.renderSmartAssistant?.();
      return;
    }

    const baseOrigin = new URL(firstUrl).origin;
    let nextCand = findNextChapterCandidate(ch1Doc, firstUrl, baseOrigin, state.options.customNextSelector || '');

    if (!nextCand && !useTab && canUseTabScripting()) {
      try {
        const spaCh1 = await fetchDocumentWithOptions(firstUrl, { renderWithTab: true, onLog: appendLog });
        state.pageDomCache.set(firstUrl, spaCh1);
        selectCands = extractSelectChapters(spaCh1, firstUrl);
        if (selectCands.length > 0 && selectCands[0].chapters.length >= 2) {
          state.seriesRequiresTab = true;
          await applySmartChaptersList(selectCands[0].chapters, { sourceLabel: 'chapter-select' });
          state.smartAssistantOpen = false;
          actionHooks.renderSmartAssistant?.();
          return;
        }
        nextCand = findNextChapterCandidate(spaCh1, firstUrl, baseOrigin, state.options.customNextSelector || '');
        if (nextCand) {
          ch1Doc = spaCh1;
          state.seriesRequiresTab = true;
        }
      } catch {
        // Keep static chapter result
      }
    }

    const indexNonLink = detectNonLinkChapterRows(indexDoc);
    if (nextCand && indexNonLink.found && indexNonLink.maxNum >= 3) {
      const twoStep = generateNumericUrlRange(firstUrl, nextCand.url, 3);
      if (twoStep.valid && twoStep.chapters.length === 2) {
        const stepDiff = Number(twoStep.chapters[1].numText) - Number(twoStep.chapters[0].numText);
        if (stepDiff === 1 && Number(twoStep.chapters[0].numText) < indexNonLink.maxNum) {
          const firstStepUrl = twoStep.chapters[0].url;
          const firstNumTok = twoStep.chapters[0].numText;
          const idxTok = firstStepUrl.lastIndexOf(firstNumTok);
          if (idxTok >= 0) {
            const suffixLen = firstStepUrl.length - idxTok - firstNumTok.length;
            const maxUrl = `${firstStepUrl.slice(0, idxTok)}${indexNonLink.maxNum}${suffixLen > 0 ? firstStepUrl.slice(idxTok + firstNumTok.length) : ''}`;
            const ranged = generateNumericUrlRange(firstUrl, maxUrl, 2000);
            if (ranged.valid && ranged.chapters.length >= 2) {
              state.smartAssistantOpen = false;
              await applySmartChaptersList(ranged.chapters, { sourceLabel: 'nonlink-next-range' });
              actionHooks.renderSmartAssistant?.();
              return;
            }
          }
        }
      }
    }

    if (nextCand) {
      const verif = await verifyNextChapterCandidate(
        ch1Doc,
        firstUrl,
        nextCand,
        { ...state.options, renderWithTab: useTab || state.seriesRequiresTab, pageDomCache: state.pageDomCache, onLog: appendLog }
      );
      const { nextDoc: _unused, ...cleanVerif } = verif;
      state.smartDiagnostics = {
        ...(state.smartDiagnostics || {}),
        confidence: 'ambiguous',
        reason: 'next_link_confirmation',
        seedStartUrl: firstUrl,
        nextCandidate: cleanVerif
      };
      actionHooks.renderSmartAssistant?.();
      showBanner(t('smartSeedFoundNextMsg'), 'info');
      return;
    }

    showBanner(t('smartSeedNotFoundMsg'), 'warn');
  } catch (err) {
    showBanner(t('msgLoadError', { error: err.message }), 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function handleSmartGenerateRange() {
  const firstUrl = ($('smart-first-url')?.value || $('opt-first-chapter-url')?.value || '').trim();
  const lastUrl = ($('smart-last-url')?.value || '').trim();
  const res = generateNumericUrlRange(firstUrl, lastUrl);
  if (!res.valid) {
    showBanner(t('smartRangeInvalidMsg'), 'error');
    return;
  }
  await applySmartChaptersList(res.chapters, { sourceLabel: 'numeric-range' });
  state.smartAssistantOpen = false;
  actionHooks.renderSmartAssistant?.();
}

export async function handleSmartToggleOpenTabsPicker() {
  const sel = $('smart-open-tabs-select');
  if (!sel) return;
  if (!sel.classList.contains('hidden')) {
    sel.classList.add('hidden');
    return;
  }
  if (!chrome?.tabs?.query) {
    showBanner(t('msgPickerNoTab'), 'error');
    return;
  }
  try {
    const tabs = await chrome.tabs.query({});
    const currentIndex = normalizeRuleDomain($('starting-url')?.value || '');
    const httpTabs = tabs
      .filter((tb) => /^https?:\/\//i.test(tb.url || ''))
      .sort((a, b) => {
        const sameA = currentIndex && normalizeRuleDomain(a.url) === currentIndex ? 0 : 1;
        const sameB = currentIndex && normalizeRuleDomain(b.url) === currentIndex ? 0 : 1;
        return sameA - sameB;
      });
    if (httpTabs.length === 0) {
      showBanner(t('msgPickerNoTab'), 'error');
      return;
    }
    const placeholderOpt = document.createElement('option');
    placeholderOpt.value = '';
    placeholderOpt.textContent = t('smartPickOpenTabPlaceholder');
    const opts = [placeholderOpt];
    for (const tb of httpTabs) {
      const opt = document.createElement('option');
      opt.value = tb.url;
      const title = tb.title ? `${tb.title.slice(0, 60)} — ` : '';
      opt.textContent = `${title}${tb.url}`;
      opts.push(opt);
    }
    sel.replaceChildren(...opts);
    sel.classList.remove('hidden');
    sel.focus();
  } catch (err) {
    showBanner(err?.message || t('msgPickerNoTab'), 'error');
  }
}
