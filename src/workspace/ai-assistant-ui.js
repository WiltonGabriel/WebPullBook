/**
 * Optional AI Assistant panel, privacy disclaimer modal, inline notices, and plan application UI.
 */
import { AI_PROVIDERS, analyzePageWithAi, fetchDocumentWithOptions } from '../core/parser-engine.js';
import { handleSaveDomainRule } from './domain-rules-ui.js';
import { appendLog, showBanner } from './logger.js';
import { readOptionsFromUi, saveOptions } from './options-storage.js';
import { openReportIssueModal } from './report-issue-ui.js';
import { $, state, switchTab, t } from './state.js';

let pendingAiDisclaimerCallback = null;
let assistantHooks = {
  applySmartChaptersList: null,
  handleSmartStartNextCrawl: null,
  buildPollActionCard: null,
  renderSmartAssistant: null
};

export function registerAiAssistantHooks(hooks = {}) {
  assistantHooks = { ...assistantHooks, ...hooks };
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
    resultCard = buildCard({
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
    if (dialog?.open) dialog.close('confirm');
    else dialog?.removeAttribute?.('open');
    const cb = pendingAiDisclaimerCallback;
    pendingAiDisclaimerCallback = null;
    if (cb) cb();
  });
}
