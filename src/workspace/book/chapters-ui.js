/**
 * Chapters selection table, range filtering, batch deletion/undo, and IndexedDB cache hydration.
 * Volume grouping and chips live in volumes-ui.js and are re-exported here.
 */
import { detectFrontMatterChapterKind } from '../../core/parser-engine.js';
import { cacheStore, hydrateCachedChapter } from '../../core/cache-store.js';
import { createIcon, setButtonLabel } from '../icons.js';
import { $, getCacheKey, getCurrentSeriesKey, isChapterCached, state, t } from '../state.js';
import { createExternalLink, jumpToLog, openConfirmModal, showBanner } from '../ui/logger.js';
import {
  assignChapterVolume,
  confirmNewVolumeModal,
  getVolumeGroups,
  handleRedetectVolumes,
  openNewVolumeModal,
  registerVolumeUiHooks,
  renderVolumeChips,
  toggleAllVolumesSelection
} from './volumes-ui.js';

export {
  assignChapterVolume,
  confirmNewVolumeModal,
  getVolumeGroups,
  handleRedetectVolumes,
  openNewVolumeModal,
  renderVolumeChips,
  toggleAllVolumesSelection
};

export function updateFailedButtonsState() {
  const failedCount = state.chapters.filter((c) => c.status === 'error').length;
  const retryBtn = $('btn-retry-failed');
  const selFailedBtn = $('btn-select-failed');

  if (failedCount > 0 && !state.running) {
    retryBtn.textContent = t('btnRetryFailed', { count: failedCount });
    retryBtn.classList.remove('hidden');
    selFailedBtn.classList.remove('hidden');
  } else {
    retryBtn.classList.add('hidden');
    selFailedBtn.classList.add('hidden');
  }
}

export const CHAPTER_TABLE_BATCH_SIZE = 150;
const LAZY_VOL_SELECT_THRESHOLD = 100;

let renderedVisible = [];
let renderedCount = 0;
let renderedBaseVols = [];
let renderedLazyVols = false;

export function populateRangeSelects() {
  const firstSel = $('first-chapter');
  const lastSel = $('last-chapter');
  const fragFirst = document.createDocumentFragment();
  const fragLast = document.createDocumentFragment();

  for (let i = 0; i < state.chapters.length; i++) {
    const ch = state.chapters[i];
    const titlePart = ch.displayTitle ? ` ${ch.displayTitle}` : '';
    const label = `${i + 1}.${titlePart}`;
    const fullTitle = ch.volume ? `${i + 1}. [${ch.volume}]${titlePart}` : label;
    const o1 = document.createElement('option');
    o1.value = String(i);
    o1.textContent = label;
    o1.title = fullTitle;
    fragFirst.appendChild(o1);

    const o2 = document.createElement('option');
    o2.value = String(i);
    o2.textContent = label;
    o2.title = fullTitle;
    fragLast.appendChild(o2);
  }

  firstSel.replaceChildren(fragFirst);
  lastSel.replaceChildren(fragLast);
  if (state.chapters.length > 0) {
    firstSel.value = '0';
    lastSel.value = String(state.chapters.length - 1);
  }
}

export function getVisibleChapters() {
  const query = $('chapter-filter').value.trim().toLowerCase();
  return state.chapters
    .map((ch, idx) => ({ ch, idx }))
    .filter(({ ch }) => {
      if (state.volumeFilter && ch.volume !== state.volumeFilter) return false;
      if (!query) return true;
      return (
        ch.displayTitle.toLowerCase().includes(query) ||
        ch.volume.toLowerCase().includes(query) ||
        ch.url.toLowerCase().includes(query)
      );
    });
}

