import {
  AI_PROVIDERS,
  analyzePageWithAi,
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
} from '../core/parser-engine.js';
import { genericHtmlParser } from '../parsers/generic-html.js';
import { $, normalizeRuleDomain, state, switchTab, t } from './state.js';
import { appendLog, showBanner } from './logger.js';
import { readOptionsFromUi, saveOptions, syncMetadataToUi } from './options-storage.js';
import { handleSaveDomainRule } from './domain-rules-ui.js';
import { getVolumeGroups, hydrateChaptersFromCache, populateRangeSelects, renderAllChapterViews } from './chapters-ui.js';
import { handleTestSelectors } from './series-loader.js';

const REPO_ISSUE_BASE = 'https://github.com/WiltonGabriel/WebPullBook/issues/new';
let pendingAiDisclaimerCallback = null;

export function shouldAutoOpenSmartAssistant(diag, chapters = []) {
  if (!diag || typeof diag !== 'object') return false;
  if (chapters.length === 0) return true;
  if (diag.extractionMode === 'assisted') return true;
  if (chapters.length <= 1 && (diag.hiddenTabHint || (diag.confidence === 'none' && (diag.proseChars ?? 0) < 1200))) {
    return true;
  }
  if (diag.reason === 'next_link_confirmation' && state.options.smartConfirmNext !== false) return true;
  if (diag.confidence === 'ambiguous' && state.options.smartAskAmbiguous !== false) return true;
  return false;
}

export function resolveReportAutoPrefill({ indexUrl = '', chapterUrl = '' } = {}) {
  const startingUrl = (String(indexUrl || '').trim() || $('starting-url')?.value || state.metadata.startingUrl || '').trim();
  const domain = normalizeRuleDomain(startingUrl);
  const nonIndexChapter = state.chapters?.find((c) => c?.url && c.url !== startingUrl)?.url || '';
  const firstChap = (
    String(chapterUrl || '').trim() ||
    $('smart-first-url')?.value ||
    $('opt-first-chapter-url')?.value ||
    state.options.smartFirstChapterUrl ||
    state.smartDiagnostics?.autoSeedUrl ||
    state.aiResult?.plan?.firstChapterUrl ||
    nonIndexChapter ||
    state.chapters?.[0]?.url ||
    ''
  ).trim();
  const parserId = state.activeParser?.id || state.options.parserId || 'auto';
  const requestType =
    parserId !== 'generic-html' && parserId !== 'auto'
      ? 'Fix broken existing parser'
      : 'New dedicated site parser';
  return { startingUrl, domain, firstChap, parserId, requestType };
}

