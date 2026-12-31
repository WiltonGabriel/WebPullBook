import { AI_PROVIDERS, buildEpubStylesheet, testAiProviderConnection } from '../../core/parser-engine.js';
import { genericHtmlParser } from '../../parsers/generic-html.js';
import { $, DEFAULT_OPTIONS, applyResolvedPackMode, state, t } from '../state.js';
import { appendLog, initConfirmModal, openConfirmModal, showBanner } from '../ui/logger.js';
import { getVolumeGroups } from '../book/chapters-ui.js';
import { refreshSettingsIndicators } from './settings-nav-ui.js';
import {
  applyExtractionMode,
  applyThemeChoice,
  populateAiModelSuggestions,
  readOptionsFromUi,
  sanitizeImportedOptions,
  saveOptions,
  stripSensitiveOptions,
  stripSiteScopedOptions,
  syncOptionsToUi,
  updateAiProviderFieldsUi,
  updateExtractionModeSummary,
  updatePackButtonLabel,
  updateReaderPresetWarning,
  updateTypographyPreview
} from './options-storage.js';
import {
  clearSavedDirectoryHandle,
  updatePathPreview,
  updateSaveLocationUi
} from '../export/directory-handle.js';
import { handleSaveDomainRule, sanitizeDomainRules, saveDomainRules } from './domain-rules-ui.js';
import { handleAutoDetectSelectors, handleTestSelectors } from '../book/selector-tester-ui.js';
import { downloadBlobToChrome } from '../export/download-storage.js';
import { handleStartSelectorPicker, registerPickerMessageListener } from '../tabs/tab-picker.js';
import { openAiDisclaimerModal } from '../assistant/smart-assistant-ui.js';