function buildStatusPill(ch) {
  const cached = isChapterCached(ch);
  const st = ch.status || (cached ? 'ok' : 'pending');
  const warnings = Array.isArray(ch.warnings) ? ch.warnings : [];

  if (st === 'ok' && warnings.length > 0) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'status-pill warn clickable';
    btn.textContent = cached
      ? t('statusCachedWarn', { count: warnings.length })
      : t('statusOkWarn', { count: warnings.length });
    btn.title = warnings.map((w) => w.message).join('\n');
    if (warnings[0]?.logId) btn.dataset.logId = warnings[0].logId;
    return btn;
  }

  if (st === 'error') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'status-pill error clickable';
    btn.textContent = t('statusErrorShort');
    if (ch.errorMsg) btn.title = ch.errorMsg;
    if (ch.logId) btn.dataset.logId = ch.logId;
    return btn;
  }

  const pill = document.createElement('span');
  if (st === 'ok') {
    pill.className = 'status-pill ok';
    pill.textContent = cached ? t('statusCached') : t('statusOk');
    if (cached) pill.title = t('statusCachedTooltip');
  } else if (st === 'downloading') {
    pill.className = 'status-pill downloading';
    pill.textContent = t('statusDownloading');
  } else if (st === 'skipped') {
    pill.className = 'status-pill';
    pill.textContent = t('statusSkipped');
    if (ch.errorMsg) pill.title = ch.errorMsg;
  } else {
    pill.className = 'status-pill';
    pill.textContent = t('statusPending');
  }
  return pill;
}

function buildChapterIssueRow(ch) {
  if (ch.status === 'error' && ch.errorMsg) {
    const row = document.createElement('div');
    row.className = 'chap-issue-row';
    const errBtn = document.createElement('button');
    errBtn.type = 'button';
    errBtn.className = 'chap-issue-btn error';
    const shortErr = ch.errorMsg.length > 85 ? `${ch.errorMsg.slice(0, 82)}...` : ch.errorMsg;
    errBtn.textContent = t('chapErrorLink', { msg: shortErr });
    errBtn.title = ch.errorMsg;
    if (ch.logId) errBtn.dataset.logId = ch.logId;
    row.appendChild(errBtn);
    const openPage = createExternalLink(ch.url, t('chapOpenPage'), 'chap-open-link');
    if (openPage) row.appendChild(openPage);
    return row;
  }
  if (ch.status === 'ok' && ch.warnings?.length) {
    const row = document.createElement('div');
    row.className = 'chap-issue-row';
    const warnBtn = document.createElement('button');
    warnBtn.type = 'button';
    warnBtn.className = 'chap-issue-btn warn';
    warnBtn.textContent = t('chapWarnLink', { count: ch.warnings.length });
    warnBtn.title = ch.warnings.map((w) => w.message).join('\n');
    if (ch.warnings[0]?.logId) warnBtn.dataset.logId = ch.warnings[0].logId;
    row.appendChild(warnBtn);
    const openPage = createExternalLink(ch.url, t('chapOpenPage'), 'chap-open-link');
    if (openPage) row.appendChild(openPage);
    return row;
  }
  return null;
}

export function setChapterDeleteButtonsDisabled(disabled) {
  const tbody = $('chapters-tbody');
  if (!tbody) return;
  const flag = Boolean(disabled);
  for (const btn of tbody.querySelectorAll('.chap-delete-btn')) {
    btn.disabled = flag;
  }
}

export function updateChapterRowsInTable(chapters) {
  const tbody = $('chapters-tbody');
  if (!tbody || !Array.isArray(chapters) || chapters.length === 0) return;

  for (const ch of chapters) {
    if (!ch) continue;
    const idx =
      ch.index >= 1 && state.chapters[ch.index - 1] === ch
        ? ch.index - 1
        : state.chapters.indexOf(ch);
    if (idx < 0) continue;

    let tr = tbody.children[idx];
    if (!tr || tr.dataset?.chapIdx !== String(idx)) {
      tr = tbody.querySelector(`tr[data-chap-idx="${idx}"]`);
    }
    if (!tr) continue;

    const statusWrap = tr.querySelector('.chap-status-wrap');
    if (statusWrap) {
      const nextPill = buildStatusPill(ch);
      const oldPill = statusWrap.querySelector('.status-pill');
      if (oldPill) {
        oldPill.replaceWith(nextPill);
      } else {
        statusWrap.prepend(nextPill);
      }
    }

    const tdTitle = tr.querySelector('.col-title') || tr.children[3];
    if (tdTitle) {
      tdTitle.querySelector('.chap-issue-row')?.remove();
      const issueRow = buildChapterIssueRow(ch);
      if (issueRow) tdTitle.appendChild(issueRow);
    }
  }

  updateFailedButtonsState();
}

