/**
 * Merge Open Tabs modal controller (Unify chapters/volumes/books or send tabs to Batch Queue).
 */
import { normalizeSpaces, normalizeUrl, sanitizeFilename } from '../../core/parser-engine.js';
import { genericHtmlParser } from '../../parsers/generic-html.js';
import { resolveParserForChapterUrl } from '../../parsers/index.js';
import { clearBatchQueue, loadTabsIntoBatchQueue } from '../export/batch-queue-ui.js';
import { openChapterPreviewForTarget } from '../book/chapter-modals.js';
import { populateRangeSelects, renderAllChapterViews } from '../book/chapters-ui.js';
import { generateDefaultCoverDataUrl } from '../book/cover-ui.js';
import { appendLog, hideBanner, showBanner } from '../ui/logger.js';
import { syncMetadataToUi } from '../settings/options-storage.js';
import { renderSmartAssistant } from '../assistant/smart-assistant-ui.js';
import { $, state, t } from '../state.js';

let mergeCandidates = [];

export function getMergeCandidates() {
  return mergeCandidates;
}

export function setMergeCandidates(list) {
  mergeCandidates = Array.isArray(list) ? list : [];
}

export async function queryMergeableTabs(allWindows = false) {
  let tabs = [];
  if (chrome?.tabs?.query) {
    tabs = await chrome.tabs.query(allWindows ? {} : { currentWindow: true });
    if ((!tabs || tabs.length === 0) && !allWindows) {
      tabs = await chrome.tabs.query({});
    }
  }
  const currentWorkspaceUrl = window.location.href.split('?')[0];
  return (tabs || [])
    .filter((tab) => {
      const u = tab.url || '';
      return /^https?:\/\//i.test(u) && !u.startsWith(currentWorkspaceUrl);
    })
    .map((tab, i) => {
      const cleanUrl = normalizeUrl(tab.url);
      const tabTitle = normalizeSpaces(tab.title) || cleanUrl;
      let host = '';
      try {
        host = new URL(cleanUrl).hostname;
      } catch {
        host = cleanUrl;
      }
      return {
        uid: `${tab.id ?? 'x'}_${i}`,
        tabId: typeof tab.id === 'number' ? tab.id : null,
        url: cleanUrl,
        host,
        title: tabTitle,
        customVolume: `Volume ${String(i + 1).padStart(2, '0')}`,
        included: true
      };
    });
}

function getMergePrimaryMode() {
  return document.querySelector('input[name="merge-primary-mode"]:checked')?.value || 'unify';
}

function updateMergeTabsHeaderState() {
  const total = mergeCandidates.length;
  const selectedCount = mergeCandidates.filter((item) => item.included).length;
  $('merge-tabs-summary').textContent = t('mergeTabsSummary', {
    total,
    selected: selectedCount
  });
  $('merge-select-all').checked = total > 0 && selectedCount === total;
  $('merge-select-all').indeterminate = selectedCount > 0 && selectedCount < total;

  const primaryMode = getMergePrimaryMode();
  const isBatch = primaryMode === 'batch';
  $('merge-unify-config').classList.toggle('hidden', isBatch);
  $('merge-primary-mode-desc').textContent = t(isBatch ? 'mergeModeBatchDesc' : 'mergeModeUnifyDesc');

  const confirmBtn = $('btn-confirm-merge-tabs');
  confirmBtn.disabled = selectedCount === 0;
  confirmBtn.textContent = `${t(isBatch ? 'btnConfirmMergeBatch' : 'btnConfirmMergeTabs')} (${selectedCount})`;

  const mode = $('merge-organize-mode').value || 'same-book';
  $('merge-collection-wrap').classList.toggle('hidden', isBatch || mode === 'separate-books');
}

export function renderMergeTabsList() {
  const listEl = $('merge-tabs-list');
  const primaryMode = getMergePrimaryMode();
  const mode = $('merge-organize-mode').value || 'same-book';
  const frag = document.createDocumentFragment();

  mergeCandidates.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = item.included ? 'merge-tab-row' : 'merge-tab-row unchecked';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = item.included;
    cb.addEventListener('change', () => {
      item.included = cb.checked;
      row.classList.toggle('unchecked', !item.included);
      updateMergeTabsHeaderState();
    });

    const idxSpan = document.createElement('span');
    idxSpan.className = 'merge-tab-idx';
    idxSpan.textContent = `#${idx + 1}`;

    const mainCol = document.createElement('div');
    mainCol.className = 'merge-tab-main';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.value = item.title;
    titleInput.addEventListener('input', () => {
      item.title = titleInput.value;
    });
    const hostSpan = document.createElement('span');
    hostSpan.className = 'merge-tab-host';
    hostSpan.textContent = `${item.host} — ${item.url}`;
    hostSpan.title = item.url;
    mainCol.append(titleInput, hostSpan);

    const volInput = document.createElement('input');
    volInput.type = 'text';
    volInput.className = 'merge-tab-vol';
    if (primaryMode === 'batch') {
      volInput.classList.add('hidden');
    } else if (mode === 'same-book') {
      volInput.value = 'Volume 01';
      volInput.disabled = true;
    } else if (mode === 'separate-books') {
      volInput.value = item.customBookTitle ?? item.title;
      volInput.disabled = false;
      volInput.addEventListener('input', () => {
        item.customBookTitle = volInput.value;
      });
    } else {
      volInput.value = item.customVolume;
      volInput.disabled = false;
      volInput.addEventListener('input', () => {
        item.customVolume = volInput.value;
      });
    }

    const actions = document.createElement('div');
    actions.className = 'merge-tab-actions';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'btn ghost sm';
    upBtn.textContent = '↑';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => {
      if (idx === 0) return;
      [mergeCandidates[idx - 1], mergeCandidates[idx]] = [mergeCandidates[idx], mergeCandidates[idx - 1]];
      renderMergeTabsList();
    });

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'btn ghost sm';
    downBtn.textContent = '↓';
    downBtn.disabled = idx === mergeCandidates.length - 1;
    downBtn.addEventListener('click', () => {
      if (idx >= mergeCandidates.length - 1) return;
      [mergeCandidates[idx], mergeCandidates[idx + 1]] = [mergeCandidates[idx + 1], mergeCandidates[idx]];
      renderMergeTabsList();
    });

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'btn ghost sm';
    eyeBtn.textContent = t('btnPreviewShort');
    eyeBtn.title = t('btnPreviewTitle');
    eyeBtn.addEventListener('click', () => {
      const targetParser = resolveParserForChapterUrl(
        item.url,
        genericHtmlParser,
        state.options.parserId || 'auto',
        item.url
      );
      openChapterPreviewForTarget(
        {
          url: item.url,
          tabId: item.tabId,
          displayTitle: normalizeSpaces(item.title) || item.url,
          readOnlyPreview: true
        },
        targetParser,
        { readOnly: true }
      );
    });

    actions.append(upBtn, downBtn, eyeBtn);
    row.append(cb, idxSpan, mainCol, volInput, actions);
    frag.appendChild(row);
  });

  listEl.replaceChildren(frag);
  updateMergeTabsHeaderState();
}

