import { normalizeUrl, sleep } from '../../core/parser-engine.js';
import { loadSeriesWithParser } from '../../parsers/index.js';
import { createIcon, createIconButtonContent, setButtonLabel } from '../icons.js';
import {
  $,
  getCurrentSeriesKey,
  getOriginDomain,
  isChapterCached,
  normalizeRuleDomain,
  state,
  switchTab,
  t
} from '../state.js';
import { appendLog, openConfirmModal, showBanner } from '../ui/logger.js';
import { readMetadataFromUi, sanitizeCoverPreviewUrl, saveLibrary, stripSiteScopedOptions } from '../settings/options-storage.js';
import { ensureCustomDirWritable } from '../export/download-storage.js';
import { buildOptionsFromDomainRule } from '../settings/domain-rules-ui.js';
import { populateRangeSelects, renderAllChapterViews } from '../book/chapters-ui.js';
import { handleLoadSeries } from '../book/series-loader.js';
import { handlePackEpub, waitWhilePaused } from '../export/export-runner.js';
import {
  createSourceBadge,
  getItemOriginInfo,
  refreshLibrarySiteFilter,
  renderCollectionView
} from './library-view.js';
import { renderCacheSessions, restoreCachedSession } from './cache-sessions-ui.js';

export { renderCacheSessions, restoreCachedSession };

export function renderLibrary() {
  const grid = $('library-grid');
  if (!grid) return;

  refreshLibrarySiteFilter();

  const buildLibraryCard = (item, origin) => {
    const card = document.createElement('article');
    card.className = 'lib-card';
    card.dataset.origin = origin.domain;

    const cardTop = document.createElement('div');
    cardTop.className = 'lib-card-body';

    const safeCoverUrl = sanitizeCoverPreviewUrl(item.coverUrl);
    if (safeCoverUrl) {
      const img = document.createElement('img');
      img.className = 'lib-cover';
      img.src = safeCoverUrl;
      img.alt = '';
      cardTop.appendChild(img);
    } else {
      const noCov = document.createElement('div');
      noCov.className = 'lib-cover lib-cover-empty';
      noCov.textContent = t('noCover');
      cardTop.appendChild(noCov);
    }

    const body = document.createElement('div');
    body.className = 'lib-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'lib-title-row';

    const h3 = document.createElement('h3');
    h3.className = 'lib-title';
    h3.textContent = item.title || item.startingUrl;
    h3.title = item.title || item.startingUrl;
    titleRow.appendChild(h3);

    if (typeof item.newChaptersCount === 'number' && item.lastCheckedAt) {
      const statusPill = document.createElement('span');
      statusPill.className = `pill lib-status-pill ${item.newChaptersCount > 0 ? 'has-updates' : 'ok'}`;
      statusPill.textContent =
        item.newChaptersCount > 0
          ? t('libStatusNewCount', { count: item.newChaptersCount })
          : t('libStatusUpToDate');
      titleRow.appendChild(statusPill);
    }

    const sourceBadge = createSourceBadge(origin);

    const pMeta = document.createElement('p');
    pMeta.className = 'lib-meta';
    pMeta.textContent = `${item.author || '<unknown>'} • ${t('libChaptersInfo', { total: item.totalChapters || 0 })}`;

    const pLast = document.createElement('p');
    pLast.className = 'lib-meta';
    pLast.textContent = item.lastDownloadedTitle
      ? t('libLastReadInfo', { title: item.lastDownloadedTitle })
      : t('libNoLastRead');

    const actions = document.createElement('div');
    actions.className = 'lib-actions';

    const btnCheckNew = document.createElement('button');
    btnCheckNew.type = 'button';
    btnCheckNew.className = 'btn secondary sm';
    createIconButtonContent(btnCheckNew, 'refresh', t('btnLibCheckNew'), { size: 13 });
    btnCheckNew.addEventListener('click', () => handleCheckLibrarySeries(item, true));

    const btnOpen = document.createElement('button');
    btnOpen.type = 'button';
    btnOpen.className = 'btn ghost sm';
    btnOpen.textContent = t('btnLibOpen');
    btnOpen.addEventListener('click', () => handleCheckLibrarySeries(item, false));

    const btnRemove = document.createElement('button');
    btnRemove.type = 'button';
    btnRemove.className = 'btn ghost sm icon-danger lib-remove-btn';
    btnRemove.appendChild(createIcon('trash', { size: 14 }));
    btnRemove.title = t('btnLibRemove');
    btnRemove.setAttribute('aria-label', `${t('btnLibRemove')}: ${item.title || item.startingUrl}`);
    btnRemove.addEventListener('click', () => {
      const title = item.title || item.startingUrl;
      openConfirmModal({
        title: t('modalRemoveLibraryTitle'),
        desc: t('modalRemoveLibraryDesc', { title }),
        confirmLabel: t('btnConfirmRemoveLibrary'),
        onConfirm: async () => {
          await saveLibrary({ removeId: item.id }, renderLibrary);
          await renderCacheSessions();
          appendLog(`[LIB] Obra removida da biblioteca: "${title}".`, 'info');
          showBanner(t('msgRemovedFromLibrary'), 'info');
        }
      });
    });

    actions.append(btnCheckNew, btnOpen, btnRemove);
    body.append(titleRow, sourceBadge, pMeta, pLast);
    cardTop.appendChild(body);
    card.append(cardTop, actions);
    return card;
  };

  renderCollectionView(
    grid,
    state.library,
    (item) => getItemOriginInfo(item.sourceDomain, item.startingUrl || item.id),
    buildLibraryCard,
    t('libraryEmpty')
  );
}