function hydrateVolumeSelectOptions(volSelect) {
  if (!volSelect || volSelect.dataset.lazyVols !== '1') return;
  const currentVal = volSelect.value || 'Volume 01';
  const baseVols = renderedBaseVols.length > 0 ? renderedBaseVols : getVolumeGroups().map((g) => g.volume);
  const existingVols = currentVal && !baseVols.includes(currentVal) ? [...baseVols, currentVal] : baseVols;

  const frag = document.createDocumentFragment();
  for (const vName of existingVols) {
    const opt = document.createElement('option');
    opt.value = vName;
    opt.textContent = vName;
    frag.appendChild(opt);
  }
  const addOpt = document.createElement('option');
  addOpt.value = '__new__';
  addOpt.textContent = t('volSelectAddNew');
  frag.appendChild(addOpt);

  volSelect.replaceChildren(frag);
  volSelect.value = currentVal;
  delete volSelect.dataset.lazyVols;
}

function applyChapterRowSelection(e, idx, visPos, fromCheckbox, cb) {
  const ch = state.chapters[idx];
  if (!ch) return;
  const visible = renderedVisible.length > 0 ? renderedVisible : getVisibleChapters();

  if (e.shiftKey) {
    window.getSelection?.()?.removeAllRanges?.();
    const anchorIdx =
      state.lastClickedIdx !== -1 && state.lastClickedIdx < state.chapters.length
        ? state.lastClickedIdx
        : (visible[0]?.idx ?? 0);
    const anchorVisPos = visible.findIndex((item) => item.idx === anchorIdx);
    const rangeChapters = [];
    if (anchorVisPos !== -1 && visPos >= 0) {
      const s = Math.min(anchorVisPos, visPos);
      const eIdx = Math.max(anchorVisPos, visPos);
      for (let k = s; k <= eIdx; k++) {
        rangeChapters.push(visible[k].ch);
      }
    } else {
      const minIdx = Math.min(anchorIdx, idx);
      const maxIdx = Math.max(anchorIdx, idx);
      for (const item of visible) {
        if (item.idx >= minIdx && item.idx <= maxIdx) {
          rangeChapters.push(item.ch);
        }
      }
      if (rangeChapters.length === 0) rangeChapters.push(ch);
    }
    let targetVal = fromCheckbox && cb ? cb.checked : !ch.included;
    if (state.lastClickedChapState !== null && rangeChapters.length > 1) {
      const allMatchAnchor = rangeChapters.every((c) => c.included === state.lastClickedChapState);
      targetVal = allMatchAnchor ? !state.lastClickedChapState : state.lastClickedChapState;
    }
    for (const itemCh of rangeChapters) {
      itemCh.included = targetVal;
    }
    state.lastClickedIdx = idx;
    state.lastClickedChapState = targetVal;
    syncChapterSelectionViews();
  } else {
    const targetVal = fromCheckbox && cb ? cb.checked : !ch.included;
    ch.included = targetVal;
    state.lastClickedIdx = idx;
    state.lastClickedChapState = targetVal;
    syncChapterSelectionViews();
  }
}