export function buildGitHubParserIssueUrl({ includeUrl = true, indexUrl = '', chapterUrl = '' } = {}) {
  const params = new URLSearchParams();
  params.set('template', '04_parser_support.yml');
  const { startingUrl, domain, firstChap, parserId, requestType } = resolveReportAutoPrefill({
    indexUrl,
    chapterUrl
  });
  const chapCount = state.chapters?.length || 0;
  const hasPartial = chapCount > 0;
  const genericTest =
    !startingUrl || (parserId !== 'generic-html' && parserId !== 'auto' && !state.smartDiagnostics)
      ? 'No'
      : hasPartial
        ? 'Yes - works partially'
        : 'Yes - failed completely';
  params.set('request_type', requestType);
  params.set('generic_test', genericTest);

  if (includeUrl && domain) {
    params.set('title', `[Parser]: ${domain}`);
    params.set('site_name', domain);
  }
  if (includeUrl && /^https?:\/\//i.test(startingUrl)) {
    params.set('index_url', startingUrl);
  }
  if (includeUrl && /^https?:\/\//i.test(firstChap)) {
    params.set('chapter_url', firstChap);
  }

  const extVer = typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : '';
  const diag = state.smartDiagnostics || {};
  const failedCount = (state.chapters || []).filter((c) => c.status === 'error').length;
  const selectorSummary = [
    state.options.customListSelector ? `list=${state.options.customListSelector}` : '',
    state.options.customContentSelector ? `content=${state.options.customContentSelector}` : '',
    state.options.customExcludeSelector ? `exclude=${state.options.customExcludeSelector}` : '',
    state.options.customNextSelector ? `next=${state.options.customNextSelector}` : ''
  ]
    .filter(Boolean)
    .join(', ');

  const aiPlan = state.aiResult?.plan || null;
  const aiNote = aiPlan ? (aiPlan.issueSummary || aiPlan.unsupportedReason || '') : '';
  const aiDigestUrl = state.aiResult?.digest?.index?.url || '';
  const aiMatchesSite = !aiDigestUrl || !domain || normalizeRuleDomain(aiDigestUrl) === domain;

  params.set(
    'notes',
    [
      `Extension: WebPullBook v${extVer || 'dev'}`,
      `Parser: ${state.activeParser?.name || parserId} (${parserId})`,
      `Extraction mode: ${state.options.extractionMode || 'auto'}`,
      `Chapters detected: ${chapCount}${failedCount > 0 ? ` (${failedCount} failed)` : ''}`,
      state.options.renderWithTab || state.seriesRequiresTab ? 'SPA / Tab render: enabled' : '',
      diag.reason ? `Reason: ${diag.reason}` : '',
      selectorSummary ? `Custom selectors: ${selectorSummary}` : '',
      aiNote && aiMatchesSite ? `AI analysis: ${aiNote}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  );
  return `${REPO_ISSUE_BASE}?${params.toString()}`;
}

export function openAiDisclaimerModal(onAccepted = null) {
  pendingAiDisclaimerCallback = typeof onAccepted === 'function' ? onAccepted : null;
  const dialog = $('ai-disclaimer-modal');
  if (!dialog) {
    state.options.aiConsentAccepted = true;
    saveOptions().catch(() => {});
    if (pendingAiDisclaimerCallback) {
      const cb = pendingAiDisclaimerCallback;
      pendingAiDisclaimerCallback = null;
      cb();
    }
    return;
  }
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

export function updateReportModalPrefillUi() {
  const includeUrl = $('report-include-url') ? $('report-include-url').checked : true;
  const fieldsWrap = $('report-prefill-fields');
  if (fieldsWrap) {
    fieldsWrap.classList.toggle('hidden', !includeUrl);
  }
  const summaryEl = $('report-prefill-summary');
  if (!summaryEl) return;
  const { startingUrl, domain, parserId } = resolveReportAutoPrefill({
    indexUrl: $('report-index-url')?.value || '',
    chapterUrl: $('report-chapter-url')?.value || ''
  });
  if (includeUrl && (domain || startingUrl)) {
    summaryEl.textContent = t('reportPrefillSummary', {
      domain: domain || startingUrl,
      parser: state.activeParser?.name || parserId
    });
  } else {
    summaryEl.textContent = t('reportPrefillEmpty');
  }
}

export function openReportIssueModal() {
  const dialog = $('report-issue-modal');
  if (!dialog) return;
  const { startingUrl, firstChap } = resolveReportAutoPrefill();
  if ($('report-include-url')) {
    $('report-include-url').checked = true;
  }
  if ($('report-index-url')) {
    $('report-index-url').value = startingUrl;
  }
  if ($('report-chapter-url')) {
    $('report-chapter-url').value = firstChap;
  }
  updateReportModalPrefillUi();
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

export function confirmReportIssueRedirect() {
  const dialog = $('report-issue-modal');
  const includeUrl = $('report-include-url') ? $('report-include-url').checked : true;
  const issueUrl = buildGitHubParserIssueUrl({
    includeUrl,
    indexUrl: $('report-index-url')?.value || '',
    chapterUrl: $('report-chapter-url')?.value || ''
  });
  if (dialog?.open) dialog.close('confirm');
  else dialog?.removeAttribute?.('open');

  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    Promise.resolve(chrome.tabs.create({ url: issueUrl })).catch(() => {
      window.open(issueUrl, '_blank', 'noopener,noreferrer');
    });
  } else {
    window.open(issueUrl, '_blank', 'noopener,noreferrer');
  }
}

async function applySmartChaptersList(rawChapters, { sourceLabel = '', suggestedSelector = '', silent = false } = {}) {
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
  const modeRadio = document.querySelector(`input[name="pack-mode"][value="${vols > 1 ? 'by-volume' : 'single'}"]`);
  if (modeRadio) modeRadio.checked = true;

  syncMetadataToUi();
  populateRangeSelects();
  renderAllChapterViews();

  if (!silent) {
    appendLog(`[SMART] Lista aplicada (${sourceLabel || 'assistente'}): ${hydrated.length} capítulo(s) em ${vols} volume(s).`, 'info');
    showBanner(t('smartChaptersAppliedMsg', { count: hydrated.length }), hydrated.length > 0 ? 'success' : 'info');
  }
}

async function handleSmartLoadRss(feed) {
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
    renderSmartAssistant();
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
  renderSmartAssistant();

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
    renderSmartAssistant();
  } catch (err) {
    state.smartCrawlAbort = null;
    renderSmartAssistant();
    if (err?.name !== 'AbortError') {
      showBanner(t('msgLoadError', { error: err.message }), 'error');
    }
  }
}

export function handleSmartStopNextCrawl() {
  if (!state.smartCrawlAbort) return;
  state.smartCrawlAbort.abort();
  state.smartCrawlAbort = null;
  renderSmartAssistant();
  appendLog('[SMART] Coleta pelo botão "Próximo" interrompida pelo usuário.', 'info');
}

export function updateSmartSeedUi() {
  const section = $('smart-seed-section');
  const notice = $('smart-seed-required-notice');
  const firstInput = $('smart-first-url');
  const isSmartActive = state.activeParser?.id === 'generic-html' && !state.metadata?.isMergedTabs;

  if (section) {
    section.classList.toggle('hidden', !isSmartActive);
  }
  if (!isSmartActive) return;

  if (firstInput && firstInput.value !== (state.options.smartFirstChapterUrl || '')) {
    firstInput.value = state.options.smartFirstChapterUrl || '';
  }
  const hasSeed = Boolean((firstInput?.value || state.options.smartFirstChapterUrl || '').trim());
  if (notice) {
    notice.classList.toggle('hidden', hasSeed);
  }
}

export async function handleSmartInferFromSeed() {
  const indexUrl = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
  const firstUrl = ($('smart-first-url')?.value || $('opt-first-chapter-url')?.value || '').trim();
  const secondUrl = ($('smart-second-url')?.value || $('opt-second-chapter-url')?.value || '').trim();

  if (!firstUrl || !/^https?:\/\//i.test(firstUrl)) {
    showBanner(t('smartNeedFirstUrlMsg'), 'error');
    updateSmartSeedUi();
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
  updateSmartSeedUi();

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
      renderSmartAssistant();
      return;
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
      renderSmartAssistant();
      return;
    }

    let baseOrigin = new URL(firstUrl).origin;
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
          renderSmartAssistant();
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
          const suffixLen = twoStep.chapters[0].url.length - twoStep.chapters[0].url.lastIndexOf(twoStep.chapters[0].numText) - twoStep.chapters[0].numText.length;
          const idxTok = twoStep.chapters[0].url.lastIndexOf(twoStep.chapters[0].numText);
          const maxUrl = `${twoStep.chapters[0].url.slice(0, idxTok)}${indexNonLink.maxNum}${suffixLen > 0 ? twoStep.chapters[0].url.slice(idxTok + twoStep.chapters[0].numText.length) : ''}`;
          const ranged = generateNumericUrlRange(firstUrl, maxUrl, 2000);
          if (ranged.valid && ranged.chapters.length >= 2) {
            state.smartAssistantOpen = false;
            await applySmartChaptersList(ranged.chapters, { sourceLabel: 'nonlink-next-range' });
            renderSmartAssistant();
            return;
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
      renderSmartAssistant();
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
  renderSmartAssistant();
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

function buildPollActionCard({ titleText, descText, samples = [], badges = [], buttons = [] }) {
  const card = document.createElement('div');
  card.className = 'smart-poll-card';

  const head = document.createElement('div');
  head.className = 'smart-poll-card-head';
  const strong = document.createElement('strong');
  strong.textContent = titleText;
  head.appendChild(strong);
  for (const bTxt of badges) {
    const badge = document.createElement('span');
    badge.className = 'pill muted';
    badge.textContent = bTxt;
    head.appendChild(badge);
  }
  card.appendChild(head);

  if (descText) {
    const p = document.createElement('p');
    p.className = 'muted sm mt-xs';
    p.textContent = descText;
    card.appendChild(p);
  }

  if (samples.length > 0) {
    const ul = document.createElement('ul');
    ul.className = 'smart-poll-samples';
    for (const sample of samples.slice(0, 3)) {
      const li = document.createElement('li');
      li.textContent = sample;
      ul.appendChild(li);
    }
    card.appendChild(ul);
  }

  if (buttons.length > 0) {
    const row = document.createElement('div');
    row.className = 'row-gap mt-sm';
    for (const cfg of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cfg.className || 'btn secondary sm';
      if (cfg.id) btn.id = cfg.id;
      btn.textContent = cfg.label;
      btn.addEventListener('click', cfg.onClick);
      row.appendChild(btn);
    }
    card.appendChild(row);
  }

  return card;
}

async function applyAiPlanToWorkspace(result, { saveRule = false } = {}) {
  const plan = result?.plan || {};
  if ($('opt-list-selector') && plan.listSelector) $('opt-list-selector').value = plan.listSelector;
  if ($('opt-content-selector') && plan.contentSelector) $('opt-content-selector').value = plan.contentSelector;
  if ($('opt-exclude-selector') && plan.excludeSelector) $('opt-exclude-selector').value = plan.excludeSelector;
  if ($('opt-next-selector') && plan.nextSelector) $('opt-next-selector').value = plan.nextSelector;
  if (plan.requiresTabRender) {
    if ($('opt-render-with-tab')) $('opt-render-with-tab').checked = true;
    state.seriesRequiresTab = true;
  }
  if (plan.firstChapterUrl) {
    if ($('smart-first-url')) $('smart-first-url').value = plan.firstChapterUrl;
    if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = plan.firstChapterUrl;
    state.options.smartFirstChapterUrl = plan.firstChapterUrl;
  }
  readOptionsFromUi();

  const chapters = result?.validation?.chapters || [];
  if (chapters.length > 0) {
    await applySmartChaptersList(chapters, {
      sourceLabel: 'ai-assisted',
      suggestedSelector: plan.listSelector || ''
    });
  }
  state.smartDiagnostics = {
    ...(state.smartDiagnostics || {}),
    confidence: chapters.length > 0 ? 'high' : state.smartDiagnostics?.confidence || 'ambiguous',
    usedStrategy: `ai:${plan.strategy || 'css_links'}`
  };
  if (saveRule) {
    await handleSaveDomainRule();
  }
  if (plan.strategy === 'next_crawl' && chapters.length <= 1) {
    await handleSmartStartNextCrawl(plan.firstChapterUrl || '');
    return;
  }
  if (state.options.extractionMode !== 'assisted') {
    state.smartAssistantOpen = false;
  }
  state.aiAssistantOpen = false;
  renderSmartAssistant();
}

export function hideSmartAiNotice() {
  const box = $('smart-ai-notice');
  if (!box) return;
  box.classList.add('hidden');
  box.classList.remove('is-error');
  const msgEl = $('smart-ai-notice-msg');
  if (msgEl) msgEl.textContent = '';
  const openBtn = $('btn-smart-open-ai-settings');
  if (openBtn) openBtn.classList.add('hidden');
}

export function showSmartAiNotice(msg, { showSettingsBtn = false, isError = false } = {}) {
  const box = $('smart-ai-notice');
  const msgEl = $('smart-ai-notice-msg');
  const openBtn = $('btn-smart-open-ai-settings');
  if (!box || !msgEl) {
    showBanner(msg, isError ? 'error' : 'info');
    return;
  }
  msgEl.textContent = String(msg || '');
  box.classList.toggle('is-error', Boolean(isError));
  if (openBtn) openBtn.classList.toggle('hidden', !showSettingsBtn);
  box.classList.remove('hidden');
}

export async function handleSmartAnalyzeWithAi() {
  if (state.aiRunning) return;
  if (!state.options.aiConsentAccepted) {
    openAiDisclaimerModal(() => handleSmartAnalyzeWithAi());
    return;
  }

  hideSmartAiNotice();
  readOptionsFromUi();
  if (!state.options.aiEnabled) {
    state.aiAssistantOpen = true;
    renderSmartAssistant();
    showSmartAiNotice(t('aiNotEnabledMsg'), { showSettingsBtn: true, isError: false });
    return;
  }

  const providerId = state.options.aiProvider || 'gemini';
  const providerCfg = AI_PROVIDERS[providerId] || AI_PROVIDERS.gemini;
  if (providerCfg.requiresKey && !String(state.options.aiApiKey || '').trim()) {
    state.aiAssistantOpen = true;
    renderSmartAssistant();
    showSmartAiNotice(t('aiMissingKeyMsg'), { showSettingsBtn: true, isError: false });
    return;
  }

  const startingUrl = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
  if (!startingUrl) {
    state.aiAssistantOpen = true;
    renderSmartAssistant();
    showSmartAiNotice(t('smartNeedIndexUrlMsg'), { showSettingsBtn: false, isError: true });
    return;
  }

  state.aiRunning = true;
  state.aiResult = null;
  state.aiAssistantOpen = true;
  renderSmartAssistant();
  appendLog(`[AI] ${t('aiAnalyzingMsg', { provider: providerCfg.label })}`, 'info');

  try {
    const useTab = Boolean(state.options.renderWithTab || state.seriesRequiresTab);
    let indexDoc = state.pageDomCache.get(startingUrl);
    if (!indexDoc) {
      indexDoc = await fetchDocumentWithOptions(startingUrl, { renderWithTab: useTab, onLog: appendLog });
      if (indexDoc) state.pageDomCache.set(startingUrl, indexDoc);
    }

    const firstSeed = (
      $('smart-first-url')?.value ||
      state.options.smartFirstChapterUrl ||
      state.smartDiagnostics?.autoSeedUrl ||
      state.chapters?.[0]?.url ||
      ''
    ).trim();
    let chapterDoc = null;
    if (firstSeed && /^https?:\/\//i.test(firstSeed)) {
      try {
        chapterDoc = state.pageDomCache.get(firstSeed) || null;
        if (!chapterDoc) {
          chapterDoc = await fetchDocumentWithOptions(firstSeed, { renderWithTab: useTab, onLog: appendLog });
          if (chapterDoc) state.pageDomCache.set(firstSeed, chapterDoc);
        }
      } catch {
        chapterDoc = null;
      }
    }

    const res = await analyzePageWithAi({
      provider: providerId,
      apiKey: state.options.aiApiKey,
      baseUrl: state.options.aiBaseUrl,
      model: state.options.aiModel,
      indexDoc,
      indexUrl: startingUrl,
      chapterDoc,
      chapterUrl: firstSeed,
      userHint: $('smart-ai-hint')?.value || ''
    });

    state.aiResult = res;
    if ($('smart-ai-digest-details') && $('smart-ai-digest-preview')) {
      $('smart-ai-digest-details').classList.toggle('hidden', !res?.digest);
      $('smart-ai-digest-preview').textContent = res?.digest ? JSON.stringify(res.digest, null, 2) : '';
    }

    if (res.ok) {
      appendLog(
        `[AI] Plano validado (${res.validation.chapters.length} capítulo(s), estratégia: ${res.plan.strategy}).`,
        'success'
      );
    } else if (res.recommendReport) {
      appendLog(
        `[AI] Análise concluída sem extração viável: ${res.plan?.unsupportedReason || res.validation?.errors?.join('; ')}`,
        'warn'
      );
    }
  } catch (err) {
    appendLog(`[AI] Falha na análise: ${err.message}`, 'error');
    showSmartAiNotice(t('aiAnalyzeErrorMsg', { error: err.message }), { showSettingsBtn: true, isError: true });
  } finally {
    state.aiRunning = false;
    renderSmartAssistant();
  }
}

function renderAiAssistantCard() {
  const aiToggleBtn = $('btn-toggle-ai-assistant');
  if (aiToggleBtn) {
    aiToggleBtn.setAttribute('aria-pressed', String(Boolean(state.aiAssistantOpen)));
  }

  const aiCard = $('ai-assistant-card');
  if (!aiCard) return;
  aiCard.classList.toggle('hidden', !state.aiAssistantOpen);

  const badge = $('ai-assistant-badge');
  if (badge) {
    const providerCfg = AI_PROVIDERS[state.options.aiProvider] || AI_PROVIDERS.gemini;
    badge.textContent = state.aiRunning
      ? t('btnSmartAiAnalyzing')
      : state.options.aiEnabled
        ? providerCfg.label
        : t('aiBadgeDisabled');
  }

  const aiBtn = $('btn-smart-ai-analyze');
  if (aiBtn) {
    aiBtn.disabled = Boolean(state.aiRunning);
    const lbl = aiBtn.querySelector('.wpb-btn-label');
    if (lbl) lbl.textContent = state.aiRunning ? t('btnSmartAiAnalyzing') : t('btnSmartAiAnalyze');
  }
  if ($('smart-ai-digest-details')) {
    $('smart-ai-digest-details').classList.toggle('hidden', !state.aiResult?.digest);
  }

  const aiResultArea = $('ai-result-area');
  if (!aiResultArea) return;
  if (!state.aiResult) {
    aiResultArea.replaceChildren();
    aiResultArea.classList.add('hidden');
    return;
  }

  const aiRes = state.aiResult;
  let resultCard;
  if (aiRes.ok) {
    const badges = [];
    if (aiRes.validation?.contentChars > 0) badges.push(`~${aiRes.validation.contentChars} chars`);
    if (aiRes.plan?.requiresTabRender) badges.push('SPA / Tab');
    const hasSavableSelectors = Boolean(
      aiRes.plan.listSelector ||
        aiRes.plan.contentSelector ||
        aiRes.plan.excludeSelector ||
        aiRes.plan.nextSelector
    );
    const aiButtons = [];
    if (hasSavableSelectors) {
      aiButtons.push({
        className: 'btn primary sm',
        label: t('btnSmartApplyAiSaveRule'),
        onClick: () => applyAiPlanToWorkspace(aiRes, { saveRule: true })
      });
    }
    aiButtons.push({
      className: hasSavableSelectors ? 'btn secondary sm' : 'btn primary sm',
      label: t('btnSmartApplyAiOnce'),
      onClick: () => applyAiPlanToWorkspace(aiRes, { saveRule: false })
    });
    resultCard = buildPollActionCard({
      titleText: t('aiResultReadyTitle', {
        count: aiRes.validation.chapters.length,
        strategy: aiRes.plan.strategy
      }),
      descText: aiRes.plan.explanation || aiRes.plan.listSelector || '',
      samples: aiRes.validation.sampleTitles || [],
      badges,
      buttons: aiButtons
    });
  } else {
    const reasonParts = [
      aiRes.plan?.unsupportedReason,
      aiRes.plan?.explanation,
      ...(aiRes.validation?.errors || [])
    ].filter(Boolean);
    resultCard = buildPollActionCard({
      titleText: t('aiResultUnsupportedTitle'),
      descText: reasonParts.join(' — '),
      buttons: [
        {
          className: 'btn secondary sm',
          label: t('btnSmartReportIssue'),
          onClick: openReportIssueModal
        }
      ]
    });
  }
  aiResultArea.replaceChildren(resultCard);
  aiResultArea.classList.remove('hidden');
}

export function renderSmartAssistant() {
  updateSmartSeedUi();
  renderAiAssistantCard();

  const card = $('smart-assistant-card');
  const toggleBtn = $('btn-toggle-smart-assistant');
  const badge = $('smart-assistant-badge');
  const pollArea = $('smart-poll-area');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', String(Boolean(state.smartAssistantOpen)));
  }
  if (!card || !pollArea) return;

  const diag = state.smartDiagnostics;

  if (!state.smartAssistantOpen) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');

  if ($('smart-second-url') && $('smart-second-url').value !== (state.options.smartSecondChapterUrl || '')) {
    $('smart-second-url').value = state.options.smartSecondChapterUrl || '';
  }

  if (badge) {
    const badgeKey = state.smartCrawlAbort
      ? 'smartBadgeCrawling'
      : diag?.extractionMode === 'manual'
        ? 'smartBadgeManual'
        : diag?.confidence === 'high'
          ? 'smartBadgeHigh'
          : diag?.confidence === 'ambiguous'
            ? 'smartBadgeAmbiguous'
            : 'smartBadgeNeedsHelp';
    badge.textContent = t(badgeKey);
  }

  const blocks = [];

  const crawlBox = $('smart-crawl-live-box');
  if (crawlBox) {
    crawlBox.classList.toggle('hidden', !state.smartCrawlAbort);
    if (state.smartCrawlAbort && $('smart-crawl-live-msg') && !$('smart-crawl-live-msg').textContent) {
      $('smart-crawl-live-msg').textContent = t('smartCrawlStarting');
    }
  }

  if (diag?.nonLinkRows?.count >= 3 && state.chapters.length === 0) {
    blocks.push(
      buildPollActionCard({
        titleText: t('smartJsRowsDetectedTitle', { count: diag.nonLinkRows.count }),
        descText: t('smartJsRowsDetectedDesc'),
        samples: diag.nonLinkRows.sampleTitles || []
      })
    );
  }

  if (diag?.repeatedBoilerplate?.length > 0) {
    const repeated = diag.repeatedBoilerplate;
    blocks.push(
      buildPollActionCard({
        titleText: t('smartBoilerplateTitle', { count: repeated.length }),
        descText: t('smartBoilerplateDesc'),
        samples: repeated.map((item) => item.text),
        buttons: [
          {
            className: 'btn secondary sm',
            label: t('btnSmartAddBoilerplateFilter'),
            onClick: async () => {
              const stripEl = $('opt-strip-regex');
              const existing = (stripEl ? stripEl.value : state.options.customStripPatterns || '')
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean);
              const existingLower = new Set(existing.map((s) => s.toLowerCase()));
              for (const item of repeated) {
                if (!existingLower.has(item.text.toLowerCase())) {
                  existing.push(item.text);
                  existingLower.add(item.text.toLowerCase());
                }
              }
              if (stripEl) stripEl.value = existing.join('\n');
              else state.options.customStripPatterns = existing.join('\n');
              readOptionsFromUi();
              await saveOptions();
              state.chapterCache.clear();
              state.smartDiagnostics = { ...diag, repeatedBoilerplate: [] };
              showBanner(t('msgBoilerplateFilterAdded'), 'success');
              renderSmartAssistant();
            }
          }
        ]
      })
    );
  }

  if (diag?.hiddenTabHint?.label && state.chapters.length <= 1) {
    blocks.push(
      buildPollActionCard({
        titleText: t('smartHiddenTabTitle'),
        descText: t('smartHiddenTabDesc', { label: diag.hiddenTabHint.label })
      })
    );
  }

  if (diag?.nextCandidate?.nextUrl) {
    const nc = diag.nextCandidate;
    const badges = [];
    if (nc.hasReciprocalPrev) badges.push(t('smartBadgeReciprocalPrev'));
    if (nc.hasNextNext) badges.push(t('smartBadgeNextChained'));
    if (nc.sameUrlStructure) badges.push(t('smartBadgeSamePattern'));
    blocks.push(
      buildPollActionCard({
        titleText: t('smartNextPollTitle', { title: nc.nextTitle || nc.label || nc.nextUrl }),
        descText: nc.excerpt ? `"${nc.excerpt}" (${nc.nextUrl})` : nc.nextUrl,
        badges,
        buttons: [
          {
            id: 'btn-smart-follow-next',
            className: 'btn primary sm',
            label: t('btnSmartFollowNext'),
            onClick: () => handleSmartStartNextCrawl(diag.seedStartUrl || '')
          },
          {
            id: 'btn-smart-keep-single',
            className: 'btn secondary sm',
            label: t('btnSmartKeepSingle'),
            onClick: () => {
              state.smartDiagnostics = { ...diag, nextCandidate: null, confidence: 'high' };
              state.smartAssistantOpen = false;
              renderSmartAssistant();
            }
          },
          {
            id: 'btn-smart-pick-next',
            className: 'btn ghost sm',
            label: t('btnSmartPickNextVisual'),
            onClick: () => state.onSmartPickRequested?.('next')
          }
        ]
      })
    );
  }

  if (diag?.pendingRssPreview?.chapters?.length) {
    const rss = diag.pendingRssPreview;
    blocks.push(
      buildPollActionCard({
        titleText: t('smartRssPreviewTitle', { title: rss.feedTitle, count: rss.chapters.length }),
        descText: rss.matchesCurrentPath ? t('smartRssPathMatch') : t('smartRssPathMismatchWarn'),
        samples: rss.chapters.slice(0, 3).map((c) => c.displayTitle),
        buttons: [
          {
            className: 'btn primary sm',
            label: t('btnSmartUseRssChapters', { count: rss.chapters.length }),
            onClick: async () => {
              state.smartDiagnostics = { ...diag, pendingRssPreview: null, confidence: 'high' };
              state.smartAssistantOpen = false;
              await applySmartChaptersList(rss.chapters, { sourceLabel: 'rss-feed' });
              renderSmartAssistant();
            }
          }
        ]
      })
    );
  }

  const showCandidates =
    Array.isArray(diag?.candidates) &&
    diag.candidates.length > 0 &&
    ((diag.confidence === 'ambiguous' && state.options.smartAskAmbiguous !== false) ||
      state.options.extractionMode === 'assisted' ||
      (diag.candidates.length >= 2 && state.options.smartAskAmbiguous !== false));

  if (showCandidates) {
    const promptP = document.createElement('p');
    promptP.className = 'sm mb-xs';
    promptP.textContent = t('smartPollChooseListPrompt');
    blocks.push(promptP);

    diag.candidates.forEach((cand) => {
      blocks.push(
        buildPollActionCard({
          titleText: t('smartCandidateTitle', { count: cand.count, source: cand.label || cand.source }),
          samples: cand.sampleTitles || [],
          buttons: [
            {
              className: 'btn secondary sm',
              label: t('btnSmartUseThisList', { count: cand.count }),
              onClick: async () => {
                state.smartDiagnostics = { ...diag, confidence: 'high', usedStrategy: cand.source };
                state.smartAssistantOpen = false;
                await applySmartChaptersList(cand.chapters, {
                  sourceLabel: cand.source,
                  suggestedSelector: cand.selector
                });
                renderSmartAssistant();
              }
            }
          ]
        })
      );
    });
  }

  if (diag?.rssFeeds?.length && state.chapters.length <= 1 && !diag?.pendingRssPreview) {
    const feed = diag.rssFeeds[0];
    blocks.push(
      buildPollActionCard({
        titleText: t('smartRssFoundTitle', { title: feed.title }),
        descText: feed.url,
        buttons: [
          {
            className: 'btn secondary sm',
            label: t('btnSmartLoadRss'),
            onClick: () => handleSmartLoadRss(feed)
          }
        ]
      })
    );
  }

  pollArea.replaceChildren(...blocks);
  pollArea.classList.toggle('hidden', blocks.length === 0);
}

export function wireSmartAssistantEvents() {
  $('btn-toggle-smart-assistant')?.addEventListener('click', () => {
    state.smartAssistantOpen = !state.smartAssistantOpen;
    renderSmartAssistant();
  });

  $('btn-close-smart-assistant')?.addEventListener('click', () => {
    state.smartAssistantOpen = false;
    renderSmartAssistant();
  });

  $('btn-toggle-ai-assistant')?.addEventListener('click', () => {
    state.aiAssistantOpen = !state.aiAssistantOpen;
    renderSmartAssistant();
  });

  $('btn-close-ai-assistant')?.addEventListener('click', () => {
    state.aiAssistantOpen = false;
    renderSmartAssistant();
  });

  $('smart-first-url')?.addEventListener('input', () => {
    if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = $('smart-first-url').value;
    state.options.smartFirstChapterUrl = $('smart-first-url').value.trim();
    updateSmartSeedUi();
  });
  $('smart-first-url')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSmartInferFromSeed();
    }
  });

  $('smart-second-url')?.addEventListener('input', () => {
    if ($('opt-second-chapter-url')) $('opt-second-chapter-url').value = $('smart-second-url').value;
    state.options.smartSecondChapterUrl = $('smart-second-url').value.trim();
  });

  $('btn-smart-pick-tab')?.addEventListener('click', handleSmartToggleOpenTabsPicker);
  $('smart-open-tabs-select')?.addEventListener('change', () => {
    const sel = $('smart-open-tabs-select');
    const url = sel?.value || '';
    if (!url) return;
    if ($('smart-first-url')) $('smart-first-url').value = url;
    if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = url;
    state.options.smartFirstChapterUrl = url;
    sel.classList.add('hidden');
    updateSmartSeedUi();
  });

  $('btn-smart-infer')?.addEventListener('click', handleSmartInferFromSeed);
  $('btn-smart-stop-crawl')?.addEventListener('click', handleSmartStopNextCrawl);
  $('btn-smart-generate-range')?.addEventListener('click', handleSmartGenerateRange);
  $('btn-smart-visual-assist')?.addEventListener('click', () => state.onSmartPickRequested?.('list'));
  $('btn-smart-ai-analyze')?.addEventListener('click', handleSmartAnalyzeWithAi);
  $('btn-dismiss-smart-ai-notice')?.addEventListener('click', hideSmartAiNotice);
  $('btn-smart-open-ai-settings')?.addEventListener('click', () => {
    hideSmartAiNotice();
    switchTab('advanced');
    const detailsEl = $('ai-settings-details');
    if (detailsEl) detailsEl.setAttribute('open', '');
    $('ai-settings-card')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    const targetInput = $('opt-ai-enabled')?.checked ? $('opt-ai-api-key') : $('opt-ai-enabled');
    if (targetInput && !targetInput.disabled) targetInput.focus?.();
  });
  $('btn-smart-test-selectors')?.addEventListener('click', () =>
    handleTestSelectors({
      resultEl: $('smart-selector-test-result'),
      btn: $('btn-smart-test-selectors'),
      checkBoilerplate: true
    })
  );
  $('smart-ai-hint')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSmartAnalyzeWithAi();
    }
  });
  $('btn-smart-save-rule')?.addEventListener('click', handleSaveDomainRule);
  $('btn-smart-report-issue')?.addEventListener('click', openReportIssueModal);
  $('report-include-url')?.addEventListener('change', updateReportModalPrefillUi);
  $('report-index-url')?.addEventListener('input', updateReportModalPrefillUi);
  $('btn-confirm-report-issue')?.addEventListener('click', confirmReportIssueRedirect);
  $('btn-confirm-ai-disclaimer')?.addEventListener('click', async () => {
    const dialog = $('ai-disclaimer-modal');
    state.options.aiConsentAccepted = true;
    await saveOptions();
    if (dialog?.open) dialog.close('confirm');
    else dialog?.removeAttribute?.('open');
    const cb = pendingAiDisclaimerCallback;
    pendingAiDisclaimerCallback = null;
    if (cb) cb();
  });
}