export async function saveCurrentSeriesToLibrary() {
  readMetadataFromUi();
  const url = normalizeUrl(state.metadata.startingUrl || $('starting-url').value.trim());
  if (!url && state.chapters.length === 0) {
    showBanner(t('msgSelectAtLeastOne'), 'error');
    return;
  }

  const id = getCurrentSeriesKey();
  const existing = state.library.find((item) => item.id === id);
  const downloadedChapters = state.chapters.filter(
    (c) => c.status === 'ok' || isChapterCached(c)
  );
  const lastCh =
    downloadedChapters[downloadedChapters.length - 1] ||
    state.chapters[state.chapters.length - 1] ||
    null;

  const entry = {
    id,
    startingUrl: url,
    sourceDomain: getOriginDomain(url),
    title: state.metadata.title || 'WebPullBook',
    author: state.metadata.author || '<unknown>',
    coverUrl: state.metadata.coverUrl || '',
    language: state.metadata.language || 'pt',
    parserId: state.activeParser?.id || 'auto',
    totalChapters: state.chapters.length,
    knownUrls: state.chapters.map((c) => normalizeUrl(c.url)),
    lastDownloadedUrl: lastCh ? normalizeUrl(lastCh.url) : existing?.lastDownloadedUrl || '',
    lastDownloadedTitle: lastCh ? lastCh.displayTitle : existing?.lastDownloadedTitle || '',
    updatedAt: new Date().toISOString()
  };

  await saveLibrary({ upsertEntry: entry }, renderLibrary);
  await renderCacheSessions();
  appendLog(`Biblioteca atualizada: "${entry.title}" (${entry.totalChapters} capítulos).`);
  showBanner(t('msgSavedToLibrary', { title: entry.title, count: entry.totalChapters }), 'success');
}

export async function updateLibraryAfterExport(packagedChapters) {
  const id = getCurrentSeriesKey();
  if (!id || packagedChapters.length === 0) return;

  let existing = state.library.find((item) => item.id === id);
  if (!existing && chrome?.storage?.local) {
    const res = await chrome.storage.local.get('wpbLibrary');
    existing = (res?.wpbLibrary || []).find((item) => item.id === id);
  }
  if (!existing) return;

  const lastPackaged = packagedChapters[packagedChapters.length - 1];
  const knownSet = new Set(existing.knownUrls || []);
  for (const ch of state.chapters) {
    knownSet.add(normalizeUrl(ch.url));
  }

  const updatedEntry = {
    ...existing,
    sourceDomain: existing.sourceDomain || getOriginDomain(existing.startingUrl || state.metadata.startingUrl),
    title: state.metadata.title || existing.title,
    author: state.metadata.author || existing.author,
    coverUrl: state.metadata.coverUrl || existing.coverUrl,
    totalChapters: Math.max(state.chapters.length, existing.totalChapters || 0),
    knownUrls: Array.from(knownSet),
    lastDownloadedUrl: normalizeUrl(lastPackaged.url),
    lastDownloadedTitle: lastPackaged.displayTitle,
    updatedAt: new Date().toISOString()
  };
  await saveLibrary({ upsertEntry: updatedEntry }, renderLibrary);
}