function ensureChaptersTableDelegation(tbody) {
  if (!tbody || tbody.dataset.wpbDelegated === '1') return;
  tbody.dataset.wpbDelegated = '1';

  tbody.addEventListener('click', (e) => {
    const loadMoreBtn = e.target.closest?.('.chap-load-more-btn');
    if (loadMoreBtn) {
      loadMoreChapterRows(CHAPTER_TABLE_BATCH_SIZE);
      return;
    }
    const showAllBtn = e.target.closest?.('.chap-show-all-btn');
    if (showAllBtn) {
      loadMoreChapterRows(Infinity);
      return;
    }

    const tr = e.target.closest?.('tr.chap-row');
    if (!tr) return;
    const idx = parseInt(tr.dataset.chapIdx, 10);
    if (Number.isNaN(idx)) return;
    const visPos = parseInt(tr.dataset.visPos ?? '-1', 10);

    const previewBtn = e.target.closest?.('.chap-preview-btn');
    if (previewBtn) {
      state.onOpenChapterPreview?.(idx);
      return;
    }
    const delBtn = e.target.closest?.('.chap-delete-btn');
    if (delBtn) {
      deleteChapterAtIndex(idx);
      return;
    }
    const logBtn = e.target.closest?.('.chap-issue-btn, .status-pill.clickable');
    if (logBtn) {
      jumpToLog(logBtn.dataset.logId);
      return;
    }
    const checkInput = e.target.closest?.('.col-check input[type="checkbox"]');
    if (checkInput) {
      e.stopPropagation();
      applyChapterRowSelection(e, idx, visPos, true, checkInput);
      return;
    }
    if (e.target.closest?.('input, button, a, select, textarea')) return;
    const rowCb = tr.querySelector('.col-check input[type="checkbox"]');
    applyChapterRowSelection(e, idx, visPos, false, rowCb);
  });

  tbody.addEventListener('pointerdown', (e) => {
    const sel = e.target.closest?.('select.vol-inline-select[data-lazy-vols="1"]');
    if (sel) hydrateVolumeSelectOptions(sel);
  });

  tbody.addEventListener('focusin', (e) => {
    const sel = e.target.closest?.('select.vol-inline-select[data-lazy-vols="1"]');
    if (sel) hydrateVolumeSelectOptions(sel);
  });

  tbody.addEventListener('change', (e) => {
    const sel = e.target.closest?.('select.vol-inline-select');
    if (!sel) return;
    const tr = sel.closest('tr.chap-row');
    const idx = parseInt(tr?.dataset?.chapIdx ?? '-1', 10);
    if (Number.isNaN(idx) || idx < 0) return;
    const ch = state.chapters[idx];
    if (!ch) return;
    if (sel.value === '__new__') {
      sel.value = ch.volume || 'Volume 01';
      openNewVolumeModal(idx);
      return;
    }
    assignChapterVolume(idx, sel.value);
  });

  const wrap = tbody.closest?.('.table-wrap');
  if (wrap && wrap.dataset.wpbScrollWired !== '1') {
    wrap.dataset.wpbScrollWired = '1';
    wrap.addEventListener(
      'scroll',
      () => {
        if (renderedCount >= renderedVisible.length) return;
        if (wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 220) {
          loadMoreChapterRows(CHAPTER_TABLE_BATCH_SIZE);
        }
      },
      { passive: true }
    );
  }
}

