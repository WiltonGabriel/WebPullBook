import { sanitizeFilename } from '../../core/parser-engine.js';
import { cacheStore } from '../../core/cache-store.js';
import { getParserById } from '../../parsers/index.js';
import { genericHtmlParser } from '../../parsers/generic-html.js';
import { createIconButtonContent } from '../icons.js';
import {
  $,
  applyResolvedPackMode,
  formatBytes,
  formatTimeRemaining,
  getCacheKey,
  getCurrentSeriesKey,
  isChapterCached,
  state,
  switchTab,
  t
} from '../state.js';
import { appendLog, openConfirmModal, showBanner } from '../ui/logger.js';
import { readOptionsFromUi, sanitizeCoverPreviewUrl, syncMetadataToUi } from '../settings/options-storage.js';
import {
  applyDomainRuleForUrl,
  clearDomainRuleInputs,
  renderActiveDomainRuleBar
} from '../settings/domain-rules-ui.js';
import {
  getVolumeGroups,
  populateRangeSelects,
  renderAllChapterViews,
  renderChaptersTable
} from '../book/chapters-ui.js';
import { renderSmartAssistant } from '../assistant/smart-assistant-ui.js';
import {
  createSourceBadge,
  getItemOriginInfo,
  refreshLibrarySiteFilter,
  renderCollectionView,
  setLastKnownSessions,
  updateLibraryBadgeCount
} from './library-view.js';

export async function renderCacheSessions() {
  const grid = $('cache-sessions-grid');
  const pill = $('cache-stats-pill');
  if (!grid || !pill) return;

  const { sessions, totalChapters, totalBytes } = await cacheStore.listSessionsWithStats();
  setLastKnownSessions(sessions);
  pill.textContent = t('cacheStatsPill', { count: totalChapters, size: formatBytes(totalBytes) });
  updateLibraryBadgeCount(sessions.length);
  refreshLibrarySiteFilter(sessions);

  const buildSessionCard = (sess, origin) => {
    const card = document.createElement('article');
    card.className = 'lib-card';
    card.dataset.origin = origin.domain;

    const safeCoverUrl = sanitizeCoverPreviewUrl(sess.metadata?.coverUrl);
    if (safeCoverUrl) {
      const img = document.createElement('img');
      img.className = 'lib-cover';
      img.src = safeCoverUrl;
      img.alt = '';
      card.appendChild(img);
    } else {
      const noCov = document.createElement('div');
      noCov.className = 'lib-cover';
      noCov.textContent = t('noCover');
      card.appendChild(noCov);
    }

    const body = document.createElement('div');
    body.className = 'lib-body';

    const h3 = document.createElement('h3');
    h3.className = 'lib-title';
    h3.textContent = sess.metadata?.title || sess.seriesKey;
    h3.title = sess.metadata?.title || sess.seriesKey;

    const sourceBadge = createSourceBadge(origin);

    const pMeta = document.createElement('p');
    pMeta.className = 'lib-meta';
    pMeta.textContent = t('cacheProgressInfo', {
      cached: sess.cachedCount,
      total: sess.chapters?.length || 0,
      size: formatBytes(sess.bytes)
    });

    const pExp = document.createElement('p');
    pExp.className = 'lib-meta';
    pExp.textContent = t('cacheExpiresInfo', { time: formatTimeRemaining(sess.expiresAt) });

    const actions = document.createElement('div');
    actions.className = 'lib-actions';

    const btnLoad = document.createElement('button');
    btnLoad.type = 'button';
    btnLoad.className = 'btn primary sm';
    btnLoad.textContent = t('btnLoadCachedSession');
    btnLoad.addEventListener('click', () => restoreCachedSession(sess, false));

    const totalSessChapters = sess.chapters?.length || 0;
    const isPartial = sess.cachedCount > 0 && sess.cachedCount < totalSessChapters;
    let btnCachedOnly = null;
    if (isPartial) {
      btnCachedOnly = document.createElement('button');
      btnCachedOnly.type = 'button';
      btnCachedOnly.className = 'btn secondary sm';
      btnCachedOnly.textContent = t('btnOpenCachedOnly');
      btnCachedOnly.title = t('btnOpenCachedOnlyTitle');
      btnCachedOnly.addEventListener('click', () => restoreCachedSession(sess, true));
    }

    const btnPurge = document.createElement('button');
    btnPurge.type = 'button';
    btnPurge.className = 'btn ghost sm';
    createIconButtonContent(btnPurge, 'trash', t('btnPurgeSeriesCache'), { size: 14 });
    btnPurge.addEventListener('click', () => {
      const seriesTitle = sess.metadata?.title || sess.seriesKey;
      openConfirmModal({
        title: t('modalClearSeriesCacheTitle'),
        desc: t('modalClearSeriesCacheDesc', {
          title: seriesTitle,
          count: sess.cachedCount || 0,
          size: formatBytes(sess.bytes)
        }),
        confirmLabel: t('btnConfirmClearCache'),
        onConfirm: async () => {
          await cacheStore.deleteSeriesCache(sess.seriesKey);
          for (const ch of sess.chapters || []) {
            const k = ch.pinnedCacheKey || getCacheKey(ch.url, sess.parserId || 'auto');
            state.chapterCache.delete(k);
            state.cachedChapterKeys.delete(k);
          }
          if (getCurrentSeriesKey() === sess.seriesKey) {
            for (const ch of state.chapters) {
              ch.status = 'pending';
            }
            renderChaptersTable();
          }
          await renderCacheSessions();
          appendLog(`[CACHE] Cache local removido: "${seriesTitle}" (${sess.cachedCount || 0} capítulos).`, 'info');
          showBanner(t('msgSeriesCacheCleared', { title: seriesTitle }), 'info');
        }
      });
    });

    if (btnCachedOnly) {
      actions.append(btnLoad, btnCachedOnly, btnPurge);
    } else {
      actions.append(btnLoad, btnPurge);
    }
    body.append(h3, sourceBadge, pMeta, pExp, actions);
    card.appendChild(body);
    return card;
  };

  renderCollectionView(
    grid,
    sessions,
    (sess) => getItemOriginInfo('', sess.metadata?.startingUrl || sess.seriesKey),
    buildSessionCard,
    t('cacheSessionsEmpty')
  );
}

