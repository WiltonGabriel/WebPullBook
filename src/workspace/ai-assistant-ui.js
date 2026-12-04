/**
 * Optional AI Assistant panel, privacy disclaimer modal, paginated suggestion preview modal,
 * inline notices, and plan application UI.
 */
import { AI_PROVIDERS, analyzePageWithAi, fetchDocumentWithOptions } from '../core/parser-engine.js';
import { handleSaveDomainRule } from './domain-rules-ui.js';
import { appendLog, showBanner } from './logger.js';
import { readOptionsFromUi, saveOptions } from './options-storage.js';
import { openReportIssueModal } from './report-issue-ui.js';
import { $, state, switchTab, t } from './state.js';

const AI_PREVIEW_PAGE_SIZE = 25;

let pendingAiDisclaimerCallback = null;
let aiPreviewPage = 1;
let aiPreviewFilter = '';
let assistantHooks = {
  applySmartChaptersList: null,
  handleSmartStartNextCrawl: null,
  buildPollActionCard: null,
  renderSmartAssistant: null
};

export function registerAiAssistantHooks(hooks = {}) {
  assistantHooks = { ...assistantHooks, ...hooks };
}

function closeDialogClean(dialog, value = 'cancel') {
  if (!dialog) return;
  if (dialog.open && typeof dialog.close === 'function') {
    dialog.close(value);
  } else {
    dialog.removeAttribute?.('open');
  }
  dialog.returnValue = '';
}

function hasSavableAiSelectors(plan) {
  return Boolean(
    plan?.listSelector || plan?.contentSelector || plan?.excludeSelector || plan?.nextSelector
  );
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

export function renderAiPreviewModal() {
  const aiRes = state.aiResult;
  const listEl = $('ai-preview-list');
  if (!aiRes?.ok || !listEl) return;

  const chapters = aiRes.validation?.chapters || [];
  const plan = aiRes.plan || {};

  const summaryEl = $('ai-preview-summary');
  if (summaryEl) {
    const parts = [t('aiPreviewSummaryText', { count: chapters.length, strategy: plan.strategy || 'css_links' })];
    if ((aiRes.validation?.filteredNoiseCount || 0) > 0) {
      parts.push(t('aiPreviewFilteredNote', { count: aiRes.validation.filteredNoiseCount }));
    }
    if (aiRes.validation?.reorderedToAscending) {
      parts.push(t('aiPreviewReorderedNote'));
    }
    summaryEl.textContent = parts.join(' ');
  }

  const selWrap = $('ai-preview-selectors');
  if (selWrap) {
    const pills = [];
    for (const [label, val] of [
      ['list', plan.listSelector],
      ['content', plan.contentSelector],
      ['exclude', plan.excludeSelector],
      ['next', plan.nextSelector],
      ['tab', plan.requiresTabRender ? 'SPA' : '']
    ]) {
      if (!val) continue;
      const chip = document.createElement('span');
      chip.className = 'pill muted';
      chip.textContent = `${label}: ${val}`;
      pills.push(chip);
    }
    selWrap.replaceChildren(...pills);
    selWrap.classList.toggle('hidden', pills.length === 0);
  }

  const query = aiPreviewFilter.trim().toLowerCase();
  const indexed = chapters.map((ch, idx) => ({ origNum: idx + 1, ch }));
  const filtered = query
    ? indexed.filter(
        ({ ch }) =>
          (ch.displayTitle || '').toLowerCase().includes(query) ||
          (ch.url || '').toLowerCase().includes(query)
      )
    : indexed;

  const totalPages = Math.max(1, Math.ceil(filtered.length / AI_PREVIEW_PAGE_SIZE));
  aiPreviewPage = Math.max(1, Math.min(totalPages, aiPreviewPage));
  const startIdx = (aiPreviewPage - 1) * AI_PREVIEW_PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + AI_PREVIEW_PAGE_SIZE);

  if (pageItems.length === 0) {
    const emptyLi = document.createElement('li');
    emptyLi.className = 'muted sm';
    emptyLi.textContent = t('aiPreviewEmptyFilter');
    listEl.replaceChildren(emptyLi);
  } else {
    const frag = document.createDocumentFragment();
    for (const { origNum, ch } of pageItems) {
      const li = document.createElement('li');
      li.className = 'ai-preview-item';

      const numSpan = document.createElement('span');
      numSpan.className = 'ai-preview-num';
      numSpan.textContent = `#${origNum}`;

      const main = document.createElement('div');
      main.className = 'ai-preview-main';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'ai-preview-title';
      titleSpan.textContent = ch.displayTitle || ch.titleText || ch.url;

      const urlSpan = document.createElement('span');
      urlSpan.className = 'ai-preview-url';
      urlSpan.textContent = ch.url || '';

      main.append(titleSpan, urlSpan);
      li.append(numSpan, main);
      frag.appendChild(li);
    }
    listEl.replaceChildren(frag);
  }

  const pageInfo = $('ai-preview-page-info');
  if (pageInfo) {
    const startDisplay = filtered.length === 0 ? 0 : startIdx + 1;
    const endDisplay = startIdx + pageItems.length;
    pageInfo.textContent = t('aiPreviewPageInfo', {
      page: aiPreviewPage,
      totalPages,
      start: startDisplay,
      end: endDisplay,
      total: filtered.length
    });
  }

  const prevBtn = $('btn-ai-preview-prev');
  const nextBtn = $('btn-ai-preview-next');
  if (prevBtn) prevBtn.disabled = aiPreviewPage <= 1;
  if (nextBtn) nextBtn.disabled = aiPreviewPage >= totalPages;

  const pageSel = $('ai-preview-page-select');
  if (pageSel) {
    const opts = [];
    for (let p = 1; p <= totalPages; p++) {
      const opt = document.createElement('option');
      opt.value = String(p);
      opt.textContent = String(p);
      opts.push(opt);
    }
    pageSel.replaceChildren(...opts);
    pageSel.value = String(aiPreviewPage);
    pageSel.disabled = totalPages <= 1;
  }

  const saveRuleBtn = $('btn-ai-preview-apply-save');
  if (saveRuleBtn) {
    saveRuleBtn.classList.toggle('hidden', !hasSavableAiSelectors(plan));
  }
  const explainEl = $('ai-preview-apply-explain');
  if (explainEl) {
    explainEl.textContent = hasSavableAiSelectors(plan)
      ? t('aiApplyButtonsExplain')
      : t('aiApplyOnceOnlyExplain');
  }
}