function buildChapterRow({ ch, idx }, visPos, { baseExistingVols, lazyVols, isRunning }) {
  const tr = document.createElement('tr');
  tr.className = ch.included ? 'chap-row selected-row' : 'chap-row';
  tr.dataset.chapIdx = String(idx);
  tr.dataset.visPos = String(visPos);

  const tdCheck = document.createElement('td');
  tdCheck.className = 'col-check';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = ch.included;
  tdCheck.appendChild(cb);

  const tdIdx = document.createElement('td');
  tdIdx.className = 'col-idx';
  tdIdx.textContent = String(idx + 1);

  const tdVol = document.createElement('td');
  tdVol.className = 'col-vol';
  const curVol = ch.volume || baseExistingVols[0] || 'Volume 01';
  const volSelect = document.createElement('select');
  volSelect.className = 'vol-inline-select';
  volSelect.setAttribute('aria-label', `Volume ${idx + 1}`);
  if (lazyVols) {
    const opt = document.createElement('option');
    opt.value = curVol;
    opt.textContent = curVol;
    volSelect.appendChild(opt);
    volSelect.value = curVol;
    volSelect.dataset.lazyVols = '1';
  } else {
    const existingVols =
      ch.volume && !baseExistingVols.includes(ch.volume)
        ? [...baseExistingVols, ch.volume]
        : baseExistingVols;
    for (const vName of existingVols) {
      const opt = document.createElement('option');
      opt.value = vName;
      opt.textContent = vName;
      volSelect.appendChild(opt);
    }
    const addOpt = document.createElement('option');
    addOpt.value = '__new__';
    addOpt.textContent = t('volSelectAddNew');
    volSelect.appendChild(addOpt);
    volSelect.value = curVol;
  }
  tdVol.appendChild(volSelect);

  const tdTitle = document.createElement('td');
  tdTitle.className = 'col-title';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = ch.displayTitle;
  tdTitle.appendChild(titleSpan);
  if (ch.edited) {
    const editBadge = document.createElement('span');
    editBadge.className = 'badge edited';
    editBadge.textContent = t('badgeEdited');
    tdTitle.appendChild(editBadge);
  }
  if (idx < 2) {
    const fmKind = detectFrontMatterChapterKind(ch);
    if (fmKind === 'toc' || fmKind === 'info') {
      const fmBadge = document.createElement('span');
      fmBadge.className = 'badge frontmatter';
      fmBadge.textContent = t(fmKind === 'toc' ? 'badgeSiteToc' : 'badgeSiteInfo');
      fmBadge.title = t('badgeSiteFrontMatterTitle');
      tdTitle.appendChild(fmBadge);
    }
  }
  if (state.showUrls) {
    const urlSpan = document.createElement('span');
    urlSpan.className = 'chap-url-line';
    urlSpan.textContent = ch.url;
    tdTitle.appendChild(urlSpan);
  }
  const issueRow = buildChapterIssueRow(ch);
  if (issueRow) tdTitle.appendChild(issueRow);

  const tdStatus = document.createElement('td');
  tdStatus.className = 'col-status';
  const statusWrap = document.createElement('div');
  statusWrap.className = 'chap-status-wrap';
  statusWrap.appendChild(buildStatusPill(ch));

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'btn ghost sm chap-preview-btn';
  previewBtn.appendChild(createIcon('eye', { size: 16 }));
  previewBtn.title = t('btnPreviewTitle');
  previewBtn.setAttribute('aria-label', `${t('btnPreviewTitle')}: ${ch.displayTitle}`);
  statusWrap.appendChild(previewBtn);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn ghost sm chap-delete-btn';
  delBtn.appendChild(createIcon('trash', { size: 13 }));
  delBtn.title = t('btnDeleteChapterTitle');
  delBtn.setAttribute('aria-label', `${t('btnDeleteChapterTitle')}: ${ch.displayTitle}`);
  delBtn.disabled = isRunning;
  statusWrap.appendChild(delBtn);

  tdStatus.appendChild(statusWrap);
  tr.append(tdCheck, tdIdx, tdVol, tdTitle, tdStatus);
  return tr;
}

function buildLoadMoreRow(shown, total) {
  const tr = document.createElement('tr');
  tr.className = 'chap-load-more-row';
  const td = document.createElement('td');
  td.colSpan = 5;

  const inner = document.createElement('div');
  inner.className = 'chap-load-more-inner';

  const status = document.createElement('span');
  status.className = 'muted sm';
  status.textContent = t('chaptersWindowStatus', { shown, total });

  const actions = document.createElement('div');
  actions.className = 'row-gap';

  const step = Math.min(CHAPTER_TABLE_BATCH_SIZE, total - shown);
  const moreBtn = document.createElement('button');
  moreBtn.type = 'button';
  moreBtn.className = 'btn secondary sm chap-load-more-btn';
  moreBtn.textContent = t('btnLoadMoreChapters', { step });

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'btn ghost sm chap-show-all-btn';
  allBtn.textContent = t('btnShowAllChapters');

  actions.append(moreBtn, allBtn);
  inner.append(status, actions);
  td.appendChild(inner);
  tr.appendChild(td);
  return tr;
}