export async function applyMergedTabsSelection() {
  if (state.running || state.batchRunning) {
    showBanner(t('msgLoadBlockedExportRunning'), 'error');
    return;
  }
  const chosen = mergeCandidates.filter((item) => item.included);
  if (chosen.length === 0) {
    showBanner(t('msgNoTabsSelected'), 'error');
    return;
  }

  const primaryMode = getMergePrimaryMode();
  if (primaryMode === 'batch') {
    $('merge-tabs-modal').close('confirm');
    await loadTabsIntoBatchQueue(chosen);
    return;
  }

  clearBatchQueue();
  const mode = $('merge-organize-mode').value || 'same-book';
  const rawBookTitle = normalizeSpaces($('merge-collection-title').value);
  const fallbackTitle =
    state.options.uiLang === 'en'
      ? `Open Tabs Anthology (${chosen.length})`
      : `Coletânea de Abas (${chosen.length})`;
  const defaultTitle = rawBookTitle || fallbackTitle;

  const defaultCover = generateDefaultCoverDataUrl({ title: defaultTitle, author: 'WebPullBook' });
  state.activeParser = genericHtmlParser;
  state.seriesRequiresTab = false;
  state.smartDiagnostics = null;
  state.smartAssistantOpen = false;
  state.metadata = {
    startingUrl: chosen[0].url,
    isMergedTabs: true,
    title: defaultTitle,
    author: 'WebPullBook',
    language: state.options.uiLang === 'en' ? 'en' : 'pt',
    filename: sanitizeFilename(defaultTitle, true),
    coverUrl: defaultCover,
    coverThumbUrl: defaultCover,
    genres: [],
    synopsis: chosen.map((tab, i) => `${i + 1}. ${normalizeSpaces(tab.title) || tab.url}`).join('\n'),
    status: `${chosen.length} tabs`,
    separateBooksMode: mode === 'separate-books'
  };

  state.chapters = chosen.map((tab, i) => {
    const cleanTitle = normalizeSpaces(tab.title) || tab.url;
    let volumeLabel = 'Volume 01';
    if (mode === 'same-book-volumes') {
      volumeLabel = normalizeSpaces(tab.customVolume) || `Volume ${String(i + 1).padStart(2, '0')}`;
    } else if (mode === 'separate-books') {
      volumeLabel = normalizeSpaces(tab.customBookTitle || tab.title) || `Livro ${String(i + 1).padStart(2, '0')}`;
    }
    return {
      id: `ch_${i + 1}`,
      index: i + 1,
      url: tab.url,
      tabId: tab.tabId,
      numText: `${i + 1}`,
      titleText: cleanTitle,
      dateText: '',
      displayTitle: mode === 'separate-books' ? cleanTitle : `${i + 1}. ${cleanTitle}`,
      volume: volumeLabel,
      included: true,
      status: 'pending',
      errorMsg: ''
    };
  });

  const targetPackRadio =
    mode === 'separate-books'
      ? document.querySelector('input[name="pack-mode"][value="by-volume"]')
      : document.querySelector('input[name="pack-mode"][value="single"]');
  if (targetPackRadio) targetPackRadio.checked = true;

  state.volumeFilter = null;
  state.lastClickedIdx = -1;
  state.lastClickedChapState = null;
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = null;
  syncMetadataToUi();
  populateRangeSelects();
  renderAllChapterViews();
  renderSmartAssistant();

  $('merge-tabs-modal').close('confirm');
  appendLog(`Modo Juntar Abas: ${chosen.length} aba(s) carregadas (${mode}).`);
  showBanner(t('msgTabsMerged', { count: chosen.length }), 'success');
}

export async function handleMergeOpenTabs() {
  hideBanner();
  try {
    const allWindows = $('merge-all-windows').checked;
    const detected = await queryMergeableTabs(allWindows);
    if (detected.length === 0) {
      showBanner(t('msgNoTabsFound'), 'error');
      return;
    }

    mergeCandidates = detected;
    $('merge-collection-title').value =
      state.options.uiLang === 'en'
        ? `Open Tabs Anthology (${detected.length})`
        : `Coletânea de Abas (${detected.length})`;
    renderMergeTabsList();
    $('merge-tabs-modal').showModal();
  } catch (err) {
    appendLog(`Erro ao juntar abas: ${err.message}`, 'error');
    showBanner(`Erro: ${err.message}`, 'error');
  }
}
