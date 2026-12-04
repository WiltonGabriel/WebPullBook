/**
 * Chapters selection table, range filtering, batch deletion/undo, and IndexedDB cache hydration.
 * Volume grouping and chips live in volumes-ui.js and are re-exported here.
 */
import { detectFrontMatterChapterKind } from '../../core/parser-engine.js';
import { cacheStore, hydrateCachedChapter } from '../../core/cache-store.js';
import { createIcon, createIconButtonContent, setButtonLabel } from '../icons.js';
import { $, getCacheKey, getCurrentSeriesKey, state, t } from '../state.js';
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

export function populateRangeSelects() {
  const firstSel = $('first-chapter');
  const lastSel = $('last-chapter');
  const optsFirst = [];
  const optsLast = [];

  for (let i = 0; i < state.chapters.length; i++) {
    const ch = state.chapters[i];
    const label = `${i + 1}. [${ch.volume}] ${ch.displayTitle}`;
    const o1 = document.createElement('option');
    o1.value = String(i);
    o1.textContent = label;
    optsFirst.push(o1);

    const o2 = document.createElement('option');
    o2.value = String(i);
    o2.textContent = label;
    optsLast.push(o2);
  }

  firstSel.replaceChildren(...optsFirst);
  lastSel.replaceChildren(...optsLast);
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
  const cached = state.chapterCache.has(ch.pinnedCacheKey || getCacheKey(ch.url));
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
    btn.addEventListener('click', () => jumpToLog(warnings[0]?.logId));
    return btn;
  }

  if (st === 'error') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'status-pill error clickable';
    btn.textContent = t('statusErrorShort');
    if (ch.errorMsg) btn.title = ch.errorMsg;
    btn.addEventListener('click', () => jumpToLog(ch.logId));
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