export function loadMoreChapterRows(step = CHAPTER_TABLE_BATCH_SIZE) {
  const tbody = $('chapters-tbody');
  if (!tbody || renderedCount >= renderedVisible.length) return 0;
  ensureChaptersTableDelegation(tbody);

  const nextEnd =
    step === Infinity
      ? renderedVisible.length
      : Math.min(renderedVisible.length, renderedCount + Math.max(1, step));
  const isRunning = Boolean(state.running || state.batchRunning);
  const fragment = document.createDocumentFragment();
  for (let i = renderedCount; i < nextEnd; i++) {
    fragment.appendChild(
      buildChapterRow(renderedVisible[i], i, {
        baseExistingVols: renderedBaseVols,
        lazyVols: renderedLazyVols,
        isRunning
      })
    );
  }
  renderedCount = nextEnd;

  tbody.querySelector('.chap-load-more-row')?.remove();
  if (renderedCount < renderedVisible.length) {
    fragment.appendChild(buildLoadMoreRow(renderedCount, renderedVisible.length));
  }
  tbody.appendChild(fragment);
  return nextEnd;
}

function updateSelectionCountersAndControls(visible) {
  const totalSelected = state.chapters.filter((c) => c.included).length;
  const volCount = getVolumeGroups().length;
  $('chapter-count-badge').textContent = t('chapterCountBadge', {
    selected: totalSelected,
    total: state.chapters.length,
    volumes: volCount
  });
  $('btn-pack-epub').disabled = totalSelected === 0 || state.running;
  const removeUncheckedBtn = $('btn-remove-unchecked');
  if (removeUncheckedBtn) {
    const uncheckedCount = state.chapters.length - totalSelected;
    removeUncheckedBtn.disabled = uncheckedCount <= 0 || state.running || state.batchRunning;
    setButtonLabel(
      removeUncheckedBtn,
      uncheckedCount > 0 ? t('btnRemoveUncheckedCount', { count: uncheckedCount }) : t('btnRemoveUnchecked')
    );
  }
  const master = $('master-checkbox');
  if (visible.length > 0) {
    const visSel = visible.filter(({ ch }) => ch.included).length;
    master.checked = visSel === visible.length;
    master.indeterminate = visSel > 0 && visSel < visible.length;
  } else {
    master.checked = false;
    master.indeterminate = false;
  }
}

export function syncChapterSelectionViews() {
  renderVolumeChips();
  const visible = renderedVisible.length > 0 || state.chapters.length === 0 ? renderedVisible : getVisibleChapters();
  updateSelectionCountersAndControls(visible);

  const tbody = $('chapters-tbody');
  if (!tbody) return;
  for (const tr of tbody.children) {
    if (!tr.classList?.contains('chap-row')) continue;
    const idx = parseInt(tr.dataset.chapIdx, 10);
    if (Number.isNaN(idx)) continue;
    const ch = state.chapters[idx];
    if (!ch) continue;
    const sel = Boolean(ch.included);
    tr.classList.toggle('selected-row', sel);
    const cb = tr.querySelector('.col-check input[type="checkbox"]');
    if (cb) cb.checked = sel;
  }
}

