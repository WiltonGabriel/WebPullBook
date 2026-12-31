/**
 * Optional AI Assistant panel, privacy disclaimer handling, inline notices,
 * and plan application UI (paginated suggestion modal lives in ai-preview-modal.js).
 */
import {
  AI_PROVIDERS,
  analyzePageWithAi,
  canUseTabScripting,
  fetchDocumentWithOptions,
  fetchRenderedTabDocument,
  findSmartContentRoot,
  formatAiDigestForClipboard,
  isLoadingPlaceholderText,
  normalizeSpaces
} from '../../core/parser-engine.js';
import { handleSaveDomainRule } from '../settings/domain-rules-ui.js';
import { openSettingsCategory, refreshSettingsIndicators } from '../settings/settings-nav-ui.js';
import { appendLog, showBanner } from '../ui/logger.js';
import { readOptionsFromUi, saveOptions, syncMetadataToUi } from '../settings/options-storage.js';
import { $, state, switchTab, t } from '../state.js';
import {
  closeDialogClean,
  hasSavableAiSelectors,
  openAiPreviewModal,
  wireAiPreviewModalEvents
} from './ai-preview-modal.js';
import { openReportIssueModal } from './report-issue-ui.js';

export { openAiPreviewModal };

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
  const nonSelectorListStrategies = new Set([
    'url_template',
    'same_origin_api',
    'nonlink_rows_with_seed',
    'select_dropdown',
    'next_crawl'
  ]);
  if ($('opt-list-selector')) {
    if (plan.listSelector) {
      $('opt-list-selector').value = plan.listSelector;
    } else if (nonSelectorListStrategies.has(plan.strategy)) {
      $('opt-list-selector').value = '';
    }
  }
  if ($('opt-content-selector') && plan.contentSelector) $('opt-content-selector').value = plan.contentSelector;
  if ($('opt-exclude-selector') && plan.excludeSelector) $('opt-exclude-selector').value = plan.excludeSelector;
  if ($('opt-next-selector') && plan.nextSelector) $('opt-next-selector').value = plan.nextSelector;
  if ($('opt-strip-regex') && plan.stripPatterns) $('opt-strip-regex').value = plan.stripPatterns;
  if (plan.requiresTabRender) {
    state.seriesRequiresTab = true;
  }
  if (plan.firstChapterUrl) {
    if ($('smart-first-url')) $('smart-first-url').value = plan.firstChapterUrl;
    if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = plan.firstChapterUrl;
    state.options.smartFirstChapterUrl = plan.firstChapterUrl;
  }
  state.options.customUrlIncludeRegex = plan.urlIncludeRegex || '';
  state.options.customUrlExcludeRegex = plan.urlExcludeRegex || '';
  state.options.customTitleSelector = plan.titleSelector || '';
  state.options.customTitleExcludeSelector = plan.titleExcludeSelector || '';
  state.options.customTitleStripRegex = plan.titleStripRegex || '';
  state.options.customDomSteps = Array.isArray(plan.domSteps) && plan.domSteps.length > 0 ? plan.domSteps : null;
  state.options.customSameOriginApi = plan.sameOriginApi || null;
  state.options.customChapterOrder = ['auto', 'asc', 'desc'].includes(plan.chapterOrder) ? plan.chapterOrder : 'auto';
  state.options.customBookTitleSelector = plan.bookTitleSelector || '';
  state.options.customAuthorSelector = plan.authorSelector || '';
  state.options.customSynopsisSelector = plan.synopsisSelector || '';
  state.options.customChapterTitleSelector = plan.chapterTitleSelector || '';
  readOptionsFromUi();

  const metaOverride = result?.validation?.metadata || {};
  const safeMetaPatch = {};
  if (metaOverride.title && (!state.metadata.title || state.metadata.title === 'WebPullBook')) {
    safeMetaPatch.title = metaOverride.title;
  }
  if (metaOverride.author && (!state.metadata.author || /^<?unknown>?$/i.test(state.metadata.author.trim()))) {
    safeMetaPatch.author = metaOverride.author;
  }
  if (metaOverride.synopsis && !state.metadata.synopsis) {
    safeMetaPatch.synopsis = metaOverride.synopsis;
  }
  if (Object.keys(safeMetaPatch).length > 0) {
    state.metadata = { ...state.metadata, ...safeMetaPatch };
    syncMetadataToUi();
  }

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
    await handleSaveDomainRule({
      source: 'ai',
      resolvedSummary: plan.resolvedSummary || '',
      unresolvedNotes: plan.unresolvedNotes || ''
    });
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