export async function restoreCachedSession(sess, onlyCached = false) {
  if (state.running || state.batchRunning) {
    showBanner(t('msgLoadBlockedExportRunning'), 'error');
    return;
  }
  switchTab('main');
  state.activeParser = getParserById(sess.parserId) || genericHtmlParser;
  state.seriesRequiresTab = Boolean(sess.metadata?.requiresTabRender);
  state.pageDomCache.clear();
  clearDomainRuleInputs(null);
  state.appliedRuleDomain = '';
  state.autoFilledSelectors = null;
  applyDomainRuleForUrl(sess.metadata?.startingUrl || '');
  readOptionsFromUi();

  state.metadata = {
    ...sess.metadata,
    filename: sess.metadata?.filename || sanitizeFilename(sess.metadata?.title || 'WebPullBook', true)
  };

  const sessParserId = sess.parserId || state.activeParser?.id || 'auto';
  const keys = (sess.chapters || []).map((c) => c.pinnedCacheKey || getCacheKey(c.url, sessParserId));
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

  let cachedHitCount = 0;
  state.chapters = (sess.chapters || []).map((ch) => {
    const key = ch.pinnedCacheKey || getCacheKey(ch.url, sessParserId);
    const isOk = diskKeys.has(key) || isChapterCached(ch, sessParserId);
    if (isOk) cachedHitCount++;
    return {
      ...ch,
      included: onlyCached ? isOk : ch.included !== false,
      status: isOk ? 'ok' : ch.status === 'error' ? 'error' : 'pending'
    };
  });

  state.lastRemovedChaptersSnapshot = null;
  state.smartDiagnostics = null;
  state.smartAssistantOpen = false;
  state.aiResult = null;
  state.aiAssistantOpen = false;
  state.volumeFilter = null;
  state.lastClickedIdx = -1;
  state.lastClickedChapState = null;
  state.lastClickedVolIdx = -1;
  state.lastClickedVolState = null;
  const vols = getVolumeGroups().length;
  applyResolvedPackMode(vols, { sessionPackMode: sess.packMode || '' });

  syncMetadataToUi();
  populateRangeSelects();
  renderAllChapterViews();
  renderSmartAssistant();
  renderActiveDomainRuleBar();
  appendLog(
    `[CACHE] Sessão restaurada: "${state.metadata.title}" (${cachedHitCount}/${state.chapters.length} capítulo(s) em cache).`,
    'info'
  );
  showBanner(t('msgSessionRestored', { title: state.metadata.title, cached: cachedHitCount }), 'success');
}