export function openAiPreviewModal() {
  const dialog = $('ai-preview-modal');
  if (!dialog || !state.aiResult?.ok) return;
  aiPreviewPage = 1;
  aiPreviewFilter = '';
  if ($('ai-preview-filter')) $('ai-preview-filter').value = '';
  renderAiPreviewModal();
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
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
  if (chapters.length > 0 && assistantHooks.applySmartChaptersList) {
    await assistantHooks.applySmartChaptersList(chapters, {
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
  if (plan.strategy === 'next_crawl' && chapters.length <= 1 && assistantHooks.handleSmartStartNextCrawl) {
    await assistantHooks.handleSmartStartNextCrawl(plan.firstChapterUrl || '');
    return;
  }
  if (state.options.extractionMode !== 'assisted') {
    state.smartAssistantOpen = false;
  }
  state.aiAssistantOpen = false;
  assistantHooks.renderSmartAssistant?.();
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
    assistantHooks.renderSmartAssistant?.();
    showSmartAiNotice(t('aiNotEnabledMsg'), { showSettingsBtn: true, isError: false });
    return;
  }

  const providerId = state.options.aiProvider || 'gemini';
  const providerCfg = AI_PROVIDERS[providerId] || AI_PROVIDERS.gemini;
  if (providerCfg.requiresKey && !String(state.options.aiApiKey || '').trim()) {
    state.aiAssistantOpen = true;
    assistantHooks.renderSmartAssistant?.();
    showSmartAiNotice(t('aiMissingKeyMsg'), { showSettingsBtn: true, isError: false });
    return;
  }

  const startingUrl = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
  if (!startingUrl) {
    state.aiAssistantOpen = true;
    assistantHooks.renderSmartAssistant?.();
    showSmartAiNotice(t('smartNeedIndexUrlMsg'), { showSettingsBtn: false, isError: true });
    return;
  }

  state.aiRunning = true;
  state.aiResult = null;
  state.aiAssistantOpen = true;
  assistantHooks.renderSmartAssistant?.();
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
      userHint: $('smart-ai-hint')?.value || '',
      existingExtraction: {
        parserId: state.activeParser?.id || 'generic-html',
        parserName: state.activeParser?.name || 'Universal Smart Extractor',
        isDedicatedParser: Boolean(state.activeParser?.id && state.activeParser.id !== 'generic-html'),
        chapterCount: state.chapters?.length || 0
      }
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
    assistantHooks.renderSmartAssistant?.();
  }
}

export function renderAiAssistantCard() {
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
  const buildCard = assistantHooks.buildPollActionCard;
  if (!buildCard) return;

  let resultCard;
  if (aiRes.ok) {
    const badges = [];
    if (aiRes.validation?.contentChars > 0) badges.push(`~${aiRes.validation.contentChars} chars`);
    if (aiRes.plan?.requiresTabRender) badges.push('SPA / Tab');
    if (aiRes.validation?.reorderedToAscending) badges.push(t('aiBadgeOrderFixed'));
    if ((aiRes.validation?.filteredNoiseCount || 0) > 0) {
      badges.push(t('aiBadgeNoiseFiltered', { count: aiRes.validation.filteredNoiseCount }));
    }

    const chs = aiRes.validation?.chapters || [];
    const samplePreview =
      chs.length <= 4
        ? chs.map((c, i) => `#${i + 1} ${c.displayTitle}`)
        : [
            `#1 ${chs[0].displayTitle}`,
            `#2 ${chs[1].displayTitle}`,
            '...',
            `#${chs.length} ${chs[chs.length - 1].displayTitle}`
          ];

    const dedicatedNote =
      state.activeParser?.id && state.activeParser.id !== 'generic-html' && state.chapters.length > 0
        ? t('aiDedicatedParserNote', { parser: state.activeParser.name, count: state.chapters.length })
        : '';
    const descText = [dedicatedNote, aiRes.plan.explanation || aiRes.plan.listSelector || '']
      .filter(Boolean)
      .join(' — ');

    const savable = hasSavableAiSelectors(aiRes.plan);
    const aiButtons = [];
    if (savable) {
      aiButtons.push({
        className: 'btn primary sm',
        label: t('btnSmartApplyAiSaveRule'),
        title: t('tooltipApplyAiSaveRule'),
        onClick: () => applyAiPlanToWorkspace(aiRes, { saveRule: true })
      });
    }
    aiButtons.push({
      className: savable ? 'btn secondary sm' : 'btn primary sm',
      label: t('btnSmartApplyAiOnce'),
      title: t('tooltipApplyAiOnce'),
      onClick: () => applyAiPlanToWorkspace(aiRes, { saveRule: false })
    });
    if (chs.length > 0) {
      aiButtons.push({
        id: 'btn-smart-ai-view-more',
        className: 'btn ghost sm',
        label: t('btnSmartAiViewMore', { count: chs.length }),
        onClick: openAiPreviewModal
      });
    }
    resultCard = buildCard({
      titleText: t('aiResultReadyTitle', {
        count: chs.length,
        strategy: aiRes.plan.strategy
      }),
      descText,
      samples: samplePreview,
      badges,
      buttons: aiButtons,
      footerHint: savable ? t('aiApplyButtonsExplain') : t('aiApplyOnceOnlyExplain')
    });
  } else {
    const reasonParts = [
      aiRes.plan?.unsupportedReason,
      aiRes.plan?.explanation,
      ...(aiRes.validation?.errors || [])
    ].filter(Boolean);
    resultCard = buildCard({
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

export function wireAiAssistantEvents() {
  $('btn-toggle-ai-assistant')?.addEventListener('click', () => {
    state.aiAssistantOpen = !state.aiAssistantOpen;
    assistantHooks.renderSmartAssistant?.();
  });

  $('btn-close-ai-assistant')?.addEventListener('click', () => {
    state.aiAssistantOpen = false;
    assistantHooks.renderSmartAssistant?.();
  });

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
  $('smart-ai-hint')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSmartAnalyzeWithAi();
    }
  });
  $('btn-confirm-ai-disclaimer')?.addEventListener('click', async () => {
    const dialog = $('ai-disclaimer-modal');
    state.options.aiConsentAccepted = true;
    await saveOptions();
    closeDialogClean(dialog, 'confirm');
    const cb = pendingAiDisclaimerCallback;
    pendingAiDisclaimerCallback = null;
    if (cb) cb();
  });

  $('ai-preview-filter')?.addEventListener('input', (e) => {
    aiPreviewFilter = e.target.value || '';
    aiPreviewPage = 1;
    renderAiPreviewModal();
  });
  $('btn-ai-preview-prev')?.addEventListener('click', () => {
    if (aiPreviewPage > 1) {
      aiPreviewPage -= 1;
      renderAiPreviewModal();
    }
  });
  $('btn-ai-preview-next')?.addEventListener('click', () => {
    aiPreviewPage += 1;
    renderAiPreviewModal();
  });
  $('ai-preview-page-select')?.addEventListener('change', (e) => {
    const picked = parseInt(e.target.value, 10);
    if (Number.isFinite(picked) && picked >= 1) {
      aiPreviewPage = picked;
      renderAiPreviewModal();
    }
  });
  $('btn-ai-preview-apply-once')?.addEventListener('click', async () => {
    const res = state.aiResult;
    closeDialogClean($('ai-preview-modal'), 'confirm');
    if (res?.ok) await applyAiPlanToWorkspace(res, { saveRule: false });
  });
  $('btn-ai-preview-apply-save')?.addEventListener('click', async () => {
    const res = state.aiResult;
    closeDialogClean($('ai-preview-modal'), 'confirm');
    if (res?.ok) await applyAiPlanToWorkspace(res, { saveRule: true });
  });
}
