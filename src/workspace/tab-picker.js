import { normalizeSpaces, normalizeUrl, sanitizeFilename } from '../core/parser-engine.js';
import { genericHtmlParser } from '../parsers/generic-html.js';
import { resolveParserForChapterUrl } from '../parsers/index.js';
import { $, normalizeRuleDomain, state, t } from './state.js';
import { appendLog, hideBanner, showBanner } from './logger.js';
import { readOptionsFromUi, saveOptions, syncMetadataToUi } from './options-storage.js';
import { populateRangeSelects, renderAllChapterViews } from './chapters-ui.js';
import { openChapterPreviewForTarget } from './chapter-modals.js';
import { generateDefaultCoverDataUrl } from './cover-ui.js';
import { clearBatchQueue, loadTabsIntoBatchQueue } from './batch-queue-ui.js';
import { renderSmartAssistant } from './smart-assistant-ui.js';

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

export function injectWebPullBookPicker(requestId, hudHintText, cancelText, mode, uiStrings = {}) {
  if (typeof window.__wpbPickerCleanup === 'function') {
    window.__wpbPickerCleanup();
  }

  const UTILITY_RX =
    /^(?:flex|inline-flex|grid|block|inline-block|hidden|relative|absolute|fixed|sticky|prose|container|mx-auto|(?:m|p|px|py|pt|pb|pl|pr|mt|mb|ml|mr|gap|space-[xy]|w|h|min-w|min-h|max-w|max-h|text|bg|border|rounded|shadow|overflow|items|justify|self|col|row|z)-.+|_[a-zA-Z0-9_-]{4,}|[a-zA-Z0-9-]+_[a-zA-Z0-9]{5,})$/;
  const esc = (v) =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(v)
      : String(v).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  const stableId = (id) => Boolean(id) && !/^\d/.test(id) && !/^:?r\d+:?$/i.test(id) && !/_[a-zA-Z0-9]{6,}$/.test(id);
  const simpleSel = (el) => {
    if (!el || el.nodeType !== 1) return '';
    const tag = el.tagName.toLowerCase();
    const id = el.getAttribute('id') || '';
    if (stableId(id)) return `#${esc(id)}`;
    const raw = typeof el.className === 'string' ? el.className : el.getAttribute('class') || '';
    const classes = raw
      .trim()
      .split(/\s+/)
      .filter((c) => c && !UTILITY_RX.test(c) && !c.startsWith('wpb-'));
    if (classes.length > 0) return `${tag}.${classes.slice(0, 2).map(esc).join('.')}`;
    return tag;
  };
  const isRowLike = (el) => {
    if (!el || el === document.body || el === document.documentElement) return false;
    try {
      if (typeof getComputedStyle === 'function' && getComputedStyle(el).cursor === 'pointer') {
        return true;
      }
    } catch {
      // ignore
    }
    const parent = el.parentElement;
    if (!parent || parent === document.body) return false;
    const sameTagSiblings = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
    return sameTagSiblings.length >= 3;
  };
  const pickTargetEl = (rawEl) => {
    const el = rawEl;
    if (mode === 'list' || mode === 'next') {
      const a = el?.closest?.('a[href]');
      if (a && !hud.contains(a)) return a;
      const interactive = el?.closest?.('[data-href], [data-url], button, [role="button"], li, tr');
      if (interactive && !hud.contains(interactive)) return interactive;
      if (mode === 'list') {
        let cur = el;
        for (let d = 0; d < 5 && cur && cur !== document.body && cur !== document.documentElement; d++) {
          if (!hud.contains(cur) && isRowLike(cur)) return cur;
          cur = cur.parentElement;
        }
        const container = el?.closest?.('ul, ol, table, section, .chapter-list, .chapters, #chapter-list, div');
        if (container && container.querySelectorAll('a[href]').length >= 2) return container;
      }
    } else if (mode === 'content') {
      if (el?.matches?.('p, span, strong, em, b, i') && el.parentElement) {
        const proseWrap = el.closest('article, main, .chapter-content, .epcontent, .entry-content, div, section');
        if (proseWrap) return proseWrap;
      }
    }
    return el;
  };
  const buildSelector = (targetEl) => {
    if (!targetEl || targetEl.nodeType !== 1) return '';
    const base = simpleSel(targetEl);
    if (mode !== 'list') {
      try {
        if (base && document.querySelectorAll(base).length === 1) return base;
      } catch {
        // continue building chain
      }
    }
    const parts = [base];
    let cur = targetEl.parentElement;
    for (let i = 0; i < 3 && cur && cur.tagName.toLowerCase() !== 'html'; i++) {
      const pSel = simpleSel(cur);
      parts.unshift(pSel);
      const joined = parts.join(' > ');
      if (mode === 'list') {
        const listSel = `${pSel.startsWith('#') || pSel.includes('.') ? `${pSel} ${base}` : joined} a[href]`;
        try {
          if (document.querySelectorAll(listSel).length >= 2) return listSel;
        } catch {
          // continue
        }
      } else {
        try {
          if (document.querySelectorAll(joined).length === 1) return joined;
        } catch {
          // continue
        }
      }
      if (pSel.startsWith('#') || cur.tagName.toLowerCase() === 'body') break;
      cur = cur.parentElement;
    }
    return mode === 'list' ? `${parts.join(' > ')} a[href]` : parts.join(' > ');
  };

  const urlTpl = (href) => {
    try {
      const u = new URL(href, window.location.href);
      const segs = u.pathname.split('/').filter(Boolean);
      const norm = segs.map((s, idx) => {
        if (/^\d+$/.test(s)) return '{N}';
        if (/\d+/.test(s)) return s.replace(/\d+/g, '{N}');
        return idx === segs.length - 1 ? '{S}' : s.toLowerCase();
      });
      return `${u.origin}/${norm.join('/')}`;
    } catch {
      return '';
    }
  };
  const relSig = (anchor, box) => {
    const segs = [];
    let cur = anchor;
    for (let d = 0; d < 6 && cur && cur !== box; d++) {
      const tName = cur.tagName?.toLowerCase() || '';
      const rawCls = typeof cur.className === 'string' ? cur.className : cur.getAttribute?.('class') || '';
      const cls = rawCls
        .trim()
        .split(/\s+/)
        .filter((c) => c && !UTILITY_RX.test(c) && !c.startsWith('wpb-'))
        .slice(0, 2)
        .join('.');
      segs.unshift(cls ? `${tName}.${cls}` : tName);
      cur = cur.parentElement;
    }
    return segs.join('>');
  };
  const findLca = (a, b) => {
    const set = new Set();
    let cur = a;
    while (cur) {
      set.add(cur);
      cur = cur.parentElement;
    }
    cur = b;
    while (cur) {
      if (set.has(cur)) return cur;
      cur = cur.parentElement;
    }
    return document.body;
  };

  const styleTag = document.createElement('style');
  styleTag.id = 'wpb-picker-style';
  styleTag.textContent =
    '[data-wpb-pick-match="1"]{outline:2px solid #22c55e!important;background:rgba(34,197,94,0.16)!important;border-radius:3px!important;}';
  document.head?.appendChild(styleTag);

  const overlay = document.createElement('div');
  Object.assign(overlay.style, {
    position: 'fixed',
    pointerEvents: 'none',
    zIndex: '2147483646',
    border: '2px solid #2563eb',
    background: 'rgba(37, 99, 235, 0.14)',
    borderRadius: '4px',
    display: 'none'
  });

  const hud = document.createElement('div');
  hud.id = 'wpb-picker-hud';
  Object.assign(hud.style, {
    position: 'fixed',
    top: '12px',
    left: '50%',
    transform: 'translateX(-50%)',
    maxWidth: 'calc(100vw - 24px)',
    boxSizing: 'border-box',
    zIndex: '2147483647',
    background: '#111827',
    color: '#f9fafb',
    padding: '8px 14px',
    borderRadius: '10px',
    font: '600 13px/1.35 system-ui, sans-serif',
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    textAlign: 'center',
    gap: '8px',
    boxShadow: '0 8px 28px rgba(0,0,0,.35)'
  });

  const mkHudBtn = (text, bg = '#374151') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    Object.assign(b.style, {
      background: bg,
      color: '#fff',
      border: 'none',
      borderRadius: '6px',
      padding: '5px 10px',
      cursor: 'pointer',
      font: '600 12px/1 system-ui, sans-serif'
    });
    return b;
  };

  const hudLabel = document.createElement('span');
  hudLabel.style.overflowWrap = 'anywhere';
  hudLabel.textContent = hudHintText;

  const confirmBtn = mkHudBtn(uiStrings.done || 'Done', '#16a34a');
  const refineBtn = mkHudBtn(uiStrings.refine || 'Refine (2nd)', '#2563eb');
  const scopeUpBtn = mkHudBtn(uiStrings.scopeUp || '+ Scope', '#374151');
  const scopeDownBtn = mkHudBtn(uiStrings.scopeDown || '- Scope', '#374151');
  const backBtn = mkHudBtn(uiStrings.backToApp || 'Paste 1st ch. in WebPullBook', '#2563eb');
  const pauseBtn = mkHudBtn(uiStrings.pause || 'Pause picking', '#374151');
  const cancelBtn = mkHudBtn(cancelText, '#374151');
  for (const b of [confirmBtn, refineBtn, scopeUpBtn, scopeDownBtn, backBtn]) {
    b.style.display = 'none';
  }
  hud.append(hudLabel, confirmBtn, refineBtn, scopeUpBtn, scopeDownBtn, backBtn, pauseBtn, cancelBtn);
  document.documentElement.append(overlay, hud);

  let activeTarget = null;
  let listPreview = null; // { firstAnchor, secondAnchor, container, selector, matches }
  let singlePreview = null; // { target, selector } for content / exclude / next
  let awaitingSecond = false;
  let isPaused = false;
  let noHrefPreview = false;
  let lastNoHrefCount = 0;
  let savedHudLabel = hudHintText;

  const clearHighlights = () => {
    for (const m of document.querySelectorAll('[data-wpb-pick-match]')) {
      m.removeAttribute('data-wpb-pick-match');
    }
  };

  const applySinglePreview = (targetEl) => {
    if (!targetEl || targetEl === document.body || targetEl === document.documentElement || hud.contains(targetEl)) return;
    clearHighlights();
    targetEl.setAttribute('data-wpb-pick-match', '1');
    const selector = buildSelector(targetEl);
    singlePreview = { target: targetEl, selector };
    listPreview = null;
    noHrefPreview = false;
    overlay.style.display = 'none';
    hudLabel.textContent = (uiStrings.singleSelected || 'Selected: {selector}').replace(
      '{selector}',
      selector || targetEl.tagName.toLowerCase()
    );
    savedHudLabel = hudLabel.textContent;
    confirmBtn.textContent = uiStrings.done || 'Done';
    confirmBtn.style.display = '';
    refineBtn.style.display = 'none';
    const allowScope = mode === 'content' || mode === 'exclude';
    scopeUpBtn.style.display = allowScope ? '' : 'none';
    scopeDownBtn.style.display = allowScope ? '' : 'none';
    backBtn.style.display = 'none';
  };

  const applyListPreview = (container, firstAnchor, secondAnchor = null) => {
    clearHighlights();
    singlePreview = null;
    noHrefPreview = false;
    const tpls = new Set([urlTpl(firstAnchor?.href || '')]);
    const sigs = new Set([relSig(firstAnchor, container)]);
    if (secondAnchor) {
      tpls.add(urlTpl(secondAnchor.href || ''));
      sigs.add(relSig(secondAnchor, container));
    }
    const allLinks = Array.from(container.querySelectorAll('a[href]')).filter((a) => !hud.contains(a));
    const filtered = allLinks.filter((a) => tpls.has(urlTpl(a.href)) || sigs.has(relSig(a, container)));
    const matches = filtered.length >= 2 ? filtered : allLinks;
    for (const a of matches) {
      a.setAttribute('data-wpb-pick-match', '1');
    }
    const containerDesc = simpleSel(container);
    let sel = `${containerDesc} a[href]`;
    const parts = [containerDesc];
    let p = container.parentElement;
    for (let d = 0; d < 2 && p && p !== document.body && p !== document.documentElement; d++) {
      try {
        if (document.querySelectorAll(sel).length === matches.length) break;
      } catch {
        // continue
      }
      parts.unshift(simpleSel(p));
      sel = `${parts.join(' > ')} a[href]`;
      p = p.parentElement;
    }

    listPreview = { firstAnchor, secondAnchor, container, selector: sel, matches };
    overlay.style.display = 'none';
    const countStr = String(matches.length);
    hudLabel.textContent = (uiStrings.liveFound || '{count} chapters highlighted').replace('{count}', countStr);
    savedHudLabel = hudLabel.textContent;
    confirmBtn.textContent = (uiStrings.confirm || 'Done ({count})').replace('{count}', countStr);
    confirmBtn.style.display = '';
    refineBtn.style.display = '';
    scopeUpBtn.style.display = '';
    scopeDownBtn.style.display = '';
    backBtn.style.display = 'none';
  };

  const cleanup = () => {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    clearHighlights();
    styleTag.remove();
    overlay.remove();
    hud.remove();
    delete window.__wpbPickerCleanup;
  };
  window.__wpbPickerCleanup = cleanup;

  const onMove = (e) => {
    if (isPaused || hud.contains(e.target) || (listPreview && !awaitingSecond) || noHrefPreview) {
      overlay.style.display = 'none';
      return;
    }
    const target = pickTargetEl(e.target);
    if (!target || target === document.documentElement) return;
    activeTarget = target;
    const rect = target.getBoundingClientRect();
    Object.assign(overlay.style, {
      display: 'block',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`
    });
    if (!listPreview && !singlePreview) {
      const previewSel = buildSelector(target);
      hudLabel.textContent = previewSel ? `${hudHintText} -> ${previewSel}` : hudHintText;
    }
  };

  const safeSendMessage = (payload) => {
    try {
      Promise.resolve(chrome.runtime.sendMessage(payload)).catch(() => {});
    } catch {
      // ignore closed extension context
    }
  };

  const togglePause = () => {
    isPaused = !isPaused;
    if (isPaused) {
      overlay.style.display = 'none';
      if (!listPreview && !singlePreview && !noHrefPreview) {
        savedHudLabel = hudHintText;
      } else {
        savedHudLabel = hudLabel.textContent;
      }
      pauseBtn.textContent = uiStrings.resume || 'Resume picking';
      pauseBtn.style.background = '#2563eb';
      hudLabel.textContent =
        uiStrings.pausedHint || 'Picking paused — interact with the page (close popups/ads), then click Resume picking.';
    } else {
      pauseBtn.textContent = uiStrings.pause || 'Pause picking';
      pauseBtn.style.background = '#374151';
      hudLabel.textContent = savedHudLabel || hudHintText;
    }
  };

  pauseBtn.addEventListener('click', togglePause);

  confirmBtn.addEventListener('click', () => {
    if (listPreview) {
      const selector = listPreview.selector;
      const matchedCount = listPreview.matches.length;
      cleanup();
      safeSendMessage({ type: 'wpb-selector-picked', requestId, selector, matchedCount, autoReload: true });
      return;
    }
    if (singlePreview) {
      const selector = singlePreview.selector;
      cleanup();
      safeSendMessage({ type: 'wpb-selector-picked', requestId, selector });
    }
  });

  refineBtn.addEventListener('click', () => {
    if (!listPreview) return;
    awaitingSecond = true;
    hudLabel.textContent = uiStrings.secondHint || 'Click the 2nd chapter on the page to refine.';
  });

  scopeUpBtn.addEventListener('click', () => {
    if (singlePreview) {
      const p = singlePreview.target?.parentElement;
      if (p && p !== document.body && p !== document.documentElement && !hud.contains(p)) {
        applySinglePreview(p);
      }
      return;
    }
    if (!listPreview?.container?.parentElement || listPreview.container.parentElement === document.documentElement) return;
    applyListPreview(listPreview.container.parentElement, listPreview.firstAnchor, listPreview.secondAnchor);
  });

  scopeDownBtn.addEventListener('click', () => {
    if (singlePreview) {
      const children = Array.from(singlePreview.target?.children || []).filter((c) => !hud.contains(c));
      const nextChild = children.find((c) => (c.textContent || '').trim().length > 0) || children[0];
      if (nextChild) applySinglePreview(nextChild);
      return;
    }
    if (!listPreview?.container || !listPreview.firstAnchor) return;
    let cur = listPreview.firstAnchor.parentElement;
    while (cur && cur.parentElement && cur.parentElement !== listPreview.container) {
      cur = cur.parentElement;
    }
    if (cur && cur !== listPreview.firstAnchor && cur.querySelectorAll('a[href]').length >= 2) {
      applyListPreview(cur, listPreview.firstAnchor, listPreview.secondAnchor);
    }
  });

  backBtn.addEventListener('click', () => {
    const matchedCount = lastNoHrefCount;
    cleanup();
    safeSendMessage({ type: 'wpb-selector-no-href', requestId, matchedCount });
  });

  const onClick = (e) => {
    if (hud.contains(e.target)) return;
    if (isPaused || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const target = activeTarget || pickTargetEl(e.target);

    if (mode === 'list') {
      const clickedAnchor = target?.matches?.('a[href]')
        ? target
        : target?.querySelector?.('a[href]') || target?.closest?.('a[href]');
      if (!clickedAnchor) {
        clearHighlights();
        singlePreview = null;
        const dataLinkEl =
          target?.closest?.('[data-href], [data-url]') || target?.querySelector?.('[data-href], [data-url]');
        if (dataLinkEl && dataLinkEl.parentElement) {
          const dataParent = dataLinkEl.parentElement;
          const attrName = dataLinkEl.hasAttribute('data-href') ? 'data-href' : 'data-url';
          const matches = Array.from(dataParent.querySelectorAll(`[${attrName}]`)).filter((n) => !hud.contains(n));
          if (matches.length >= 2) {
            for (const m of matches) m.setAttribute('data-wpb-pick-match', '1');
            const sel = `${simpleSel(dataParent)} [${attrName}]`;
            listPreview = { firstAnchor: dataLinkEl, secondAnchor: null, container: dataParent, selector: sel, matches };
            noHrefPreview = false;
            overlay.style.display = 'none';
            hudLabel.textContent = (uiStrings.liveFound || '{count} chapters highlighted').replace(
              '{count}',
              String(matches.length)
            );
            savedHudLabel = hudLabel.textContent;
            confirmBtn.textContent = (uiStrings.confirm || 'Done ({count})').replace('{count}', String(matches.length));
            confirmBtn.style.display = '';
            refineBtn.style.display = 'none';
            scopeUpBtn.style.display = 'none';
            scopeDownBtn.style.display = 'none';
            backBtn.style.display = 'none';
            return;
          }
        }

        const rowParent = target?.parentElement;
        const siblings = rowParent
          ? Array.from(rowParent.children).filter(
              (c) => c.tagName === target.tagName && !hud.contains(c) && (c.textContent || '').trim().length > 0
            )
          : [];
        listPreview = null;
        overlay.style.display = 'none';
        confirmBtn.style.display = 'none';
        refineBtn.style.display = 'none';
        scopeUpBtn.style.display = 'none';
        scopeDownBtn.style.display = 'none';

        if (siblings.length >= 2) {
          for (const row of siblings) row.setAttribute('data-wpb-pick-match', '1');
          lastNoHrefCount = siblings.length;
          noHrefPreview = true;
          hudLabel.textContent = (
            uiStrings.noHrefHint || '{count} items without direct links. Paste 1st chapter URL in WebPullBook.'
          ).replace('{count}', String(siblings.length));
          savedHudLabel = hudLabel.textContent;
          backBtn.style.display = '';
        } else {
          lastNoHrefCount = 0;
          noHrefPreview = false;
          hudLabel.textContent =
            uiStrings.notChapterHint || 'Not a chapter link. Use Pause picking to close popups/ads or click a chapter.';
          savedHudLabel = hudLabel.textContent;
          backBtn.style.display = 'none';
        }
        return;
      }

      if (awaitingSecond && listPreview?.firstAnchor) {
        awaitingSecond = false;
        const lca = findLca(listPreview.firstAnchor, clickedAnchor);
        applyListPreview(lca || document.body, listPreview.firstAnchor, clickedAnchor);
        return;
      }

      // First click: walk ancestors for tightest repeating container with matching chapter URLs
      const seedTpl = urlTpl(clickedAnchor.href);
      let cur = clickedAnchor.parentElement;
      let chosenContainer = cur || document.body;
      for (let depth = 0; depth < 6 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
        const all = Array.from(cur.querySelectorAll('a[href]'));
        const sameTpl = all.filter((a) => urlTpl(a.href) === seedTpl);
        if (sameTpl.length >= 2) {
          chosenContainer = cur;
          if (sameTpl.length >= 4 && sameTpl.length / Math.max(1, all.length) >= 0.55) {
            break;
          }
        }
        cur = cur.parentElement;
      }
      applyListPreview(chosenContainer, clickedAnchor, null);
      return;
    }

    applySinglePreview(target);
  };

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
      safeSendMessage({ type: 'wpb-selector-cancelled', requestId });
      return;
    }
    if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ae = document.activeElement;
      const tag = ae?.tagName?.toUpperCase() || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable) return;
      e.preventDefault();
      togglePause();
    }
  };

  cancelBtn.addEventListener('click', () => {
    cleanup();
    safeSendMessage({ type: 'wpb-selector-cancelled', requestId });
  });

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
}

export async function handleStartSelectorPicker(field, { refreshPreview = false } = {}) {
  if (!chrome?.tabs?.query || !chrome?.scripting?.executeScript) {
    showBanner(t('msgPickerFailed', { error: 'chrome.scripting unavailable' }), 'error');
    return;
  }

  const fieldMap = {
    list: { inputId: 'opt-list-selector', targetLabel: t('pickerTargetList'), mode: 'list' },
    next: { inputId: 'opt-next-selector', targetLabel: t('pickerTargetNext'), mode: 'next' },
    content: { inputId: 'opt-content-selector', targetLabel: t('pickerTargetContent'), mode: 'content' },
    exclude: { inputId: 'opt-exclude-selector', targetLabel: t('pickerTargetExclude'), mode: 'exclude' }
  };
  const cfg = fieldMap[field];
  if (!cfg) return;

  if (state.pickerRequest?.tabId) {
    await chrome.scripting
      .executeScript({
        target: { tabId: state.pickerRequest.tabId },
        func: () => window.__wpbPickerCleanup?.()
      })
      .catch(() => {});
    state.pickerRequest = null;
  }

  const tabs = await chrome.tabs.query({});
  const httpTabs = tabs.filter((tb) => /^https?:\/\//i.test(tb.url || ''));
  if (httpTabs.length === 0) {
    showBanner(t('msgPickerNoTab'), 'error');
    return;
  }

  const targetHost = normalizeRuleDomain(
    (refreshPreview && state.activePreviewChapter?.url) || $('starting-url').value.trim()
  );
  const matchingTab =
    httpTabs.find((tb) => targetHost && normalizeRuleDomain(tb.url) === targetHost) ||
    httpTabs.find((tb) => tb.active) ||
    httpTabs[0];

  const requestId = `pick_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  state.pickerRequest = { requestId, field, refreshPreview, ...cfg, tabId: matchingTab.id };

  const uiStrings = {
    liveFound: t('pickerLiveFound'),
    confirm: t('pickerBtnConfirm'),
    done: t('pickerBtnDone'),
    refine: t('pickerBtnRefine'),
    scopeUp: t('pickerBtnScopeUp'),
    scopeDown: t('pickerBtnScopeDown'),
    secondHint: t('pickerSecondClickHint'),
    noHrefHint: t('pickerNoHrefHint'),
    backToApp: t('pickerBtnBackToApp'),
    pause: t('pickerBtnPause'),
    resume: t('pickerBtnResume'),
    pausedHint: t('pickerPausedHint'),
    notChapterHint: t('pickerNotChapterHint'),
    singleSelected: t('pickerSingleSelected')
  };

  try {
    await chrome.tabs.update(matchingTab.id, { active: true });
    if (matchingTab.windowId && chrome.windows?.update) {
      await chrome.windows.update(matchingTab.windowId, { focused: true }).catch(() => {});
    }
    await chrome.scripting.executeScript({
      target: { tabId: matchingTab.id },
      func: injectWebPullBookPicker,
      args: [requestId, t('pickerHudHint', { target: cfg.targetLabel }), t('pickerHudCancel'), cfg.mode, uiStrings]
    });
  } catch (err) {
    state.pickerRequest = null;
    showBanner(t('msgPickerFailed', { error: err.message }), 'error');
  }
}

export function registerPickerMessageListener() {
  if (!chrome?.runtime?.onMessage) return;
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || !state.pickerRequest || msg.requestId !== state.pickerRequest.requestId) return;
    if (sender?.tab?.id != null && sender.tab.id !== state.pickerRequest.tabId) return;
    const req = state.pickerRequest;
    state.pickerRequest = null;

    if (msg.type === 'wpb-selector-picked' && msg.selector) {
      const input = $(req.inputId);
      if (input) {
        if (req.field === 'exclude' && input.value.trim()) {
          const parts = input.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (!parts.includes(msg.selector)) parts.push(msg.selector);
          input.value = parts.join(', ');
        } else {
          input.value = msg.selector;
        }
        readOptionsFromUi();
        saveOptions();
      }
      chrome.tabs?.getCurrent?.((selfTab) => {
        if (selfTab?.id) {
          Promise.resolve(chrome.tabs.update(selfTab.id, { active: true })).catch(() => {});
        }
      });
      appendLog(`Seletor visual (${req.field}): ${msg.selector}`);
      if (req.field === 'list' && msg.autoReload) {
        showBanner(t('msgPickerReloaded', { count: msg.matchedCount || 0 }), 'success');
        state.onSmartReloadRequested?.();
      } else if (req.field === 'next') {
        showBanner(t('msgPickerCaptured', { target: req.targetLabel, selector: msg.selector }), 'success');
        state.onSmartNextPicked?.();
      } else if (req.refreshPreview) {
        state.chapterCache.clear();
        state.onSmartPreviewPickUpdated?.();
      } else {
        showBanner(t('msgPickerCaptured', { target: req.targetLabel, selector: msg.selector }), 'success');
      }
    } else if (msg.type === 'wpb-selector-no-href') {
      chrome.tabs?.getCurrent?.((selfTab) => {
        if (selfTab?.id) {
          Promise.resolve(chrome.tabs.update(selfTab.id, { active: true })).catch(() => {});
        }
      });
      renderSmartAssistant();
      showBanner(t('smartJsRowsDetectedDesc'), 'info');
      $('smart-first-url')?.focus?.();
    } else if (msg.type === 'wpb-selector-cancelled') {
      appendLog(`Seleção visual cancelada (${req.field}).`);
    }
  });
}
