import {
  buildEpubStylesheet,
  clearSpaDomainCircuit,
  sanitizeFilename,
  toHighResCoverUrl
} from '../core/parser-engine.js';
import { cacheStore } from '../core/cache-store.js';
import { applyStaticIcons, createIcon } from './icons.js';
import { applyI18nToDom } from './i18n.js';
import {
  $,
  formatBytes,
  state,
  switchTab,
  t
} from './state.js';
import {
  appendLog,
  formatLogsPlainText,
  openConfirmModal,
  renderExportReport,
  renderLogsOutput,
  setLogFilter,
  showBanner,
  updateLogBadges
} from './ui/logger.js';
import {
  applyReaderPreset,
  applyThemeChoice,
  loadLibrary,
  loadOptions,
  populateRegistries,
  readOptionsFromUi,
  saveOptions,
  updateCoverPreview,
  updateAiProviderFieldsUi,
  updateEndPagePreview,
  updateExtractionModeSummary,
  updatePackButtonLabel,
  updateReaderPresetWarning,
  updateResetSeriesButtonState
} from './settings/options-storage.js';
import { updatePathPreview, updateSaveLocationUi } from './export/directory-handle.js';
import { wireDomainRulesModalEvents } from './settings/domain-rules-modal.js';
import { loadDomainRules, renderDomainRules, sanitizeDomainRules } from './settings/domain-rules-ui.js';
import { initSettingsNav } from './settings/settings-nav-ui.js';
import {
  confirmNewVolumeModal,
  getVisibleChapters,
  handleRemoveUncheckedChapters,
  handleUndoRemoveChapters,
  populateRangeSelects,
  renderAllChapterViews,
  renderChaptersTable,
  renderVolumeChips,
  syncChapterSelectionViews,
  toggleAllVolumesSelection
} from './book/chapters-ui.js';
import { renderSmartAssistant, wireSmartAssistantEvents } from './assistant/smart-assistant-ui.js';
import {
  generateDefaultCoverDataUrl,
  handleGenerateCover,
  handleReloadCover,
  handleUploadCoverFile,
  renderCoverModeUi,
  wireCoverGalleryEvents
} from './book/cover-ui.js';
import { openCoverEditorModal } from './book/cover-editor.js';
import {
  applyMergeSelectedChapters,
  handleSavePreviewEdit,
  openChapterPreview,
  openMergeChaptersModal,
  setPreviewEditMode
} from './book/chapter-modals.js';
import { handleLoadSeries, handleResetSeries, setLoadingOverlay } from './book/series-loader.js';
import { handlePackEpub } from './export/export-runner.js';
import {
  downloadBlobToChrome,
  handlePickSaveFolder,
  handleUseDownloadsFolder
} from './export/download-storage.js';
import {
  handleCheckAllLibrary,
  handleDownloadLibraryUpdates,
  renderLibrary,
  saveCurrentSeriesToLibrary,
  updateLibraryAfterExport
} from './library/library-ui.js';
import { renderCacheSessions } from './library/cache-sessions-ui.js';
import {
  applyMergedTabsSelection,
  getMergeCandidates,
  handleMergeOpenTabs,
  handleStartSelectorPicker,
  queryMergeableTabs,
  renderMergeTabsList,
  setMergeCandidates
} from './tabs/tab-picker.js';
import {
  clearBatchQueue,
  handlePackBatchQueue,
  handleSaveQueueToLibrary,
  renderBatchQueueBar
} from './export/batch-queue-ui.js';
import { wireVolumeAndUrlModalEvents } from './book/volume-modals.js';
import { wireSettingsIoEvents } from './settings/settings-io.js';

let pendingInitialLoad = null;