export async function handleCheckLibrarySeries(
  entry,
  selectOnlyNew = true,
  { fallbackSelectAll = true, allowDuringBatch = false } = {}
) {
  switchTab('main');
  if (!entry.startingUrl) return;
  $('starting-url').value = entry.startingUrl;
  await handleLoadSeries(entry.startingUrl, { allowDuringBatch });

  if (!selectOnlyNew || state.chapters.length === 0) return;

  const knownSet = new Set((entry.knownUrls || []).map((u) => normalizeUrl(u)));
  const normLastDownloadedUrl = entry.lastDownloadedUrl ? normalizeUrl(entry.lastDownloadedUrl) : '';
  const lastIdx = normLastDownloadedUrl
    ? state.chapters.findIndex((c) => normalizeUrl(c.url) === normLastDownloadedUrl)
    : -1;

  let newCount = 0;
  state.chapters.forEach((ch, idx) => {
    const norm = normalizeUrl(ch.url);
    const isNew = !knownSet.has(norm) || (lastIdx >= 0 && idx > lastIdx);
    ch.included = isNew;
    if (isNew) newCount++;
  });

  if (newCount > 0) {
    populateRangeSelects();
    renderAllChapterViews();
    showBanner(t('msgNewChaptersFound', { newCount }), 'success');
  } else {
    if (fallbackSelectAll) {
      state.chapters.forEach((ch) => {
        ch.included = true;
      });
    }
    populateRangeSelects();
    renderAllChapterViews();
    showBanner(t('msgNoNewChapters', { total: state.chapters.length }), 'info');
  }
}

export async function handleCheckAllLibrary() {
  const entries = [...state.library].filter((item) => Boolean(item.startingUrl));
  if (entries.length === 0) {
    showBanner(t('msgCheckAllEmpty'), 'info');
    return;
  }

  const btn = $('btn-check-all-library');
  btn.disabled = true;
  let withNew = 0;
  let totalNew = 0;
  appendLog(`[LIB] Verificando atualizações em ${entries.length} obra(s) salva(s)...`, 'info');

  try {
    const baseOpts = stripSiteScopedOptions(state.options);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      setButtonLabel(btn, t('btnCheckingAllLibrary', { done: i + 1, total: entries.length }));
      try {
        const domain = normalizeRuleDomain(entry.startingUrl);
        const rule = domain && Object.hasOwn(state.domainRules || {}, domain) ? state.domainRules[domain] : null;
        const effectiveOpts = {
          ...baseOpts,
          parserId: entry.parserId || 'auto',
          ...buildOptionsFromDomainRule(rule),
          onLog: appendLog
        };

        const { series } = await loadSeriesWithParser(entry.startingUrl, effectiveOpts);
        const knownSet = new Set((entry.knownUrls || []).map((u) => normalizeUrl(u)));
        const normLastDownloadedUrl = entry.lastDownloadedUrl ? normalizeUrl(entry.lastDownloadedUrl) : '';
        const lastIdx = normLastDownloadedUrl
          ? series.chapters.findIndex((c) => normalizeUrl(c.url) === normLastDownloadedUrl)
          : -1;
        let newCount = 0;
        series.chapters.forEach((ch, idx) => {
          const norm = normalizeUrl(ch.url);
          if (!knownSet.has(norm) || (lastIdx >= 0 && idx > lastIdx)) {
            newCount++;
          }
        });
        if (newCount > 0) {
          withNew++;
          totalNew += newCount;
        }
        await saveLibrary(
          {
            upsertEntry: {
              ...entry,
              totalChapters: series.chapters.length || entry.totalChapters,
              newChaptersCount: newCount,
              lastCheckedAt: new Date().toISOString()
            }
          },
          renderLibrary
        );
        appendLog(
          `Biblioteca: "${entry.title}" -> ${newCount > 0 ? `+${newCount} capítulo(s) novo(s)` : 'em dia'}.`
        );
      } catch (err) {
        appendLog(`Aviso ao checar "${entry.title}": ${err.message}`, 'warn');
      }
      await sleep(250);
    }
    appendLog(`[LIB] Verificação concluída: ${withNew} obra(s) com novidades (${totalNew} capítulo(s) novo(s)).`, 'info');
    showBanner(t('msgCheckAllDone', { withNew, totalNew }), withNew > 0 ? 'success' : 'info');
  } finally {
    btn.disabled = false;
    setButtonLabel(btn, t('btnCheckAllLibrary'));
  }
}

