/**
 * Volume grouping, chip filtering, automatic volume redetection, and volume assignment modal.
 */
import { canUseTabScripting, extractVolumeLabel, normalizeUrl } from '../../core/parser-engine.js';
import { loadSeriesWithParser } from '../../parsers/index.js';
import { $, applyResolvedPackMode, state, t } from '../state.js';
import { appendLog, showBanner } from '../ui/logger.js';
import { readOptionsFromUi } from '../settings/options-storage.js';

let pendingNewVolumeChapIdx = -1;
let volumeHooks = {
  renderAllChapterViews: null,
  syncChapterSelectionViews: null,
  populateRangeSelects: null
};

export function registerVolumeUiHooks(hooks = {}) {
  volumeHooks = { ...volumeHooks, ...hooks };
}

export function getVolumeGroups() {
  const map = new Map();
  for (const ch of state.chapters) {
    const vol = ch.volume || 'Volume 01';
    if (!map.has(vol)) map.set(vol, []);
    map.get(vol).push(ch);
  }
  return Array.from(map.entries()).map(([volume, chapters]) => ({ volume, chapters }));
}

function extractChapterNumberHint(ch) {
  const txt = `${ch?.numText || ''} ${ch?.displayTitle || ch?.titleText || ''}`;
  const m = txt.match(/(?:cap[íi]tulo|cap\.?|chapter|ch\.?|epis[óo]dio|ep\.?|#)\s*(\d+)/i) || txt.match(/^(\d+)\b/);
  if (m) return parseInt(m[1], 10);
  const urlStr = String(ch?.url || '');
  const tail = urlStr.match(/(\d+)(?:\/|\.html?)?(?:[?#].*)?$/i);
  return tail ? parseInt(tail[1], 10) : null;
}

export async function handleRedetectVolumes() {
  if (state.chapters.length === 0) {
    showBanner(t('msgRedetectNoChapters'), 'info');
    return;
  }

  readOptionsFromUi();
  const btn = $('btn-redetect-volumes');
  btn.disabled = true;
  btn.textContent = t('btnRedetectingVolumes');

  try {
    const volumeByUrl = new Map();

    if (state.metadata.startingUrl && /^https?:\/\//i.test(state.metadata.startingUrl)) {
      try {
        const tryStatic = await loadSeriesWithParser(state.metadata.startingUrl, {
          ...state.options,
          onLog: appendLog
        });
        const staticVols = new Set((tryStatic.series.chapters || []).map((c) => c.volume || 'Volume 01'));
        let bestChapters = tryStatic.series.chapters || [];

        if (staticVols.size <= 1 && !state.options.renderWithTab && canUseTabScripting()) {
          try {
            const trySpa = await loadSeriesWithParser(state.metadata.startingUrl, {
              ...state.options,
              renderWithTab: true,
              onLog: appendLog
            });
            const spaVols = new Set((trySpa.series.chapters || []).map((c) => c.volume || 'Volume 01'));
            if (spaVols.size > staticVols.size) {
              bestChapters = trySpa.series.chapters || [];
              state.seriesRequiresTab = true;
            }
          } catch {
            // Keep static detection if SPA retry fails
          }
        }

        for (const fresh of bestChapters) {
          if (fresh.url && fresh.volume) {
            volumeByUrl.set(normalizeUrl(fresh.url), fresh.volume);
          }
        }
      } catch (err) {
        appendLog(`Aviso: erro ao re-escanear página da obra para volumes: ${err.message}`, 'warn');
      }
    }

    for (const ch of state.chapters) {
      const matchedVol = volumeByUrl.get(normalizeUrl(ch.url));
      const inferred = extractVolumeLabel('', `${ch.numText || ''} ${ch.displayTitle || ch.titleText || ''}`, ch.url);
      if (matchedVol && matchedVol !== 'Volume 01') {
        ch.volume = matchedVol;
      } else if (inferred && inferred !== 'Volume 01') {
        ch.volume = inferred;
      } else if (matchedVol) {
        ch.volume = matchedVol;
      }
    }

    if (new Set(state.chapters.map((c) => c.volume || 'Volume 01')).size <= 1 && state.chapters.length >= 4) {
      let currentVol = 1;
      let prevNum = null;
      const inferredList = [];
      for (const ch of state.chapters) {
        const num = extractChapterNumberHint(ch);
        if (num === 1 && prevNum !== null && prevNum >= 3) {
          currentVol += 1;
        }
        inferredList.push(`Volume ${String(currentVol).padStart(2, '0')}`);
        if (num !== null) prevNum = num;
      }
      if (currentVol > 1) {
        state.chapters.forEach((ch, idx) => {
          ch.volume = inferredList[idx];
        });
      }
    }

    state.volumeFilter = null;
    const totalVols = getVolumeGroups().length;
    applyResolvedPackMode(totalVols);

    volumeHooks.renderAllChapterViews?.();
    volumeHooks.populateRangeSelects?.();
    appendLog(`[PARSE] Re-detecção de volumes concluída: ${totalVols} volume(s).`);
    showBanner(t('msgVolumesRedetected', { count: totalVols }), totalVols > 1 ? 'success' : 'info');
  } finally {
    btn.disabled = false;
    btn.textContent = t('btnRedetectVolumes');
  }
}

export function toggleAllVolumesSelection() {
  if (state.chapters.length === 0) return;
  const allSelected = state.chapters.every((c) => c.included);
  const nextVal = !allSelected;
  for (const ch of state.chapters) {
    ch.included = nextVal;
  }
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = nextVal;
  (volumeHooks.syncChapterSelectionViews || volumeHooks.renderAllChapterViews)?.();
}

export function renderVolumeChips() {
  const container = $('volume-chips');
  const groups = getVolumeGroups();
  $('volume-summary').textContent = groups.length ? t('volumesDetected', { count: groups.length }) : '';
  $('btn-filter-clear-vol').classList.toggle('hidden', !state.volumeFilter);

  const toggleAllBtn = $('btn-toggle-all-volumes');
  if (toggleAllBtn) {
    toggleAllBtn.disabled = groups.length === 0;
    const allSelected = state.chapters.length > 0 && state.chapters.every((c) => c.included);
    toggleAllBtn.textContent = allSelected ? t('btnUnselectAll') : t('btnSelectAll');
  }

  if (groups.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'muted sm';
    empty.textContent = t('volumesEmpty');
    container.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();

  groups.forEach((grp, volIdx) => {
    const selectedCount = grp.chapters.filter((c) => c.included).length;
    const allSel = selectedCount === grp.chapters.length;
    const partialSel = selectedCount > 0 && selectedCount < grp.chapters.length;

    const chip = document.createElement('div');
    chip.className = `vol-chip${allSel ? ' selected' : partialSel ? ' partial' : ''}`;
    chip.dataset.volIdx = String(volIdx);

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = allSel;
    cb.indeterminate = partialSel;
    cb.title = grp.volume;

    const applyVolumeClick = (e, fromCheckbox = false) => {
      if (e.shiftKey) {
        window.getSelection?.()?.removeAllRanges?.();
        const anchorIdx =
          state.lastClickedVolIdx !== -1 && state.lastClickedVolIdx < groups.length
            ? state.lastClickedVolIdx
            : 0;
        const start = Math.min(anchorIdx, volIdx);
        const end = Math.max(anchorIdx, volIdx);
        let targetVal = fromCheckbox ? cb.checked : !allSel;
        if (state.lastClickedVolState !== null && start !== end) {
          const allMatchAnchor = groups
            .slice(start, end + 1)
            .every((g) => g.chapters.every((c) => c.included === state.lastClickedVolState));
          targetVal = allMatchAnchor ? !state.lastClickedVolState : state.lastClickedVolState;
        }
        for (let v = start; v <= end; v++) {
          for (const ch of groups[v].chapters) {
            ch.included = targetVal;
          }
        }
        state.lastClickedVolIdx = volIdx;
        state.lastClickedVolState = targetVal;
        (volumeHooks.syncChapterSelectionViews || volumeHooks.renderAllChapterViews)?.();
      } else {
        const targetVal = fromCheckbox ? cb.checked : !allSel;
        for (const ch of grp.chapters) {
          ch.included = targetVal;
        }
        state.lastClickedVolIdx = volIdx;
        state.lastClickedVolState = targetVal;
        (volumeHooks.syncChapterSelectionViews || volumeHooks.renderAllChapterViews)?.();
      }
    };

    cb.addEventListener('click', (e) => {
      e.stopPropagation();
      applyVolumeClick(e, true);
    });

    const labelSpan = document.createElement('span');
    labelSpan.className = 'vol-chip-label';
    labelSpan.textContent = `${grp.volume} (${selectedCount}/${grp.chapters.length})`;

    chip.addEventListener('click', (e) => {
      if (e.target === cb || e.target.closest('.vol-filter-btn')) return;
      applyVolumeClick(e, false);
    });

    chip.append(cb, labelSpan);

    if (groups.length > 1) {
      const filterBtn = document.createElement('button');
      filterBtn.type = 'button';
      filterBtn.className = `vol-filter-btn${state.volumeFilter === grp.volume ? ' active' : ''}`;
      filterBtn.textContent = t('btnVolFilterShort');
      filterBtn.title = t('volFilterBtnTitle');
      filterBtn.setAttribute('aria-label', `${t('volFilterBtnTitle')}: ${grp.volume}`);
      filterBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.volumeFilter = state.volumeFilter === grp.volume ? null : grp.volume;
        volumeHooks.renderAllChapterViews?.();
      });
      chip.appendChild(filterBtn);
    }

    fragment.appendChild(chip);
  });

  container.replaceChildren(fragment);
}

export function assignChapterVolume(idx, newVolumeName) {
  const ch = state.chapters[idx];
  if (!ch) return;
  const prevVol = ch.volume;
  ch.volume = String(newVolumeName || '').trim() || 'Volume 01';
  if (
    state.volumeFilter &&
    state.volumeFilter === prevVol &&
    !state.chapters.some((c) => c.volume === state.volumeFilter)
  ) {
    state.volumeFilter = null;
  }
  volumeHooks.renderAllChapterViews?.();
  volumeHooks.populateRangeSelects?.();
}

export function openNewVolumeModal(chapIdx) {
  pendingNewVolumeChapIdx = chapIdx;
  const dialog = $('new-volume-modal');
  const input = $('new-volume-input');
  if (!dialog || !input) return;
  const nextNum = getVolumeGroups().length + 1;
  input.value = `Volume ${String(nextNum).padStart(2, '0')}`;
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  input.focus();
  input.select?.();
}

export function confirmNewVolumeModal() {
  const dialog = $('new-volume-modal');
  const input = $('new-volume-input');
  const name = (input?.value || '').trim();
  if (pendingNewVolumeChapIdx >= 0 && name) {
    assignChapterVolume(pendingNewVolumeChapIdx, name);
  }
  pendingNewVolumeChapIdx = -1;
  if (dialog?.open) dialog.close('confirm');
  else dialog?.removeAttribute?.('open');
}