export function renderChaptersTable() {
  const tbody = $('chapters-tbody');
  ensureChaptersTableDelegation(tbody);
  const visible = getVisibleChapters();

  const totalSelected = state.chapters.filter((c) => c.included).length;
  const volGroups = getVolumeGroups();
  const volCount = volGroups.length;
  const baseExistingVols = volGroups.map((g) => g.volume);
  const isRunning = Boolean(state.running || state.batchRunning);
  $('chapter-count-badge').textContent = t('chapterCountBadge', {
    selected: totalSelected,
    total: state.chapters.length,
    volumes: volCount
  });
  $('btn-pack-epub').disabled = totalSelected === 0 || state.running;
  const removeUncheckedBtn = $('btn-remove-unchecked');
  if (removeUncheckedBtn) {
    const uncheckedCount = state.chapters.length - totalSelected;
    removeUncheckedBtn.disabled = uncheckedCount <= 0 || state.running || state.batchRunning;
    setButtonLabel(
      removeUncheckedBtn,
      uncheckedCount > 0 ? t('btnRemoveUncheckedCount', { count: uncheckedCount }) : t('btnRemoveUnchecked')
    );
  }
  updateUndoBar();
  updateFailedButtonsState();

  const master = $('master-checkbox');
  if (visible.length > 0) {
    const visSel = visible.filter(({ ch }) => ch.included).length;
    master.checked = visSel === visible.length;
    master.indeterminate = visSel > 0 && visSel < visible.length;
  } else {
    master.checked = false;
    master.indeterminate = false;
  }

  renderedVisible = visible;
  renderedBaseVols = baseExistingVols;
  renderedLazyVols = visible.length > LAZY_VOL_SELECT_THRESHOLD;

  if (visible.length === 0) {
    renderedCount = 0;
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'empty-cell';
    td.textContent = state.chapters.length ? t('emptyChaptersFilter') : t('emptyChaptersInitial');
    tr.appendChild(td);
    tbody.replaceChildren(tr);
    return;
  }

  const initialEnd = Math.min(visible.length, CHAPTER_TABLE_BATCH_SIZE);
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < initialEnd; i++) {
    fragment.appendChild(
      buildChapterRow(visible[i], i, {
        baseExistingVols,
        lazyVols: renderedLazyVols,
        isRunning
      })
    );
  }
  renderedCount = initialEnd;

  if (renderedCount < visible.length) {
    fragment.appendChild(buildLoadMoreRow(renderedCount, visible.length));
  }

  tbody.replaceChildren(fragment);
}

function saveRemovedChaptersSnapshot(removedCount) {
  state.lastRemovedChaptersSnapshot = {
    chapters: state.chapters.map((c) => ({ ...c })),
    volumeFilter: state.volumeFilter,
    removedCount
  };
}

export function updateUndoBar() {
  const bar = $('chapters-undo-bar');
  const msg = $('chapters-undo-msg');
  if (!bar || !msg) return;
  const snap = state.lastRemovedChaptersSnapshot;
  if (!snap || !Array.isArray(snap.chapters)) {
    bar.classList.add('hidden');
    return;
  }
  msg.textContent = t('chaptersRemovedUndoMsg', { count: snap.removedCount || 1 });
  bar.classList.remove('hidden');
}

function finalizeChapterListMutation() {
  state.chapters.forEach((ch, i) => {
    ch.index = i + 1;
  });
  if (state.volumeFilter && !state.chapters.some((c) => c.volume === state.volumeFilter)) {
    state.volumeFilter = null;
  }
  state.lastClickedIdx = -1;
  state.lastClickedChapState = null;
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = null;
  populateRangeSelects();
  renderAllChapterViews();
}

export function deleteChapterAtIndex(idx) {
  if (state.running || state.batchRunning) return;
  if (idx < 0 || idx >= state.chapters.length) return;
  saveRemovedChaptersSnapshot(1);
  state.chapters.splice(idx, 1);
  finalizeChapterListMutation();
}