function renderFirefoxPermissionBanner() {
  const banner = $('firefox-perm-banner');
  if (!banner) return;
  if (!state.firefoxPermMissing) {
    banner.classList.add('hidden');
    banner.replaceChildren();
    return;
  }
  const textSpan = document.createElement('span');
  textSpan.textContent = `${t('firefoxPermBannerMsg')} `;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn secondary sm';
  btn.textContent = t('firefoxPermGrantBtn');
  btn.addEventListener('click', () => {
    if (!chrome?.permissions?.request) return;
    // Trigger chrome.permissions.request synchronously inside the click handler for Firefox user-gesture compliance
    chrome.permissions
      .request({ origins: ['https://*/*', 'http://*/*'] })
      .then(async (granted) => {
        if (granted) {
          state.firefoxPermMissing = false;
          renderFirefoxPermissionBanner();
          showBanner(t('firefoxPermGrantedMsg'), 'success');
          if (pendingInitialLoad) {
            const { url, sourceTabId } = pendingInitialLoad;
            pendingInitialLoad = null;
            await handleLoadSeries(url, { sourceTabId });
          }
        } else {
          showBanner(t('firefoxPermDeniedMsg'), 'error');
        }
      })
      .catch(() => {
        showBanner(t('firefoxPermDeniedMsg'), 'error');
      });
  });
  banner.replaceChildren(createIcon('info', { size: 17, className: 'banner-icon' }), textSpan, btn);
  banner.classList.remove('hidden');
}

async function checkFirefoxHostPermissions() {
  try {
    const extUrl = typeof chrome !== 'undefined' ? chrome.runtime?.getURL?.('') || '' : '';
    if (!extUrl.startsWith('moz-extension://') || !chrome?.permissions?.contains) {
      return;
    }
    const granted = await chrome.permissions.contains({ origins: ['https://*/*', 'http://*/*'] });
    state.firefoxPermMissing = !granted;
    renderFirefoxPermissionBanner();
  } catch {
    // Ignore when browser permissions API is restricted
  }
}

function updateTabsScrollHints() {
  const shell = $('tabs-scroll-shell');
  const tabs = shell?.querySelector('.tabs');
  if (!shell || !tabs) return;
  const canLeft = tabs.scrollLeft > 4;
  const canRight = tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 4;
  shell.classList.toggle('can-scroll-left', canLeft);
  shell.classList.toggle('can-scroll-right', canRight);
}

function applyLanguageChoice(lang) {
  state.options.uiLang = lang === 'en' ? 'en' : 'pt';
  applyI18nToDom(state.options.uiLang);
  renderFirefoxPermissionBanner();
  renderVolumeChips();
  renderChaptersTable();
  renderDomainRules();
  updatePathPreview();
  if (!state.options.endPageTitle && $('opt-end-title')) {
    $('opt-end-title').value = t('defaultEndPageTitle');
  }
  if (!state.options.endPageMessage && $('opt-end-message')) {
    $('opt-end-message').value = t('defaultEndPageMessage');
  }
  updateEndPagePreview();
  updatePackButtonLabel();
  updateReaderPresetWarning();
  updateExtractionModeSummary();
  updateAiProviderFieldsUi();
  updateSaveLocationUi();
  renderCoverModeUi();
  renderSmartAssistant();
  if (state.logs.length === 0) {
    renderLogsOutput();
  }
  if (state.lastReport && !$('export-report').classList.contains('hidden')) {
    renderExportReport(state.lastReport);
  }
  renderLibrary();
  renderCacheSessions();
  renderBatchQueueBar();
  requestAnimationFrame?.(updateTabsScrollHints);
}