export function renderChaptersTable() {
  const tbody = $('chapters-tbody');
  const visible = getVisibleChapters();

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

  if (visible.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'empty-cell';
    td.textContent = state.chapters.length ? t('emptyChaptersFilter') : t('emptyChaptersInitial');
    tr.appendChild(td);
    tbody.replaceChildren(tr);
    return;
  }

  const fragment = document.createDocumentFragment();
  visible.forEach(({ ch, idx }, visPos) => {
    const tr = document.createElement('tr');
    tr.className = ch.included ? 'chap-row selected-row' : 'chap-row';
    tr.dataset.chapIdx = String(idx);

    const tdCheck = document.createElement('td');
    tdCheck.className = 'col-check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = ch.included;

    const applyChapterClick = (e, fromCheckbox = false) => {
      if (e.shiftKey) {
        window.getSelection?.()?.removeAllRanges?.();
        const anchorIdx =
          state.lastClickedIdx !== -1 && state.lastClickedIdx < state.chapters.length
            ? state.lastClickedIdx
            : (visible[0]?.idx ?? 0);
        const anchorVisPos = visible.findIndex((item) => item.idx === anchorIdx);
        const rangeChapters = [];
        if (anchorVisPos !== -1) {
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
        let targetVal = fromCheckbox ? cb.checked : !ch.included;
        if (state.lastClickedChapState !== null && rangeChapters.length > 1) {
          const allMatchAnchor = rangeChapters.every((c) => c.included === state.lastClickedChapState);
          targetVal = allMatchAnchor ? !state.lastClickedChapState : state.lastClickedChapState;
        }
        for (const itemCh of rangeChapters) {
          itemCh.included = targetVal;
        }
        state.lastClickedIdx = idx;
        state.lastClickedChapState = targetVal;
        renderAllChapterViews();
      } else {
        const targetVal = fromCheckbox ? cb.checked : !ch.included;
        ch.included = targetVal;
        state.lastClickedIdx = idx;
        state.lastClickedChapState = targetVal;
        renderAllChapterViews();
      }
    };

    cb.addEventListener('click', (e) => {
      e.stopPropagation();
      applyChapterClick(e, true);
    });
    tr.addEventListener('click', (e) => {
      if (e.target.closest('input, button, a, select, textarea')) return;
      applyChapterClick(e, false);
    });
    tdCheck.appendChild(cb);

    const tdIdx = document.createElement('td');
    tdIdx.className = 'col-idx';
    tdIdx.textContent = String(idx + 1);

    const tdVol = document.createElement('td');
    tdVol.className = 'col-vol';
    const existingVols = getVolumeGroups().map((g) => g.volume);
    if (ch.volume && !existingVols.includes(ch.volume)) {
      existingVols.push(ch.volume);
    }
    const volSelect = document.createElement('select');
    volSelect.className = 'vol-inline-select';
    volSelect.setAttribute('aria-label', `Volume ${idx + 1}`);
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
    volSelect.value = ch.volume || existingVols[0] || 'Volume 01';
    volSelect.addEventListener('change', () => {
      if (volSelect.value === '__new__') {
        volSelect.value = ch.volume || 'Volume 01';
        openNewVolumeModal(idx);
        return;
      }
      assignChapterVolume(idx, volSelect.value);
    });
    tdVol.appendChild(volSelect);

    const tdTitle = document.createElement('td');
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
    if (ch.status === 'error' && ch.errorMsg) {
      const row = document.createElement('div');
      row.className = 'chap-issue-row';
      const errBtn = document.createElement('button');
      errBtn.type = 'button';
      errBtn.className = 'chap-issue-btn error';
      const shortErr = ch.errorMsg.length > 85 ? `${ch.errorMsg.slice(0, 82)}...` : ch.errorMsg;
      errBtn.textContent = t('chapErrorLink', { msg: shortErr });
      errBtn.title = ch.errorMsg;
      errBtn.addEventListener('click', () => jumpToLog(ch.logId));
      row.appendChild(errBtn);
      const openPage = createExternalLink(ch.url, t('chapOpenPage'), 'chap-open-link');
      if (openPage) row.appendChild(openPage);
      tdTitle.appendChild(row);
    } else if (ch.status === 'ok' && ch.warnings?.length) {
      const row = document.createElement('div');
      row.className = 'chap-issue-row';
      const warnBtn = document.createElement('button');
      warnBtn.type = 'button';
      warnBtn.className = 'chap-issue-btn warn';
      warnBtn.textContent = t('chapWarnLink', { count: ch.warnings.length });
      warnBtn.title = ch.warnings.map((w) => w.message).join('\n');
      warnBtn.addEventListener('click', () => jumpToLog(ch.warnings[0]?.logId));
      row.appendChild(warnBtn);
      const openPage = createExternalLink(ch.url, t('chapOpenPage'), 'chap-open-link');
      if (openPage) row.appendChild(openPage);
      tdTitle.appendChild(row);
    }

    const tdStatus = document.createElement('td');
    tdStatus.className = 'col-status';
    const statusWrap = document.createElement('div');
    statusWrap.className = 'chap-status-wrap';
    statusWrap.appendChild(buildStatusPill(ch));

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'btn ghost sm chap-preview-btn';
    createIconButtonContent(previewBtn, 'eye', t('btnPreviewShort'), { size: 14 });
    previewBtn.title = t('btnPreviewTitle');
    previewBtn.setAttribute('aria-label', `${t('btnPreviewTitle')}: ${ch.displayTitle}`);
    previewBtn.addEventListener('click', () => state.onOpenChapterPreview?.(idx));
    statusWrap.appendChild(previewBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn ghost sm chap-delete-btn';
    delBtn.appendChild(createIcon('trash', { size: 13 }));
    delBtn.title = t('btnDeleteChapterTitle');
    delBtn.setAttribute('aria-label', `${t('btnDeleteChapterTitle')}: ${ch.displayTitle}`);
    delBtn.disabled = Boolean(state.running || state.batchRunning);
    delBtn.addEventListener('click', () => deleteChapterAtIndex(idx));
    statusWrap.appendChild(delBtn);

    tdStatus.appendChild(statusWrap);
    tr.append(tdCheck, tdIdx, tdVol, tdTitle, tdStatus);
    fragment.appendChild(tr);
  });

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
  populateRangeSelects
});

export async function persistSessionSnapshot() {
  if (state.options.cacheTtlDays <= 0 || state.chapters.length === 0) return;
  await cacheStore.putSession({
    seriesKey: getCurrentSeriesKey(),
    metadata: {
      ...state.metadata,
      requiresTabRender: Boolean(state.seriesRequiresTab || state.metadata?.requiresTabRender)
    },
    parserId: state.activeParser?.id || 'auto',
    chapters: state.chapters,
    ttlDays: state.options.cacheTtlDays
  });
}

export async function getChapterFromCaches(ch, cacheKey) {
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
      state.chapterCache.set(resolvedKey, rec);
    }
  }
  return rec ? hydrateCachedChapter(ch, rec) : null;
}

export async function hydrateChaptersFromCache(chapters) {
  const keys = chapters.map((ch) => ch.pinnedCacheKey || getCacheKey(ch.url));
  const diskMap = await cacheStore.hasChapters(keys);
  return chapters.map((ch) => {
    const key = ch.pinnedCacheKey || getCacheKey(ch.url);
    const diskRec = diskMap.get(key);
    if (diskRec) {
      state.chapterCache.set(key, {
        chapterTitle: diskRec.chapterTitle,
        subtitle: diskRec.subtitle,
        contentXml: diskRec.contentXml,
        ...(diskRec.imageFallbacks ? { imageFallbacks: diskRec.imageFallbacks } : {})
      });
    }
    return {
      ...ch,
      status: state.chapterCache.has(key) ? 'ok' : 'pending',
      errorMsg: ''
    };
  });
}