export function handleRemoveUncheckedChapters() {
  if (state.running || state.batchRunning) return;
  const uncheckedCount = state.chapters.filter((c) => !c.included).length;
  if (uncheckedCount === 0) {
    showBanner(t('msgNoUncheckedChapters'), 'info');
    return;
  }
  openConfirmModal({
    title: t('modalRemoveUncheckedTitle'),
    desc: t('modalRemoveUncheckedDesc', { count: uncheckedCount }),
    confirmLabel: t('btnConfirmRemoveUnchecked'),
    onConfirm: () => {
      saveRemovedChaptersSnapshot(uncheckedCount);
      state.chapters = state.chapters.filter((c) => c.included);
      finalizeChapterListMutation();
      showBanner(t('msgRemovedUncheckedChapters', { count: uncheckedCount }), 'info');
    }
  });
}

export function handleUndoRemoveChapters() {
  const snap = state.lastRemovedChaptersSnapshot;
  if (!snap || !Array.isArray(snap.chapters)) return;
  state.chapters = snap.chapters.map((c) => ({ ...c }));
  state.volumeFilter = snap.volumeFilter || null;
  state.lastRemovedChaptersSnapshot = null;
  finalizeChapterListMutation();
  showBanner(t('msgUndoRemoveRestored'), 'success');
}

export function renderAllChapterViews() {
  renderVolumeChips();
  renderChaptersTable();
}

registerVolumeUiHooks({
  renderAllChapterViews,
  syncChapterSelectionViews,
  populateRangeSelects
});

export async function persistSessionSnapshot() {
  if (state.options.cacheTtlDays <= 0 || state.chapters.length === 0) return;
  const packMode =
    typeof document !== 'undefined'
      ? document.querySelector('input[name="pack-mode"]:checked')?.value || ''
      : '';
  await cacheStore.putSession({
    seriesKey: getCurrentSeriesKey(),
    metadata: {
      ...state.metadata,
      requiresTabRender: Boolean(state.seriesRequiresTab || state.metadata?.requiresTabRender)
    },
    parserId: state.activeParser?.id || 'auto',
    packMode,
    chapters: state.chapters,
    ttlDays: state.options.cacheTtlDays
  });
}

export async function getChapterFromCaches(ch, cacheKey, { cacheInMemory = false } = {}) {
  const resolvedKey = ch?.pinnedCacheKey || cacheKey;
  let rec = state.chapterCache.get(resolvedKey);
  if (!rec && state.options.cacheTtlDays > 0) {
    const diskRec = await cacheStore.getChapter(resolvedKey);
    if (diskRec) {
      rec = {
        chapterTitle: diskRec.chapterTitle,
        subtitle: diskRec.subtitle,
        contentXml: diskRec.contentXml,
        ...(diskRec.imageFallbacks ? { imageFallbacks: diskRec.imageFallbacks } : {})
      };
      state.cachedChapterKeys.add(resolvedKey);
      if (cacheInMemory) {
        state.chapterCache.set(resolvedKey, rec);
      }
    } else {
      state.cachedChapterKeys.delete(resolvedKey);
    }
  }
  return rec ? hydrateCachedChapter(ch, rec) : null;
}

export async function hydrateChaptersFromCache(chapters) {
  const keys = chapters.map((ch) => ch.pinnedCacheKey || getCacheKey(ch.url));
  const keySet = new Set(keys);
  if (state.options.cacheTtlDays > 0 && state.batchQueue.length === 0) {
    for (const cachedKey of state.chapterCache.keys()) {
      if (!keySet.has(cachedKey)) {
        state.chapterCache.delete(cachedKey);
      }
    }
    for (const diskKey of state.cachedChapterKeys) {
      if (!keySet.has(diskKey)) {
        state.cachedChapterKeys.delete(diskKey);
      }
    }
  }
  const diskKeys = await cacheStore.hasChapterKeys(keys);
  for (const k of diskKeys) {
    state.cachedChapterKeys.add(k);
  }
  return chapters.map((ch) => {
    const key = ch.pinnedCacheKey || getCacheKey(ch.url);
    const inCache = state.chapterCache.has(key) || diskKeys.has(key);
    return {
      ...ch,
      status: inCache ? 'ok' : 'pending',
      errorMsg: ''
    };
  });
}