export async function handleDownloadLibraryUpdates() {
  if (state.running || state.batchRunning) return;
  const entries = [...state.library].filter((item) => Boolean(item.startingUrl));
  if (entries.length === 0) {
    showBanner(t('msgBatchUpdatesEmpty'), 'info');
    return;
  }

  const batchBtn = $('btn-download-library-updates');
  const originalTab = !$('tab-library').classList.contains('hidden') ? 'library' : 'main';
  state.batchRunning = true;
  state.paused = false;
  state.abortController = new AbortController();
  const { signal } = state.abortController;

  $('btn-pause').disabled = false;
  $('btn-cancel').disabled = false;
  $('btn-pause').textContent = t('btnPause');
  batchBtn.disabled = true;

  let booksUpdated = 0;
  let chaptersUpdated = 0;
  appendLog(`[LIB] Iniciando verificação em lote de atualizações (${entries.length} obra(s))...`, 'info');

  try {
    const batchDirHandle = await ensureCustomDirWritable();
    const baseOpts = stripSiteScopedOptions(state.options);
    const queue = [];
    for (let i = 0; i < entries.length; i++) {
      await waitWhilePaused(signal);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      const entry = entries[i];
      setButtonLabel(batchBtn, t('btnDownloadingUpdates', { done: i + 1, total: entries.length }));
      const domain = normalizeRuleDomain(entry.startingUrl);
      const rule = domain && Object.hasOwn(state.domainRules || {}, domain) ? state.domainRules[domain] : null;
      const effectiveOpts = {
        ...baseOpts,
        parserId: entry.parserId || 'auto',
        ...buildOptionsFromDomainRule(rule),
        onLog: appendLog
      };

      try {
        const { series } = await loadSeriesWithParser(entry.startingUrl, effectiveOpts, signal);
        const knownSet = new Set((entry.knownUrls || []).map((u) => normalizeUrl(u)));
        const normLastDownloadedUrl = entry.lastDownloadedUrl ? normalizeUrl(entry.lastDownloadedUrl) : '';
        const lastIdx = normLastDownloadedUrl
          ? series.chapters.findIndex((c) => normalizeUrl(c.url) === normLastDownloadedUrl)
          : -1;
        const newCount = series.chapters.filter((ch, idx) => {
          const norm = normalizeUrl(ch.url);
          return !knownSet.has(norm) || (lastIdx >= 0 && idx > lastIdx);
        }).length;
        if (newCount > 0) {
          queue.push({ entry, newCount });
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        appendLog(`Aviso ao checar "${entry.title}": ${err.message}`, 'warn');
      }
      await sleep(200, signal);
    }

    if (queue.length === 0) {
      showBanner(t('msgBatchUpdatesEmpty'), 'info');
      return;
    }

    switchTab('main');
    for (let q = 0; q < queue.length; q++) {
      await waitWhilePaused(signal);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const { entry } = queue[q];
      setButtonLabel(batchBtn, t('btnDownloadingUpdates', { done: q + 1, total: queue.length }));
      await handleCheckLibrarySeries(entry, true, { fallbackSelectAll: false, allowDuringBatch: true });
      const selectedNew = state.chapters.filter((c) => c.included);
      if (selectedNew.length === 0) continue;

      const packResult = await handlePackEpub({ externalSignal: signal, dirHandle: batchDirHandle });
      if (signal.aborted || packResult?.cancelled) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (packResult?.filesGenerated > 0) {
        booksUpdated++;
        chaptersUpdated += packResult.totalOkChapters || selectedNew.length;
      }
    }

    appendLog(
      `[LIB] Download de novidades concluído: ${booksUpdated} livro(s), ${chaptersUpdated} capítulo(s).`,
      booksUpdated > 0 ? 'success' : 'info'
    );
    showBanner(
      t('msgBatchUpdatesDone', { books: booksUpdated, chapters: chaptersUpdated }),
      booksUpdated > 0 ? 'success' : 'info'
    );
  } catch (err) {
    if (err.name === 'AbortError') {
      showBanner(t('msgPackCancelled'), 'info');
    } else {
      appendLog(`ERRO no download em lote da biblioteca: ${err.message}`, 'error');
      showBanner(`Erro: ${err.message}`, 'error');
    }
  } finally {
    state.batchRunning = false;
    state.paused = false;
    state.abortController = null;
    batchBtn.disabled = false;
    setButtonLabel(batchBtn, t('btnDownloadAllUpdates'));
    if (!state.running) {
      $('btn-pause').disabled = true;
      $('btn-cancel').disabled = true;
      $('btn-pause').textContent = t('btnPause');
    }
    if (originalTab === 'library') {
      await renderCacheSessions();
    }
  }
}
