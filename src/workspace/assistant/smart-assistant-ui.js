/**
 * Smart Extraction Assistant UI panel controller (disambiguation polls, seed inputs UI,
 * and coordinator for extraction actions, AI assistant, and GitHub issue reporting).
 */
import {
  handleSmartAnalyzeWithAi,
  hideSmartAiNotice,
  openAiDisclaimerModal,
  openAiPreviewModal,
  registerAiAssistantHooks,
  renderAiAssistantCard,
  showSmartAiNotice,
  wireAiAssistantEvents
} from './ai-assistant-ui.js';
import {
  applySmartChaptersList,
  handleSmartGenerateRange,
  handleSmartInferFromSeed,
  handleSmartLoadRss,
  handleSmartStartNextCrawl,
  handleSmartStopNextCrawl,
  handleSmartToggleOpenTabsPicker,
  registerSmartActionHooks
} from './smart-assistant-actions.js';
import {
  buildGitHubParserIssueUrl,
  confirmReportIssueRedirect,
  openReportIssueModal,
  resolveReportAutoPrefill,
  updateReportModalPrefillUi,
  wireReportIssueEvents
} from './report-issue-ui.js';
import { handleTestSelectors } from '../book/selector-tester-ui.js';
import { handleSaveDomainRule } from '../settings/domain-rules-ui.js';
import { showBanner } from '../ui/logger.js';
import { readOptionsFromUi, saveOptions } from '../settings/options-storage.js';
import { $, state, t } from '../state.js';

export {
  buildGitHubParserIssueUrl,
  confirmReportIssueRedirect,
  handleSmartAnalyzeWithAi,
  handleSmartGenerateRange,
  handleSmartInferFromSeed,
  handleSmartStartNextCrawl,
  handleSmartStopNextCrawl,
  handleSmartToggleOpenTabsPicker,
  hideSmartAiNotice,
  openAiDisclaimerModal,
  openAiPreviewModal,
  openReportIssueModal,
  renderAiAssistantCard,
  resolveReportAutoPrefill,
  showSmartAiNotice,
  updateReportModalPrefillUi,
  wireAiAssistantEvents,
  wireReportIssueEvents
};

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
  const hasChapters = Array.isArray(state.chapters) && state.chapters.length > 0;
  if (notice) {
    notice.classList.toggle('hidden', hasSeed || hasChapters);
  }
}

function buildPollActionCard({ titleText, descText, samples = [], badges = [], buttons = [], footerHint = '' }) {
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
    for (const sample of samples.slice(0, 4)) {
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
      if (cfg.title) btn.title = cfg.title;
      btn.textContent = cfg.label;
      btn.addEventListener('click', cfg.onClick);
      row.appendChild(btn);
    }
    card.appendChild(row);
  }

  if (footerHint) {
    const hintP = document.createElement('p');
    hintP.className = 'smart-poll-footer-hint muted sm';
    hintP.textContent = footerHint;
    card.appendChild(hintP);
  }

  return card;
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

registerSmartActionHooks({
  renderSmartAssistant,
  updateSmartSeedUi
});

registerAiAssistantHooks({
  applySmartChaptersList,
  handleSmartStartNextCrawl,
  buildPollActionCard,
  renderSmartAssistant
});

export function wireSmartAssistantEvents() {
  $('btn-toggle-smart-assistant')?.addEventListener('click', () => {
    state.smartAssistantOpen = !state.smartAssistantOpen;
    renderSmartAssistant();
  });

  $('btn-close-smart-assistant')?.addEventListener('click', () => {
    state.smartAssistantOpen = false;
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
  $('smart-last-url')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSmartGenerateRange();
    }
  });
  $('btn-smart-generate-range')?.addEventListener('click', handleSmartGenerateRange);
  $('btn-smart-visual-assist')?.addEventListener('click', () => state.onSmartPickRequested?.('list'));
  $('btn-smart-test-selectors')?.addEventListener('click', () =>
    handleTestSelectors({
      resultEl: $('smart-selector-test-result'),
      btn: $('btn-smart-test-selectors'),
      checkBoilerplate: true,
      onBoilerplateUpdated: renderSmartAssistant
    })
  );
  $('btn-smart-save-rule')?.addEventListener('click', handleSaveDomainRule);

  wireAiAssistantEvents();
  wireReportIssueEvents();
}
