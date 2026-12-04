/**
 * GitHub parser support issue modal controller and smart URL/diagnostic pre-fill builder.
 */
import { $, normalizeRuleDomain, state, t } from '../state.js';

const REPO_ISSUE_BASE = 'https://github.com/WiltonGabriel/WebPullBook/issues/new';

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

export function wireReportIssueEvents() {
  $('btn-smart-report-issue')?.addEventListener('click', openReportIssueModal);
  $('report-include-url')?.addEventListener('change', updateReportModalPrefillUi);
  $('report-index-url')?.addEventListener('input', updateReportModalPrefillUi);
  $('btn-confirm-report-issue')?.addEventListener('click', confirmReportIssueRedirect);
}