export function wireSettingsIoEvents({ applyLanguageChoice }) {
  $('output-format').addEventListener('change', async () => {
    readOptionsFromUi();
    updatePackButtonLabel();
    updateReaderPresetWarning();
    await saveOptions();
  });

  $('opt-default-pack-mode')?.addEventListener('change', async () => {
    readOptionsFromUi();
    const pref = state.options.defaultPackMode;
    if (pref === 'by-volume' || pref === 'single') {
      state.options.lastPackMode = pref;
      const modeRadio = document.querySelector(`input[name="pack-mode"][value="${pref}"]`);
      if (modeRadio) modeRadio.checked = true;
    } else {
      const volCount = state.chapters.length > 0 ? getVolumeGroups().length : 2;
      applyResolvedPackMode(volCount);
    }
    await saveOptions();
  });

  $('opt-remember-pack-mode')?.addEventListener('change', async () => {
    readOptionsFromUi();
    if (state.chapters.length > 0 || state.options.defaultPackMode !== 'auto') {
      const volCount = state.chapters.length > 0 ? getVolumeGroups().length : 2;
      applyResolvedPackMode(volCount);
    }
    await saveOptions();
  });

  const typoIds = ['opt-font-family', 'opt-text-align', 'opt-line-height', 'opt-paragraph-indent'];
  for (const tid of typoIds) {
    $(tid).addEventListener('change', async () => {
      readOptionsFromUi({ markCustom: true });
      const regenerated = buildEpubStylesheet({
        fontFamily: state.options.fontFamily,
        textAlign: state.options.textAlign,
        lineHeight: state.options.lineHeight,
        paragraphIndent: state.options.paragraphIndent
      });
      $('opt-stylesheet').value = regenerated;
      state.options.stylesheet = regenerated;
      updateTypographyPreview();
      await saveOptions();
    });
  }

  const dedicatedAdvIds = new Set([
    ...typoIds,
    'opt-safe-mode',
    'adv-reader-preset',
    'adv-extraction-mode',
    'opt-extraction-mode',
    'opt-parser',
    'opt-first-chapter-url',
    'opt-second-chapter-url',
    'opt-next-selector',
    'opt-smart-ask-ambiguous',
    'opt-smart-confirm-next',
    'opt-smart-include-sidebar',
    'opt-smart-autofill-selectors',
    'opt-crawl-next',
    'opt-request-timeout-sec',
    'opt-spa-timeout-sec',
    'opt-skip-short-chapters',
    'opt-min-chapter-words',
    'opt-ai-enabled',
    'opt-ai-depth-mode',
    'opt-ai-provider',
    'opt-ai-model',
    'opt-ai-base-url',
    'opt-ai-api-key',
    'opt-comic-layout',
    'opt-comic-filter-small',
    'opt-cbz-comicinfo',
    'opt-scroll-lazy-images',
    'opt-ui-lang',
    'opt-theme',
    'opt-default-pack-mode',
    'opt-remember-pack-mode'
  ]);
  const advInputs = document.querySelectorAll('#tab-advanced input, #tab-advanced select, #tab-advanced textarea');
  for (const el of advInputs) {
    if (dedicatedAdvIds.has(el.id) || el.type === 'file') {
      continue;
    }
    el.addEventListener('change', async () => {
      readOptionsFromUi({ markCustom: true });
      await saveOptions();
    });
  }

  const confirmResetDialog = $('confirm-reset-modal');
  initConfirmModal();

  const resetOptionSection = (sectionHeadingKey, keys, afterReset) => {
    const sectionName = t(sectionHeadingKey);
    openConfirmModal({
      title: t('modalResetSectionTitle', { section: sectionName }),
      desc: t('modalResetSectionDesc', { section: sectionName }),
      confirmLabel: t('btnConfirmResetSection'),
      onConfirm: () => {
        for (const key of keys) {
          state.options[key] = DEFAULT_OPTIONS[key];
        }
        const tail = afterReset ? afterReset() : null;
        syncOptionsToUi();
        showBanner(t('msgSectionReset', { section: sectionName }), 'info');
        confirmResetDialog.close('confirm');
        Promise.resolve(tail).then(() => saveOptions());
      }
    });
  };

  $('btn-reset-files').addEventListener('click', () =>
    resetOptionSection(
      'advFilesHeading',
      [
        'saveTargetMode',
        'customDirName',
        'rootFolderName',
        'folderLayout',
        'customFolderTemplate',
        'customFilename',
        'noSaveAs',
        'removeIllegal'
      ],
      async () => {
        await clearSavedDirectoryHandle();
        updateSaveLocationUi();
        updatePathPreview();
      }
    )
  );

  $('btn-reset-export').addEventListener('click', () =>
    resetOptionSection('advExportHeading', [
      'defaultPackMode',
      'rememberLastPackMode',
      'lastPackMode',
      'maxChaptersPerEpub',
      'createEpub3',
      'popupFootnotes',
      'addInfoPage',
      'infoPageMode',
      'infoPageTitle',
      'infoShowTitle',
      'infoShowAuthor',
      'infoShowGenres',
      'infoShowSource',
      'infoShowSynopsis',
      'includeTocPage',
      'tocPageMode',
      'tocTitle',
      'bookStartPage',
      'addEndPage',
      'endPageTitle',
      'endPageMessage',
      'endShowSummary',
      'endShowSource',
      'endShowGenerator',
      'removeNavLinks',
      'pdfPageSize',
      'pdfMargins',
      'pdfChapterBreak',
      'mdYamlFrontmatter',
      'comicLayoutMode',
      'filterSmallComicImages',
      'cbzIncludeComicInfo',
      'scrollLazyImages'
    ])
  );

  $('btn-reset-extraction').addEventListener('click', () =>
    resetOptionSection(
      'advExtractionHeading',
      [
        'parserId',
        'extractionMode',
        'smartAskAmbiguous',
        'smartConfirmNext',
        'smartIncludeSidebar',
        'smartAutoFillSelectors',
        'smartFirstChapterUrl',
        'smartSecondChapterUrl',
        'customNextSelector',
        'customListSelector',
        'customContentSelector',
        'customExcludeSelector',
        'customStripPatterns',
        'crawlNextLinks'
      ],
      () => {
        state.activeParser = genericHtmlParser;
        state.appliedRuleDomain = '';
        state.autoFilledSelectors = null;
        if ($('smart-first-url')) $('smart-first-url').value = '';
        if ($('smart-second-url')) $('smart-second-url').value = '';
      }
    )
  );

  $('btn-reset-ai')?.addEventListener('click', () =>
    resetOptionSection(
      'summaryAiSettings',
      ['aiEnabled', 'aiDepthMode', 'aiProvider', 'aiApiKey', 'aiBaseUrl', 'aiModel'],
      () => {
        state.aiResult = null;
        populateAiModelSuggestions([]);
        if ($('ai-test-result')) $('ai-test-result').classList.add('hidden');
        if ($('opt-ai-api-key')) $('opt-ai-api-key').value = '';
      }
    )
  );

  $('btn-reset-network').addEventListener('click', () =>
    resetOptionSection('advNetworkOnlyHeading', [
      'delayMs',
      'concurrency',
      'maxRetries',
      'safeRpm',
      'safeBatchSize',
      'renderWaitMs',
      'requestTimeoutSec',
      'spaTimeoutSec',
      'safeMode',
      'autoPauseOnRateLimit',
      'continueOnError',
      'skip404',
      'skipShortChapters',
      'minChapterWords',
      'renderWithTab',
      'autoFallbackTab',
      'preferOpenTabDom'
    ])
  );

  $('btn-reset-images').addEventListener('click', () =>
    resetOptionSection('advImagesHeading', [
      'compressedResolution',
      'compressedFormat',
      'imageQuality',
      'restrictCoverJpeg',
      'compressImages',
      'skipImages',
      'useSvgForImages'
    ])
  );

  $('btn-reset-css').addEventListener('click', () =>
    resetOptionSection(
      'advTypoHeading',
      ['fontFamily', 'textAlign', 'lineHeight', 'paragraphIndent', 'stylesheet'],
      updateTypographyPreview
    )
  );

  $('btn-auto-detect-selectors').addEventListener('click', () => handleAutoDetectSelectors());
  $('btn-test-selectors').addEventListener('click', () => handleTestSelectors());
  $('btn-pick-list-selector').addEventListener('click', () => handleStartSelectorPicker('list'));
  $('btn-pick-content-selector').addEventListener('click', () => handleStartSelectorPicker('content'));
  $('btn-pick-exclude-selector').addEventListener('click', () => handleStartSelectorPicker('exclude'));
  $('btn-pick-next-selector')?.addEventListener('click', () => handleStartSelectorPicker('next'));

  const onExtractionModeChange = async (val) => {
    applyExtractionMode(val);
    await saveOptions();
  };
  $('adv-extraction-mode')?.addEventListener('change', () => onExtractionModeChange($('adv-extraction-mode').value));
  $('opt-extraction-mode')?.addEventListener('change', () => onExtractionModeChange($('opt-extraction-mode').value));
  $('opt-parser')?.addEventListener('change', () => {
    readOptionsFromUi();
    updateExtractionModeSummary();
    saveOptions();
  });
  for (const toggleId of [
    'opt-smart-ask-ambiguous',
    'opt-smart-confirm-next',
    'opt-smart-include-sidebar',
    'opt-smart-autofill-selectors',
    'opt-crawl-next'
  ]) {
    $(toggleId)?.addEventListener('change', () => {
      readOptionsFromUi({ markExtractionCustom: true });
      saveOptions();
    });
  }
  $('opt-first-chapter-url')?.addEventListener('input', () => {
    if ($('smart-first-url')) $('smart-first-url').value = $('opt-first-chapter-url').value;
    readOptionsFromUi();
  });
  $('opt-second-chapter-url')?.addEventListener('input', () => {
    if ($('smart-second-url')) $('smart-second-url').value = $('opt-second-chapter-url').value;
    readOptionsFromUi();
  });

  $('opt-ai-enabled')?.addEventListener('change', async () => {
    const enabledEl = $('opt-ai-enabled');
    if (enabledEl?.checked && !state.options.aiConsentAccepted) {
      enabledEl.checked = false;
      openAiDisclaimerModal(async () => {
        if (enabledEl) enabledEl.checked = true;
        readOptionsFromUi();
        await saveOptions();
      });
      return;
    }
    readOptionsFromUi();
    await saveOptions();
  });

  $('opt-ai-depth-mode')?.addEventListener('change', async () => {
    const val = $('opt-ai-depth-mode')?.value === 'deep' ? 'deep' : 'eco';
    state.options.aiDepthMode = val;
    if ($('ai-depth-mode-quick')) $('ai-depth-mode-quick').value = val;
    refreshSettingsIndicators();
    await saveOptions();
  });

  $('opt-ai-provider')?.addEventListener('change', async () => {
    const prov = $('opt-ai-provider').value || 'gemini';
    const cfg = AI_PROVIDERS[prov] || AI_PROVIDERS.gemini;
    populateAiModelSuggestions([]);
    if ($('opt-ai-model')) $('opt-ai-model').value = cfg.defaultModel;
    if ($('ai-test-result')) $('ai-test-result').classList.add('hidden');
    updateAiProviderFieldsUi();
    readOptionsFromUi();
    await saveOptions();
  });

  for (const fieldId of [
    'opt-ai-model',
    'opt-ai-base-url',
    'opt-request-timeout-sec',
    'opt-spa-timeout-sec',
    'opt-skip-short-chapters',
    'opt-min-chapter-words',
    'opt-comic-layout',
    'opt-comic-filter-small',
    'opt-cbz-comicinfo',
    'opt-scroll-lazy-images'
  ]) {
    $(fieldId)?.addEventListener('change', async () => {
      readOptionsFromUi();
      await saveOptions();
    });
  }

  $('btn-save-ai-key')?.addEventListener('click', async () => {
    const keyInput = $('opt-ai-api-key');
    const draft = (keyInput?.value || '').trim();
    if (!draft) {
      showBanner(t('aiKeySaveEmptyMsg'), 'info');
      return;
    }
    state.options.aiApiKey = draft;
    if (keyInput) keyInput.value = '';
    readOptionsFromUi();
    await saveOptions();
    updateAiProviderFieldsUi();
    appendLog('[AI] Chave/token de API salvo localmente (modo somente gravação).', 'info');
    showBanner(t('aiKeySavedBanner'), 'success');
  });

  $('btn-clear-ai-key')?.addEventListener('click', async () => {
    state.options.aiApiKey = '';
    if ($('opt-ai-api-key')) $('opt-ai-api-key').value = '';
    readOptionsFromUi();
    await saveOptions();
    updateAiProviderFieldsUi();
    appendLog('[AI] Chave/token de API removido.', 'info');
    showBanner(t('aiKeyClearedBanner'), 'info');
  });

  $('btn-test-ai-connection')?.addEventListener('click', async () => {
    readOptionsFromUi();
    const effectiveKey = ($('opt-ai-api-key')?.value || '').trim() || state.options.aiApiKey;
    const resEl = $('ai-test-result');
    const btn = $('btn-test-ai-connection');
    if (btn) btn.disabled = true;
    if (resEl) {
      resEl.textContent = t('aiTestingConnection');
      resEl.classList.remove('hidden', 'ai-status-ok', 'ai-status-err');
    }
    try {
      const result = await testAiProviderConnection({
        provider: state.options.aiProvider,
        apiKey: effectiveKey,
        baseUrl: state.options.aiBaseUrl,
        model: state.options.aiModel
      });
      const models = Array.isArray(result?.availableModels) ? result.availableModels : [];
      populateAiModelSuggestions(models);
      const modelInput = $('opt-ai-model');
      if (result?.model && modelInput && (!modelInput.value.trim() || result.autoFilledModel)) {
        modelInput.value = result.model;
        readOptionsFromUi();
        await saveOptions();
      }
      const activeModel = result?.model || state.options.aiModel || '';
      if (resEl) {
        resEl.textContent =
          models.length > 0
            ? t('aiTestConnectionOkModels', { model: activeModel, count: models.length })
            : t('aiTestConnectionOk', { model: activeModel });
        resEl.classList.add('ai-status-ok');
      }
    } catch (err) {
      const fallbackModels = Array.isArray(err?.availableModels) ? err.availableModels : [];
      if (fallbackModels.length > 0) {
        populateAiModelSuggestions(fallbackModels);
        const modelInput = $('opt-ai-model');
        if (modelInput && !modelInput.value.trim() && err.recommendedModel) {
          modelInput.value = err.recommendedModel;
          readOptionsFromUi();
          await saveOptions();
        }
      }
      if (resEl) {
        const baseErr = t('aiTestConnectionErr', { error: err.message });
        resEl.textContent =
          fallbackModels.length > 0
            ? `${baseErr} ${t('aiTestModelsLoadedHint', { count: fallbackModels.length })}`
            : baseErr;
        resEl.classList.add('ai-status-err');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  registerPickerMessageListener();

  $('btn-save-domain-rule').addEventListener('click', () => handleSaveDomainRule());

  $('btn-export-opts').addEventListener('click', async () => {
    readOptionsFromUi();
    const bundle = {
      options: stripSensitiveOptions(stripSiteScopedOptions(state.options)),
      domainRules: state.domainRules
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    try {
      await downloadBlobToChrome(blob, 'webpullbook-options.json');
    } catch (err) {
      if (!/cancel/i.test(err?.message || '')) {
        showBanner(err?.message || 'Export error', 'error');
      }
    }
  });

  $('input-import-opts').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid bundle structure');
      }
      const hasOptionsProp = Object.hasOwn(parsed, 'options');
      const rawOpts = hasOptionsProp ? parsed.options : parsed;
      const sanitizedOpts = stripSiteScopedOptions(sanitizeImportedOptions(rawOpts));
      let importedRules = null;
      if (Object.hasOwn(parsed, 'domainRules') && parsed.domainRules !== undefined) {
        if (!parsed.domainRules || typeof parsed.domainRules !== 'object' || Array.isArray(parsed.domainRules)) {
          throw new Error('Invalid domainRules object');
        }
        importedRules = sanitizeDomainRules(parsed.domainRules);
      }

      state.options = sanitizedOpts;
      if (importedRules) {
        state.domainRules = { ...state.domainRules, ...importedRules };
        await saveDomainRules();
      }
      syncOptionsToUi();
      applyThemeChoice(state.options.theme);
      applyLanguageChoice(state.options.uiLang);
      await saveOptions();
      showBanner('OK', 'success');
    } catch (err) {
      showBanner(`JSON Error: ${err.message}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('btn-reset-all-opts').addEventListener('click', () => {
    openConfirmModal({
      title: t('modalResetTitle'),
      desc: t('modalResetDesc'),
      confirmLabel: t('btnConfirmResetAll'),
      onConfirm: () => {
        state.customDirHandle = null;
        state.customDirPermission = 'none';
        state.activeParser = genericHtmlParser;
        state.appliedRuleDomain = '';
        state.autoFilledSelectors = null;
        state.seriesRequiresTab = false;
        state.options = {
          ...DEFAULT_OPTIONS,
          uiLang: state.options.uiLang,
          theme: state.options.theme,
          cacheTtlDays: state.options.cacheTtlDays
        };
        syncOptionsToUi();
        showBanner(t('msgOptionsReset'), 'info');
        confirmResetDialog.close('confirm');
        clearSavedDirectoryHandle().then(() => saveOptions());
      }
    });
  });
}