function renderAiChatThread() {
  const threadEl = $('ai-chat-thread');
  const clearBtn = $('btn-smart-ai-clear-chat');
  const history = Array.isArray(state.aiChatHistory) ? state.aiChatHistory : [];
  if (clearBtn) clearBtn.classList.toggle('hidden', history.length === 0);
  if (!threadEl) return;
  if (history.length === 0) {
    threadEl.replaceChildren();
    threadEl.classList.add('hidden');
    return;
  }
  const frag = document.createDocumentFragment();
  for (const msg of history.slice(-10)) {
    const bubble = document.createElement('div');
    bubble.className = `ai-chat-msg ${msg.role === 'user' ? 'is-user' : 'is-ai'}`;
    bubble.textContent = msg.content;
    frag.appendChild(bubble);
  }
  threadEl.replaceChildren(frag);
  threadEl.classList.remove('hidden');
  threadEl.scrollTop = threadEl.scrollHeight;
}

function renderAiProgress(info = null) {
  const el = $('ai-progress-status');
  if (!el) return;
  if (!state.aiRunning || !info) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  const { step = 1, maxSteps = 6, action = 'analyze', detail = '' } = info;
  let text = t('aiProgressStepAnalyze', { step, maxSteps });
  if (action === 'inspect_html') {
    text = t('aiProgressStepInspect', { step, maxSteps, detail });
  } else if (action === 'inspect_embedded_json') {
    text = t('aiProgressStepEmbeddedJson', { step, maxSteps, detail });
  } else if (action === 'search_links') {
    text = t('aiProgressStepSearch', { step, maxSteps, detail });
  } else if (action === 'probe_url') {
    text = t('aiProgressStepProbe', { step, maxSteps, detail });
  } else if (action === 'self_review') {
    text = t('aiProgressStepSelfReview', { step, maxSteps });
  } else if (action === 'test_rule') {
    text = t('aiProgressStepTest', { step, maxSteps, detail });
  } else if (action === 'iterate') {
    text = t('aiProgressStepIterate', { step, maxSteps });
  }
  el.textContent = text;
  el.classList.remove('hidden');
}