function wireEvents() {
  const tabsNav = document.querySelector('.tabs');
  if (tabsNav) {
    tabsNav.addEventListener('scroll', updateTabsScrollHints, { passive: true });
    window.addEventListener('resize', updateTabsScrollHints);
  }

  for (const btn of document.querySelectorAll('.tab-btn')) {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
      if (btn.dataset.tab === 'library') renderCacheSessions();
      requestAnimationFrame?.(updateTabsScrollHints);
    });
  }

  const tablist = document.querySelector('.tabs[role="tablist"]');
  if (tablist) {
    tablist.addEventListener('keydown', (e) => {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      const idx = tabs.indexOf(document.activeElement);
      if (idx === -1) return;
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx !== -1) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        switchTab(nextTab.dataset.tab);
        if (nextTab.dataset.tab === 'library') renderCacheSessions();
        requestAnimationFrame?.(updateTabsScrollHints);
        nextTab.focus();
      }
    });
  }

  $('load-series-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('starting-url').value.trim();
    if (!url) return;
    if (state.firefoxPermMissing) {
      pendingInitialLoad = { url, sourceTabId: null };
      renderFirefoxPermissionBanner();
      $('firefox-perm-banner')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      $('firefox-perm-banner')?.querySelector('button')?.focus?.();
      showBanner(t('firefoxPermBannerMsg'), 'warn');
      return;
    }
    handleLoadSeries(url);
  });

  $('btn-merge-tabs').addEventListener('click', () => {
    if (state.firefoxPermMissing) {
      renderFirefoxPermissionBanner();
      $('firefox-perm-banner')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      $('firefox-perm-banner')?.querySelector('button')?.focus?.();
      showBanner(t('firefoxPermBannerMsg'), 'warn');
      return;
    }
    handleMergeOpenTabs();
  });
  $('merge-select-all').addEventListener('change', () => {
    const checked = $('merge-select-all').checked;
    for (const item of getMergeCandidates()) item.included = checked;
    renderMergeTabsList();
  });
  $('merge-all-windows').addEventListener('change', async () => {
    const detected = await queryMergeableTabs($('merge-all-windows').checked);
    const prevSelected = new Map(getMergeCandidates().map((m) => [m.url, m]));
    setMergeCandidates(
      detected.map((item) => {
        const old = prevSelected.get(item.url);
        return old
          ? {
              ...item,
              included: old.included,
              title: old.title,
              customVolume: old.customVolume,
              customBookTitle: old.customBookTitle
            }
          : item;
      })
    );
    renderMergeTabsList();
  });
  $('merge-organize-mode').addEventListener('change', renderMergeTabsList);
  for (const r of document.querySelectorAll('input[name="merge-primary-mode"]')) {
    r.addEventListener('change', renderMergeTabsList);
  }
  $('btn-confirm-merge-tabs').addEventListener('click', applyMergedTabsSelection);
  $('btn-pack-batch-queue').addEventListener('click', handlePackBatchQueue);
  $('btn-save-queue-library').addEventListener('click', handleSaveQueueToLibrary);
  $('btn-clear-batch-queue').addEventListener('click', clearBatchQueue);
  $('btn-save-library').addEventListener('click', saveCurrentSeriesToLibrary);
  $('btn-reset-series')?.addEventListener('click', () => handleResetSeries({ clearBatch: clearBatchQueue }));
  $('starting-url')?.addEventListener('input', updateResetSeriesButtonState);
  $('btn-save-library-tab').addEventListener('click', saveCurrentSeriesToLibrary);
  $('btn-check-all-library').addEventListener('click', handleCheckAllLibrary);
  $('btn-download-library-updates').addEventListener('click', handleDownloadLibraryUpdates);
  $('opt-library-view-mode').addEventListener('change', async () => {
    state.options.libraryViewMode = $('opt-library-view-mode').value === 'by-site' ? 'by-site' : 'unified';
    renderLibrary();
    await saveOptions();
    await renderCacheSessions();
  });
  $('library-site-filter').addEventListener('change', async () => {
    state.librarySiteFilter = $('library-site-filter').value || 'all';
    renderLibrary();
    await renderCacheSessions();
  });

  $('opt-safe-mode-quick').addEventListener('change', async () => {
    const val = $('opt-safe-mode-quick').checked;
    $('opt-safe-mode').checked = val;
    readOptionsFromUi();
    if (state.running || state.batchRunning) {
      appendLog(
        val
          ? '[SAFE] Modo Seguro ativado em tempo real (1x sequencial, ritmo adaptativo).'
          : '[SAFE] Modo Seguro desativado em tempo real.',
        'info'
      );
    }
    await saveOptions();
  });
  $('opt-safe-mode').addEventListener('change', async () => {
    const val = $('opt-safe-mode').checked;
    $('opt-safe-mode-quick').checked = val;
    readOptionsFromUi();
    if (state.running || state.batchRunning) {
      appendLog(
        val
          ? '[SAFE] Modo Seguro ativado em tempo real (1x sequencial, ritmo adaptativo).'
          : '[SAFE] Modo Seguro desativado em tempo real.',
        'info'
      );
    }
    await saveOptions();
  });

  $('opt-delay').addEventListener('change', () => {
    const val = Math.max(0, Math.min(30000, parseInt($('opt-delay').value, 10) || 0));
    $('opt-delay').value = val;
    if (state.running || state.batchRunning) {
      appendLog(`[CFG] Latência entre capítulos ajustada ao vivo para ${val} ms.`, 'info');
    }
  });

  $('opt-cache-ttl').addEventListener('change', async () => {
    readOptionsFromUi();
    await saveOptions();
    if (state.options.cacheTtlDays <= 0) {
      await cacheStore.clearAll();
      state.chapterCache.clear();
      state.cachedChapterKeys.clear();
      await renderCacheSessions();
      renderChaptersTable();
    }
  });

  $('btn-clear-all-cache').addEventListener('click', async () => {
    const { sessions, totalChapters, totalBytes } = await cacheStore.listSessionsWithStats();
    if (totalChapters === 0 && sessions.length === 0) {
      showBanner(t('msgCacheAlreadyEmpty'), 'info');
      return;
    }
    openConfirmModal({
      title: t('modalClearCacheTitle'),
      desc: t('modalClearCacheDesc', { count: totalChapters, size: formatBytes(totalBytes) }),
      confirmLabel: t('btnConfirmClearCache'),
      onConfirm: async () => {
        await cacheStore.clearAll();
        state.chapterCache.clear();
        state.cachedChapterKeys.clear();
        for (const ch of state.chapters) {
          if (ch.status === 'ok') ch.status = 'pending';
        }
        await renderCacheSessions();
        renderChaptersTable();
        showBanner(t('msgCacheCleared'), 'info');
      }
    });
  });

  $('opt-ui-lang').addEventListener('change', async () => {
    const newLang = $('opt-ui-lang').value;
    applyLanguageChoice(newLang);
    await saveOptions();
  });

  $('opt-theme').addEventListener('change', async () => {
    const newTheme = $('opt-theme').value;
    state.options.theme = newTheme;
    applyThemeChoice(newTheme);
    await saveOptions();
  });

  $('meta-title').addEventListener('input', () => {
    $('meta-filename').value = sanitizeFilename($('meta-title').value, true);
    updatePathPreview();
    updateEndPagePreview();
  });

  for (const liveId of [
    'meta-author',
    'meta-filename',
    'meta-language',
    'opt-root-folder',
    'opt-folder-template',
    'opt-custom-filename'
  ]) {
    $(liveId).addEventListener('input', updatePathPreview);
  }
  for (const endInputId of ['opt-end-title', 'opt-end-message', 'meta-author', 'meta-language', 'starting-url']) {
    $(endInputId).addEventListener('input', updateEndPagePreview);
  }
  for (const endCheckId of ['opt-add-end-page', 'opt-end-show-summary', 'opt-end-show-source', 'opt-end-show-generator']) {
    $(endCheckId).addEventListener('change', updateEndPagePreview);
  }
  $('opt-folder-layout').addEventListener('change', updatePathPreview);
  $('opt-remove-illegal').addEventListener('change', updatePathPreview);
  $('btn-pick-save-folder').addEventListener('click', handlePickSaveFolder);
  $('btn-use-downloads-folder').addEventListener('click', handleUseDownloadsFolder);

  $('meta-cover-url').addEventListener('input', updateCoverPreview);
  $('meta-cover-url').addEventListener('change', () => {
    const cur = $('meta-cover-url').value.trim();
    if (/^https?:\/\//i.test(cur)) {
      $('meta-cover-url').value = toHighResCoverUrl(cur) || cur;
    }
    updateCoverPreview();
  });
  $('cover-preview').addEventListener('load', () => {
    delete $('cover-preview').dataset.wpbHttpsRetriedUrl;
  });
  $('cover-preview').addEventListener('error', () => {
    const coverEl = $('cover-preview');
    const failedUrl = $('meta-cover-url').value.trim();
    if (!failedUrl || /^data:/i.test(failedUrl)) return;
    if (/^http:\/\/(?!localhost(?::|\/|$)|127\.0\.0\.1(?::|\/|$)|\[::1\](?::|\/|$))/i.test(failedUrl)) {
      const upgradedUrl = `https://${failedUrl.slice(7)}`;
      if (coverEl.dataset.wpbHttpsRetriedUrl !== upgradedUrl) {
        coverEl.dataset.wpbHttpsRetriedUrl = upgradedUrl;
        $('meta-cover-url').value = upgradedUrl;
        state.metadata.coverUrl = upgradedUrl;
        state.metadata.coverThumbUrl = upgradedUrl;
        updateCoverPreview();
        appendLog(`[IMG] Capa HTTP falhou (${failedUrl}) — tentando HTTPS...`, 'debug');
        return;
      }
    }
    delete coverEl.dataset.wpbHttpsRetriedUrl;
    const fallbackCover = generateDefaultCoverDataUrl({
      title: state.metadata.title || $('meta-title').value.trim(),
      author: state.metadata.author || $('meta-author').value.trim()
    });
    if (fallbackCover) {
      $('meta-cover-url').value = fallbackCover;
      state.metadata.coverUrl = fallbackCover;
      state.metadata.coverThumbUrl = fallbackCover;
      updateCoverPreview();
      appendLog(`[IMG] Falha ao carregar capa remota (${failedUrl}) — capa padrão aplicada automaticamente.`, 'debug');
    }
  });
  $('btn-upload-cover').addEventListener('click', () => $('input-upload-cover').click());
  $('input-upload-cover').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        await handleUploadCoverFile(file);
      } catch (err) {
        showBanner(err.message, 'error');
      }
    }
    e.target.value = '';
  });
  $('btn-generate-cover').addEventListener('click', handleGenerateCover);
  $('btn-edit-cover').addEventListener('click', openCoverEditorModal);
  $('btn-clear-cover').addEventListener('click', () => {
    $('meta-cover-url').value = '';
    state.metadata.coverUrl = '';
    state.metadata.coverThumbUrl = '';
    updateCoverPreview();
  });
  $('btn-reload-cover').addEventListener('click', handleReloadCover);
  $('btn-preview-chapter').addEventListener('click', () => openChapterPreview(-1));
  $('btn-preview-toggle-edit').addEventListener('click', () => {
    setPreviewEditMode(!state.activePreviewEditable);
  });
  $('btn-preview-save-edit').addEventListener('click', handleSavePreviewEdit);
  $('btn-preview-pick-content')?.addEventListener('click', () => {
    const modal = $('preview-modal');
    if (modal?.open) modal.close('pick');
    handleStartSelectorPicker('content', { refreshPreview: true });
  });
  $('btn-preview-pick-exclude')?.addEventListener('click', () => {
    const modal = $('preview-modal');
    if (modal?.open) modal.close('pick');
    handleStartSelectorPicker('exclude', { refreshPreview: true });
  });
  $('preview-modal').addEventListener('close', () => {
    setPreviewEditMode(false);
    if ($('preview-modal').returnValue !== 'pick') {
      state.activePreviewChapter = null;
    }
  });
  $('btn-merge-chapters').addEventListener('click', openMergeChaptersModal);
  $('btn-confirm-merge-chapters').addEventListener('click', applyMergeSelectedChapters);
  $('opt-cover-jpeg').addEventListener('change', updateCoverPreview);
  const handleReaderPresetChange = async (presetKey) => {
    applyReaderPreset(presetKey);
    if (presetKey !== 'custom') {
      const regenerated = buildEpubStylesheet({
        fontFamily: state.options.fontFamily,
        textAlign: state.options.textAlign,
        lineHeight: state.options.lineHeight,
        paragraphIndent: state.options.paragraphIndent
      });
      $('opt-stylesheet').value = regenerated;
      state.options.stylesheet = regenerated;
    }
    updateCoverPreview();
    await saveOptions();
  };
  $('reader-preset').addEventListener('change', () => handleReaderPresetChange($('reader-preset').value));
  $('adv-reader-preset').addEventListener('change', () => handleReaderPresetChange($('adv-reader-preset').value));

  $('btn-toggle-all-volumes').addEventListener('click', toggleAllVolumesSelection);
  $('btn-filter-clear-vol').addEventListener('click', () => {
    state.volumeFilter = null;
    renderAllChapterViews();
  });

  const applyRangeSelection = () => {
    const a = parseInt($('first-chapter').value, 10);
    const b = parseInt($('last-chapter').value, 10);
    if (Number.isNaN(a) || Number.isNaN(b)) return;
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    state.chapters.forEach((ch, idx) => {
      ch.included = idx >= min && idx <= max;
    });
    syncChapterSelectionViews();
  };
  $('first-chapter').addEventListener('change', applyRangeSelection);
  $('last-chapter').addEventListener('change', applyRangeSelection);
  let chapterFilterTimer = null;
  $('chapter-filter').addEventListener('input', () => {
    if (chapterFilterTimer) clearTimeout(chapterFilterTimer);
    chapterFilterTimer = setTimeout(() => {
      chapterFilterTimer = null;
      renderChaptersTable();
    }, 120);
  });

  for (const r of document.querySelectorAll('input[name="pack-mode"]')) {
    r.addEventListener('change', async () => {
      if (!r.checked) return;
      state.options.lastPackMode = r.value === 'single' ? 'single' : 'by-volume';
      await saveOptions();
    });
  }

  $('master-checkbox').addEventListener('change', () => {
    const target = $('master-checkbox').checked;
    for (const { ch } of getVisibleChapters()) {
      ch.included = target;
    }
    syncChapterSelectionViews();
  });

  $('btn-select-all').addEventListener('click', () => {
    state.chapters.forEach((c) => {
      c.included = true;
    });
    syncChapterSelectionViews();
  });
  $('btn-unselect-all').addEventListener('click', () => {
    state.chapters.forEach((c) => {
      c.included = false;
    });
    syncChapterSelectionViews();
  });
  $('btn-reverse-order').addEventListener('click', () => {
    if (state.running || state.batchRunning) {
      showBanner(t('msgLoadBlockedExportRunning'), 'error');
      return;
    }
    state.chapters.reverse();
    state.chapters.forEach((ch, idx) => {
      ch.index = idx + 1;
    });
    state.lastClickedIdx = -1;
    state.lastClickedChapState = null;
    state.lastClickedVolIdx = -1;
    state.lastClickedVolState = null;
    populateRangeSelects();
    renderAllChapterViews();
  });
  $('btn-remove-unchecked')?.addEventListener('click', handleRemoveUncheckedChapters);
  $('btn-undo-remove-chapters')?.addEventListener('click', handleUndoRemoveChapters);
  $('btn-confirm-new-volume')?.addEventListener('click', confirmNewVolumeModal);
  $('new-volume-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmNewVolumeModal();
    }
  });
  $('btn-select-failed').addEventListener('click', () => {
    state.chapters.forEach((c) => {
      c.included = c.status === 'error';
    });
    populateRangeSelects();
    renderAllChapterViews();
  });

  $('toggle-show-urls').addEventListener('change', () => {
    state.showUrls = $('toggle-show-urls').checked;
    renderChaptersTable();
  });

  $('btn-copy-urls').addEventListener('click', async () => {
    const urls = state.chapters
      .filter((c) => c.included)
      .map((c) => c.url)
      .join('\n');
    if (!urls) return;
    try {
      await navigator.clipboard.writeText(urls);
      showBanner(t('msgCopiedUrls', { count: urls.split('\n').length }), 'success');
    } catch (err) {
      showBanner(err?.message || 'Clipboard error', 'error');
    }
  });

  $('btn-pack-epub').addEventListener('click', handlePackEpub);
  $('btn-retry-failed').addEventListener('click', handlePackEpub);
  $('btn-pause').addEventListener('click', () => {
    if (!state.running && !state.batchRunning) return;
    state.paused = !state.paused;
    $('btn-pause').textContent = state.paused ? t('btnResume') : t('btnPause');
    if (state.paused) {
      const curLabel = $('progress-label').textContent;
      if (curLabel && curLabel !== t('progressPaused')) {
        state._prePauseProgressLabel = curLabel;
      }
      $('progress-label').textContent = t('progressPaused');
    } else {
      clearSpaDomainCircuit();
      if ($('progress-label').textContent === t('progressPaused') && state._prePauseProgressLabel) {
        $('progress-label').textContent = state._prePauseProgressLabel;
        state._prePauseProgressLabel = '';
      }
    }
  });
  const cancelDialog = $('confirm-cancel-modal');
  $('btn-cancel').addEventListener('click', () => {
    if (!state.running && !state.batchRunning) return;
    cancelDialog.showModal();
  });
  $('btn-confirm-cancel-run').addEventListener('click', () => {
    cancelDialog.close('confirm');
    if (state.running || state.batchRunning) state.abortController?.abort();
  });

  // Warn before closing/reloading the tab while an export is running (Chrome and Firefox)
  window.addEventListener('beforeunload', (e) => {
    if (!state.running && !state.batchRunning) return;
    e.preventDefault();
    e.returnValue = '';
  });

  wireVolumeAndUrlModalEvents();
  wireSettingsIoEvents({ applyLanguageChoice });
  wireSmartAssistantEvents();
  wireCoverGalleryEvents({ onEditCover: openCoverEditorModal });
  initSettingsNav();
  wireDomainRulesModalEvents({
    onReloadCurrentSeries: () => state.onSmartReloadRequested?.()
  });

  const actionsMenu = $('chapters-actions-menu');
  if (actionsMenu) {
    actionsMenu.addEventListener('click', (e) => {
      if (e.target?.closest?.('button')) {
        actionsMenu.open = false;
      }
    });
    document.addEventListener('click', (e) => {
      if (actionsMenu.open && !actionsMenu.contains(e.target)) {
        actionsMenu.open = false;
      }
    });
  }

  for (const filterBtn of document.querySelectorAll('.log-filter-btn')) {
    filterBtn.addEventListener('click', () => {
      setLogFilter(filterBtn.dataset.logFilter || 'all');
    });
  }
  $('btn-copy-logs').addEventListener('click', async () => {
    if (state.logs.length === 0) return;
    try {
      await navigator.clipboard.writeText(formatLogsPlainText());
      showBanner(t('msgLogsCopied'), 'success');
    } catch (err) {
      showBanner(err?.message || 'Clipboard error', 'error');
    }
  });
  const clearLogsDialog = $('confirm-clear-logs-modal');
  $('btn-clear-logs').addEventListener('click', () => {
    if (state.logs.length === 0) return;
    clearLogsDialog.showModal();
  });
  $('btn-confirm-clear-logs').addEventListener('click', () => {
    clearLogsDialog.close('confirm');
    state.logs = [];
    $('log-output').textContent = t('logsCleared');
    updateLogBadges();
  });
  $('btn-download-logs').addEventListener('click', async () => {
    const blob = new Blob([formatLogsPlainText()], { type: 'text/plain;charset=utf-8' });
    try {
      await downloadBlobToChrome(blob, 'webpullbook-log.txt');
    } catch (err) {
      if (!/cancel/i.test(err?.message || '')) {
        showBanner(err?.message || 'Download error', 'error');
      }
    }
  });

  // Backdrop click-outside dismiss fallback for browsers without native dialog closedby="any" (e.g. Firefox < 141)
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog || !dialog.open) return;
      const rect = dialog.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        dialog.close();
      }
    });
  }

  const extUrl = typeof chrome !== 'undefined' ? chrome.runtime?.getURL?.('') || '' : '';
  if (extUrl.startsWith('moz-extension://') && chrome?.permissions) {
    chrome.permissions.onAdded?.addListener(() => {
      checkFirefoxHostPermissions();
    });
    chrome.permissions.onRemoved?.addListener(() => {
      checkFirefoxHostPermissions();
    });
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.wpbLibrary?.newValue) {
        state.library = changes.wpbLibrary.newValue;
        renderLibrary();
        renderCacheSessions();
      }
      if (changes.wpbDomainRules?.newValue) {
        state.domainRules = sanitizeDomainRules(changes.wpbDomainRules.newValue);
        renderDomainRules();
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'wpb-color-scheme') {
      applyThemeChoice(e.newValue || 'system');
    }
  });

  const darkSchemeMq = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (darkSchemeMq) {
    darkSchemeMq.addEventListener('change', () => {
      if (state.options.theme === 'system') {
        applyThemeChoice('system');
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key !== 'Enter') return;
    if (document.querySelector('dialog[open]')) return;
    if (e.target?.closest?.('textarea, [contenteditable="true"]')) return;
    if (state.running || state.batchRunning) return;
    const packBtn = $('btn-pack-epub');
    if (!packBtn || packBtn.disabled) return;
    e.preventDefault();
    handlePackEpub();
  });
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const initialUrl = params.get('url');
  const rawSourceTabId = params.get('sourceTabId');
  const parsedTabId = rawSourceTabId && /^\d+$/.test(rawSourceTabId) ? parseInt(rawSourceTabId, 10) : null;
  const hasInitialUrl = Boolean(initialUrl && /^https?:\/\//i.test(initialUrl));
  if (hasInitialUrl) {
    setLoadingOverlay(true, initialUrl);
  }

  try {
    state.onCacheChanged = renderCacheSessions;
    state.onLibraryUpdateAfterExport = updateLibraryAfterExport;
    state.onOpenChapterPreview = openChapterPreview;
    state.onSmartPickRequested = (mode, opts) => handleStartSelectorPicker(mode, opts);
    state.onSmartReloadRequested = async () => {
      const target = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
      if (target) await handleLoadSeries(target);
    };
    state.onSmartNextPicked = () => {
      renderSmartAssistant();
    };
    state.onSmartPreviewPickUpdated = async () => {
      const ch = state.activePreviewChapter;
      if (!ch) return;
      const idx = state.chapters.indexOf(ch);
      if (idx !== -1) await openChapterPreview(idx);
    };

    populateRegistries();
    applyStaticIcons();
    const manifestVer = typeof chrome !== 'undefined' ? chrome.runtime?.getManifest?.()?.version_name || chrome.runtime?.getManifest?.()?.version : '';
    if (manifestVer) {
      const label = manifestVer.startsWith('v') ? manifestVer : `v${manifestVer}`;
      if ($('about-version-badge')) $('about-version-badge').textContent = label;
      if ($('workspace-version-footer')) $('workspace-version-footer').textContent = label;
    }
    await loadOptions(applyLanguageChoice);
    await checkFirefoxHostPermissions();
    await loadDomainRules();
    await cacheStore.pruneExpired();
    await loadLibrary(renderLibrary);
    await renderCacheSessions();
    wireEvents();
    updateTabsScrollHints();

    if (hasInitialUrl) {
      $('starting-url').value = initialUrl;
      if (state.firefoxPermMissing) {
        pendingInitialLoad = { url: initialUrl, sourceTabId: parsedTabId };
        appendLog('[PERM] Aguardando permissão de acesso em sites no Firefox antes de carregar URL inicial.', 'info');
      } else {
        await handleLoadSeries(initialUrl, { sourceTabId: parsedTabId });
      }
    }
  } finally {
    setLoadingOverlay(false);
  }
}

init();
