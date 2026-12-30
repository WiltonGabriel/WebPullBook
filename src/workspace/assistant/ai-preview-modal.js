/**
 * Paginated preview modal (#ai-preview-modal) for reviewing AI-suggested chapter lists
 * with search filtering, page navigation, selector badges, and apply/save actions.
 */
import { $, state, t } from '../state.js';

export const AI_PREVIEW_PAGE_SIZE = 25;

let aiPreviewPage = 1;
let aiPreviewFilter = '';

export function closeDialogClean(dialog, value = 'cancel') {
  if (!dialog) return;
  if (dialog.open && typeof dialog.close === 'function') {
    dialog.close(value);
  } else {
    dialog.removeAttribute?.('open');
  }
  dialog.returnValue = '';
}

export function hasSavableAiSelectors(plan) {
  return Boolean(
    plan?.listSelector ||
      plan?.urlIncludeRegex ||
      plan?.urlExcludeRegex ||
      plan?.titleSelector ||
      plan?.titleExcludeSelector ||
      plan?.titleStripRegex ||
      (Array.isArray(plan?.domSteps) && plan.domSteps.length > 0) ||
      Boolean(plan?.sameOriginApi && typeof plan.sameOriginApi === 'object') ||
      plan?.bookTitleSelector ||
      plan?.authorSelector ||
      plan?.synopsisSelector ||
      plan?.chapterTitleSelector ||
      plan?.contentSelector ||
      plan?.excludeSelector ||
      plan?.nextSelector
  );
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
    if (aiRes.stepsUsed > 1) {
      parts.push(t('aiBadgeStepsUsed', { count: aiRes.stepsUsed }));
    }
    summaryEl.textContent = parts.join(' ');
  }

  const selWrap = $('ai-preview-selectors');
  if (selWrap) {
    const pills = [];
    for (const [label, val] of [
      ['list', plan.listSelector],
      ['urlExcl', plan.urlExcludeRegex],
      ['urlIncl', plan.urlIncludeRegex],
      ['title', plan.titleSelector],
      ['titleExcl', plan.titleExcludeSelector],
      ['titleStrip', plan.titleStripRegex],
      ['domSteps', Array.isArray(plan.domSteps) && plan.domSteps.length > 0 ? String(plan.domSteps.length) : ''],
      ['api', plan.sameOriginApi?.endpoint || ''],
      ['order', plan.chapterOrder && plan.chapterOrder !== 'auto' ? plan.chapterOrder : ''],
      ['chTitle', plan.chapterTitleSelector],
      ['content', plan.contentSelector],
      ['exclude', plan.excludeSelector],
      ['next', plan.nextSelector],
      ['bookTitle', plan.bookTitleSelector],
      ['author', plan.authorSelector],
      ['synopsis', plan.synopsisSelector],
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

export function wireAiPreviewModalEvents({ onApplyPlan = null } = {}) {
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
    if (res?.ok && onApplyPlan) await onApplyPlan(res, { saveRule: false });
  });
  $('btn-ai-preview-apply-save')?.addEventListener('click', async () => {
    const res = state.aiResult;
    closeDialogClean($('ai-preview-modal'), 'confirm');
    if (res?.ok && onApplyPlan) await onApplyPlan(res, { saveRule: true });
  });
}