export async function handleSmartAnalyzeWithAi({ refine = false } = {}) {
  if (state.aiRunning) return;
  if (!state.options.aiConsentAccepted) {
    openAiDisclaimerModal(() => handleSmartAnalyzeWithAi({ refine }));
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

  const previousPlan = refine && state.aiResult?.plan ? state.aiResult.plan : null;
  state.aiAbortController?.abort();
  state.aiAbortController = new AbortController();
  const { signal } = state.aiAbortController;
  state.aiRunning = true;
  if (!refine) {
    state.aiResult = null;
  }
  state.aiAssistantOpen = true;
  assistantHooks.renderSmartAssistant?.();
  renderAiProgress({ step: 1, maxSteps: 7, action: 'analyze' });
  appendLog(`[AI] ${t('aiAnalyzingMsg', { provider: providerCfg.label })}`, 'info');

  try {
    const useTab = Boolean(state.options.renderWithTab || state.seriesRequiresTab);
    let indexDoc = state.pageDomCache.get(startingUrl);
    if (!indexDoc) {
      indexDoc = await fetchDocumentWithOptions(startingUrl, { renderWithTab: useTab, onLog: appendLog }, signal);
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
          chapterDoc = await fetchDocumentWithOptions(firstSeed, { renderWithTab: useTab, onLog: appendLog }, signal);
        }
        if (chapterDoc && !useTab && !chapterDoc._wpbRenderedByTab && canUseTabScripting()) {
          const sampleRoot = findSmartContentRoot(chapterDoc);
          const sampleText = normalizeSpaces(sampleRoot?.textContent || '');
          const sampleImgs = sampleRoot?.querySelectorAll?.('img')?.length || 0;
          if (
            !sampleRoot ||
            (sampleText.length < 180 && sampleImgs === 0) ||
            isLoadingPlaceholderText(sampleText, sampleImgs)
          ) {
            appendLog(
              `[AI] Amostra de capítulo vazia/SPA no HTML estático -> renderizando via aba: ${firstSeed}`,
              'debug'
            );
            try {
              const renderedSample = await fetchRenderedTabDocument(firstSeed, {
                waitMs: state.options.renderWaitMs ?? 1100,
                expectChapterContent: true,
                onLog: appendLog,
                signal
              });
              if (renderedSample) {
                chapterDoc = renderedSample;
                state.seriesRequiresTab = true;
              }
            } catch (spaErr) {
              if (spaErr?.name === 'AbortError') throw spaErr;
            }
          }
        }
        if (
          chapterDoc &&
          !isLoadingPlaceholderText(
            chapterDoc.body?.textContent || '',
            chapterDoc.querySelectorAll?.('img')?.length || 0
          )
        ) {
          state.pageDomCache.set(firstSeed, chapterDoc);
        }
      } catch (fetchErr) {
        if (fetchErr?.name === 'AbortError') throw fetchErr;
        chapterDoc = null;
      }
    }

    const isDeepMode = state.options.aiDepthMode === 'deep';
    let lastChapterDoc = null;
    const lastSeed =
      isDeepMode && state.chapters?.length > 1
        ? String(state.chapters[state.chapters.length - 1]?.url || '').trim()
        : '';
    if (lastSeed && lastSeed !== firstSeed && /^https?:\/\//i.test(lastSeed)) {
      try {
        lastChapterDoc =
          state.pageDomCache.get(lastSeed) ||
          (await fetchDocumentWithOptions(lastSeed, { renderWithTab: useTab, onLog: appendLog }, signal));
        if (lastChapterDoc) state.pageDomCache.set(lastSeed, lastChapterDoc);
      } catch (lastErr) {
        if (lastErr?.name === 'AbortError') throw lastErr;
        lastChapterDoc = null;
      }
    }

    const res = await analyzePageWithAi({
      provider: providerId,
      apiKey: state.options.aiApiKey,
      depthMode: isDeepMode ? 'deep' : 'eco',
      alwaysSelfReview: true,
      probeUrlImpl: async (probeUrl) => {
        try {
          if (/(?:\/api\/|\.json(?:$|\?))/i.test(probeUrl)) {
            const jsonRes = await fetch(probeUrl, { method: 'GET', credentials: 'include', signal });
            const ctype = String(jsonRes.headers?.get?.('content-type') || '').toLowerCase();
            if (jsonRes.ok && ctype.includes('json')) {
              const parsed = await jsonRes.json();
              const serialized = JSON.stringify(parsed);
              return {
                ok: true,
                action: 'probe_url',
                status: jsonRes.status,
                url: probeUrl,
                contentType: 'json',
                isArray: Array.isArray(parsed),
                length: Array.isArray(parsed) ? parsed.length : undefined,
                keys:
                  parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                    ? Object.keys(parsed).slice(0, 16)
                    : undefined,
                preview: serialized.length > 1400 ? `${serialized.slice(0, 1397)}...` : serialized
              };
            }
          }
          let probeDoc = await fetchDocumentWithOptions(
            probeUrl,
            {
              renderWithTab: Boolean(state.options.renderWithTab || state.seriesRequiresTab),
              onLog: appendLog
            },
            signal
          );
          if (
            probeDoc &&
            !useTab &&
            !probeDoc._wpbRenderedByTab &&
            canUseTabScripting() &&
            (normalizeSpaces(probeDoc.body?.textContent || '').length < 220 ||
              isLoadingPlaceholderText(
                probeDoc.body?.textContent || '',
                probeDoc.querySelectorAll?.('img')?.length || 0
              ))
          ) {
            try {
              const renderedProbe = await fetchRenderedTabDocument(probeUrl, {
                waitMs: state.options.renderWaitMs ?? 1100,
                expectChapterContent: true,
                onLog: appendLog,
                signal
              });
              if (renderedProbe) probeDoc = renderedProbe;
            } catch (spaErr) {
              if (spaErr?.name === 'AbortError') throw spaErr;
            }
          }
          const links = Array.from(probeDoc.querySelectorAll('a[href]'))
            .slice(0, 6)
            .map((a) => ({
              text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
              href: (a.getAttribute('href') || '').slice(0, 140)
            }));
          const probeRoot = findSmartContentRoot(probeDoc);
          return {
            ok: true,
            action: 'probe_url',
            status: 200,
            url: probeUrl,
            renderedByTab: Boolean(probeDoc._wpbRenderedByTab),
            title: (probeDoc.title || '').replace(/\s+/g, ' ').trim().slice(0, 120),
            h1: (probeDoc.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
            contentChars: probeRoot ? normalizeSpaces(probeRoot.textContent || '').length : 0,
            linkCount: probeDoc.querySelectorAll('a[href]').length,
            sampleLinks: links
          };
        } catch (err) {
          return { ok: false, action: 'probe_url', url: probeUrl, error: err?.message || 'Probe failed' };
        }
      },
      baseUrl: state.options.aiBaseUrl,
      model: state.options.aiModel,
      indexDoc,
      indexUrl: startingUrl,
      chapterDoc,
      chapterUrl: firstSeed,
      lastChapterDoc,
      lastChapterUrl: lastSeed,
      userHint: $('smart-ai-hint')?.value || '',
      chatHistory: Array.isArray(state.aiChatHistory) ? state.aiChatHistory : [],
      existingExtraction: {
        parserId: state.activeParser?.id || 'generic-html',
        parserName: state.activeParser?.name || 'Universal Smart Extractor',
        isDedicatedParser: Boolean(state.activeParser?.id && state.activeParser.id !== 'generic-html'),
        chapterCount: state.chapters?.length || 0
      },
      previousPlan,
      onProgress: (info) => renderAiProgress(info),
      onLog: appendLog,
      signal
    });

    state.aiResult = res;
    if (!Array.isArray(state.aiChatHistory)) state.aiChatHistory = [];
    const hintText = String($('smart-ai-hint')?.value || '').trim();
    if (hintText) {
      state.aiChatHistory.push({ role: 'user', content: hintText });
    }
    const aiSummaryParts = [
      res.plan?.resolvedSummary,
      res.plan?.unresolvedNotes ? `Pendente: ${res.plan.unresolvedNotes}` : ''
    ].filter(Boolean);
    const aiReply = res.ok
      ? `${res.plan?.strategy || 'css_links'}: ${res.validation?.chapters?.length || 0} cap(s)${
          aiSummaryParts.length > 0
            ? ` — ${aiSummaryParts.join(' | ')}`
            : res.plan?.explanation
              ? ` — ${res.plan.explanation}`
              : ''
        }`
      : res.plan?.unsupportedReason || res.validation?.errors?.join('; ') || 'Sem regra viável';
    state.aiChatHistory.push({ role: 'assistant', content: aiReply });
    if (res.plan?.resolvedSummary) {
      appendLog(`[AI] Resumo: ${res.plan.resolvedSummary}`, 'info');
    }
    if (res.plan?.unresolvedNotes) {
      appendLog(`[AI] Observação: ${res.plan.unresolvedNotes}`, 'warn');
    }
    if (state.aiChatHistory.length > 12) {
      state.aiChatHistory = state.aiChatHistory.slice(-12);
    }
    renderAiChatThread();
    if ($('smart-ai-digest-details') && $('smart-ai-digest-preview')) {
      $('smart-ai-digest-details').classList.toggle('hidden', !res?.digest);
      $('smart-ai-digest-preview').textContent = res?.digest ? JSON.stringify(res.digest, null, 2) : '';
    }

    if (res.fallbackModelUsed) {
      appendLog(`[AI] Resposta obtida via modelo de fallback: ${res.fallbackModelUsed}.`, 'info');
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
    if (err?.name === 'AbortError' || err?.isUserCancel) {
      appendLog('[AI] Análise cancelada pelo usuário.', 'info');
      showSmartAiNotice(t('aiCancelledMsg'), { showSettingsBtn: false, isError: false });
    } else {
      appendLog(`[AI] Falha na análise: ${err.message}`, 'error');
      showSmartAiNotice(t('aiAnalyzeErrorMsg', { error: err.message }), { showSettingsBtn: true, isError: true });
    }
  } finally {
    state.aiRunning = false;
    state.aiAbortController = null;
    renderAiProgress(null);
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
  const refineBtn = $('btn-smart-ai-refine');
  if (refineBtn) {
    const canRefine = Boolean(state.aiResult?.plan && !state.aiRunning);
    refineBtn.classList.toggle('hidden', !canRefine);
    refineBtn.disabled = Boolean(state.aiRunning);
  }
  const cancelBtn = $('btn-smart-ai-cancel');
  if (cancelBtn) {
    cancelBtn.classList.toggle('hidden', !state.aiRunning);
    cancelBtn.disabled = !state.aiRunning;
  }
  if (!state.aiRunning) {
    renderAiProgress(null);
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
    if (aiRes.fallbackModelUsed) badges.push(t('aiBadgeFallbackModel', { model: aiRes.fallbackModelUsed }));
    if (aiRes.stepsUsed > 1) badges.push(t('aiBadgeStepsUsed', { count: aiRes.stepsUsed }));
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
  if (aiRes.plan?.resolvedSummary || aiRes.plan?.unresolvedNotes) {
    if (aiRes.plan.resolvedSummary) {
      const sumEl = document.createElement('p');
      sumEl.className = 'ai-summary-note';
      sumEl.textContent = `${t('aiSummaryLabel')}: ${aiRes.plan.resolvedSummary}`;
      aiResultArea.appendChild(sumEl);
    }
    if (aiRes.plan.unresolvedNotes) {
      const noteEl = document.createElement('p');
      noteEl.className = 'ai-summary-note is-warn';
      noteEl.textContent = `${t('aiNotesLabel')}: ${aiRes.plan.unresolvedNotes}`;
      aiResultArea.appendChild(noteEl);
    }
  }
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

  $('btn-smart-ai-analyze')?.addEventListener('click', () => handleSmartAnalyzeWithAi({ refine: false }));
  $('btn-smart-ai-refine')?.addEventListener('click', () => handleSmartAnalyzeWithAi({ refine: true }));
  $('ai-depth-mode-quick')?.addEventListener('change', async () => {
    const val = $('ai-depth-mode-quick')?.value === 'deep' ? 'deep' : 'eco';
    state.options.aiDepthMode = val;
    if ($('opt-ai-depth-mode')) $('opt-ai-depth-mode').value = val;
    refreshSettingsIndicators();
    await saveOptions();
  });
  $('btn-copy-ai-digest')?.addEventListener('click', async () => {
    const text = formatAiDigestForClipboard(state.aiResult?.digest);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showBanner(t('msgAiDigestCopied'), 'success');
    } catch (err) {
      showBanner(err?.message || 'Clipboard error', 'error');
    }
  });
  $('btn-smart-ai-cancel')?.addEventListener('click', () => {
    state.aiAbortController?.abort();
  });
  $('btn-smart-ai-clear-chat')?.addEventListener('click', () => {
    state.aiChatHistory = [];
    state.aiResult = null;
    renderAiChatThread();
    assistantHooks.renderSmartAssistant?.();
  });
  $('btn-dismiss-smart-ai-notice')?.addEventListener('click', hideSmartAiNotice);
  $('btn-smart-open-ai-settings')?.addEventListener('click', () => {
    hideSmartAiNotice();
    switchTab('advanced');
    openSettingsCategory('ai');
    const detailsEl = $('ai-settings-details');
    if (detailsEl) detailsEl.setAttribute('open', '');
    $('ai-settings-card')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    const targetInput = $('opt-ai-enabled')?.checked ? $('opt-ai-api-key') : $('opt-ai-enabled');
    if (targetInput && !targetInput.disabled) targetInput.focus?.();
  });
  $('smart-ai-hint')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSmartAnalyzeWithAi({ refine: Boolean(state.aiResult) });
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

  wireAiPreviewModalEvents({
    onApplyPlan: (res, opts) => applyAiPlanToWorkspace(res, opts)
  });
}
