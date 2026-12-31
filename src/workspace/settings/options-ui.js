/**
 * Workspace options form DOM binding (`syncOptionsToUi` / `readOptionsFromUi` / `syncMetadataToUi`),
 * profile/mode switches, and backwards-compatible preview helper re-exports.
 */
import { DEFAULT_CACHE_TTL_DAYS } from '../../core/cache-store.js';
import { AI_PROVIDERS, sanitizeFilename } from '../../core/parser-engine.js';
import { getParserById } from '../../parsers/index.js';
import { updatePathPreview, updateSaveLocationUi } from '../export/directory-handle.js';
import {
  $,
  EXTRACTION_MODES,
  READER_PRESETS,
  resolveExtractionMode,
  resolveReaderPreset,
  state,
  t
} from '../state.js';
import {
  applyThemeChoice,
  getDefaultEndPageMessage,
  getDefaultEndPageTitle,
  populateAiModelSuggestions,
  populateRegistries,
  sanitizeCoverPreviewUrl,
  updateAiProviderFieldsUi,
  updateCoverPreview,
  updateEndPagePreview,
  updateExtractionModeSummary,
  updatePackButtonLabel,
  updateReaderPresetSummary,
  updateReaderPresetWarning,
  updateTypographyPreview
} from './options-previews-ui.js';
import { refreshSettingsIndicators } from './settings-nav-ui.js';

export {
  applyThemeChoice,
  getDefaultEndPageMessage,
  getDefaultEndPageTitle,
  populateAiModelSuggestions,
  populateRegistries,
  sanitizeCoverPreviewUrl,
  updateAiProviderFieldsUi,
  updateCoverPreview,
  updateEndPagePreview,
  updateExtractionModeSummary,
  updatePackButtonLabel,
  updateReaderPresetSummary,
  updateReaderPresetWarning,
  updateTypographyPreview
};

export function applyReaderPreset(presetKey) {
  const cfg = READER_PRESETS[presetKey];
  if (!cfg) {
    state.options.readerPreset = 'custom';
    if ($('reader-preset')) $('reader-preset').value = 'custom';
    if ($('adv-reader-preset')) $('adv-reader-preset').value = 'custom';
    updateReaderPresetWarning();
    return;
  }
  state.options = { ...state.options, ...cfg, readerPreset: presetKey };
  syncOptionsToUi();
}

export function applyExtractionMode(modeKey) {
  const cfg = EXTRACTION_MODES[modeKey];
  if (!cfg) {
    state.options.extractionMode = 'custom';
    if ($('adv-extraction-mode')) $('adv-extraction-mode').value = 'custom';
    if ($('opt-extraction-mode')) $('opt-extraction-mode').value = 'custom';
    updateExtractionModeSummary();
    return;
  }
  state.options = { ...state.options, ...cfg, extractionMode: modeKey };
  syncOptionsToUi();
}

export function syncOptionsToUi() {
  const o = state.options;
  $('opt-ui-lang').value = o.uiLang || 'pt';
  $('output-format').value = o.outputFormat || 'epub';
  if ($('opt-default-pack-mode')) {
    $('opt-default-pack-mode').value = ['auto', 'by-volume', 'single'].includes(o.defaultPackMode)
      ? o.defaultPackMode
      : 'auto';
  }
  if ($('opt-remember-pack-mode')) {
    $('opt-remember-pack-mode').checked = o.rememberLastPackMode !== false;
  }
  if (state.chapters.length === 0 && typeof document !== 'undefined') {
    const pref = o.defaultPackMode || 'auto';
    const remember = o.rememberLastPackMode !== false;
    const initialMode =
      remember && (o.lastPackMode === 'by-volume' || o.lastPackMode === 'single')
        ? o.lastPackMode
        : pref === 'by-volume' || pref === 'single'
          ? pref
          : 'by-volume';
    const modeRadio = document.querySelector(`input[name="pack-mode"][value="${initialMode}"]`);
    if (modeRadio) modeRadio.checked = true;
  }
  $('opt-theme').value = o.theme || 'system';
  if ($('opt-library-view-mode')) {
    $('opt-library-view-mode').value = o.libraryViewMode === 'by-site' ? 'by-site' : 'unified';
  }
  $('opt-root-folder').value = o.rootFolderName !== undefined ? o.rootFolderName : 'WebPullBook';
  $('opt-folder-layout').value = o.folderLayout || 'root-title';
  $('opt-folder-template').value = o.customFolderTemplate || '%Root%/%Author%/%Title%';
  $('opt-custom-filename').value = o.customFilename;
  $('opt-no-save-as').checked = o.noSaveAs;
  $('opt-remove-illegal').checked = o.removeIllegal;
  $('opt-epub3').checked = o.createEpub3;
  $('opt-popup-footnotes').checked = o.popupFootnotes !== false;
  $('opt-info-page-mode').value = o.infoPageMode || (o.addInfoPage === false ? 'none' : 'always');
  $('opt-toc-page-mode').value = o.tocPageMode || (o.includeTocPage === false ? 'none' : 'always');
  $('opt-book-start-page').value = o.bookStartPage || 'chapter';
  $('opt-toc-title').value = o.tocTitle || '';
  $('opt-add-end-page').checked = o.addEndPage !== false;
  $('opt-end-title').value = o.endPageTitle || getDefaultEndPageTitle();
  $('opt-end-message').value = o.endPageMessage || getDefaultEndPageMessage();
  $('opt-end-show-summary').checked = o.endShowSummary !== false;
  $('opt-end-show-source').checked = o.endShowSource !== false;
  $('opt-end-show-generator').checked = o.endShowGenerator !== false;
  $('opt-info-title').value = o.infoPageTitle || '';
  $('opt-info-show-title').checked = o.infoShowTitle !== false;
  $('opt-info-show-author').checked = o.infoShowAuthor !== false;
  $('opt-info-show-genres').checked = o.infoShowGenres !== false;
  $('opt-info-show-source').checked = o.infoShowSource !== false;
  $('opt-info-show-synopsis').checked = o.infoShowSynopsis !== false;
  $('opt-remove-nav').checked = o.removeNavLinks;
  $('opt-pdf-page-size').value = o.pdfPageSize || 'auto';
  $('opt-pdf-margins').value = o.pdfMargins || 'standard';
  $('opt-pdf-chapter-break').checked = o.pdfChapterBreak !== false;
  $('opt-md-yaml').checked = Boolean(o.mdYamlFrontmatter);
  if ($('opt-comic-layout')) $('opt-comic-layout').value = o.comicLayoutMode || 'auto';
  if ($('opt-comic-filter-small')) $('opt-comic-filter-small').checked = o.filterSmallComicImages !== false;
  if ($('opt-cbz-comicinfo')) $('opt-cbz-comicinfo').checked = o.cbzIncludeComicInfo !== false;
  if ($('opt-scroll-lazy-images')) $('opt-scroll-lazy-images').checked = Boolean(o.scrollLazyImages);
  $('opt-parser').value = o.parserId;
  if ($('adv-extraction-mode')) $('adv-extraction-mode').value = o.extractionMode || 'auto';
  if ($('opt-extraction-mode')) $('opt-extraction-mode').value = o.extractionMode || 'auto';
  if ($('opt-first-chapter-url')) $('opt-first-chapter-url').value = o.smartFirstChapterUrl || '';
  if ($('opt-second-chapter-url')) $('opt-second-chapter-url').value = o.smartSecondChapterUrl || '';
  if ($('smart-first-url')) $('smart-first-url').value = o.smartFirstChapterUrl || '';
  if ($('smart-second-url')) $('smart-second-url').value = o.smartSecondChapterUrl || '';
  if ($('opt-next-selector')) $('opt-next-selector').value = o.customNextSelector || '';
  if ($('opt-smart-ask-ambiguous')) $('opt-smart-ask-ambiguous').checked = o.smartAskAmbiguous !== false;
  if ($('opt-smart-confirm-next')) $('opt-smart-confirm-next').checked = o.smartConfirmNext !== false;
  if ($('opt-smart-include-sidebar')) $('opt-smart-include-sidebar').checked = o.smartIncludeSidebar !== false;
  if ($('opt-smart-autofill-selectors')) $('opt-smart-autofill-selectors').checked = o.smartAutoFillSelectors !== false;
  if ($('opt-ai-enabled')) $('opt-ai-enabled').checked = Boolean(o.aiEnabled);
  const depthVal = o.aiDepthMode === 'deep' ? 'deep' : 'eco';
  if ($('opt-ai-depth-mode')) $('opt-ai-depth-mode').value = depthVal;
  if ($('ai-depth-mode-quick')) $('ai-depth-mode-quick').value = depthVal;
  if ($('opt-ai-provider')) $('opt-ai-provider').value = AI_PROVIDERS[o.aiProvider] ? o.aiProvider : 'gemini';
  if ($('opt-ai-model')) $('opt-ai-model').value = o.aiModel ?? '';
  if ($('opt-ai-base-url')) $('opt-ai-base-url').value = o.aiBaseUrl || '';
  if ($('opt-ai-api-key')) $('opt-ai-api-key').value = '';
  updateAiProviderFieldsUi();
  $('opt-list-selector').value = o.customListSelector;
  $('opt-content-selector').value = o.customContentSelector;
  $('opt-exclude-selector').value = o.customExcludeSelector;
  $('opt-strip-regex').value = o.customStripPatterns || '';
  $('opt-crawl-next').checked = o.crawlNextLinks !== false;
  $('opt-delay').value = o.delayMs;
  $('opt-concurrency').value = o.concurrency ?? 1;
  $('opt-retries').value = o.maxRetries ?? 2;
  $('opt-safe-mode').checked = Boolean(o.safeMode);
  $('opt-safe-mode-quick').checked = Boolean(o.safeMode);
  $('opt-safe-rpm').value = o.safeRpm ?? 22;
  $('opt-safe-batch').value = o.safeBatchSize ?? 25;
  $('opt-render-wait-ms').value = o.renderWaitMs ?? 950;
  if ($('opt-request-timeout-sec')) $('opt-request-timeout-sec').value = o.requestTimeoutSec ?? 30;
  if ($('opt-spa-timeout-sec')) $('opt-spa-timeout-sec').value = o.spaTimeoutSec ?? 12;
  $('opt-auto-pause-ratelimit').checked = o.autoPauseOnRateLimit !== false;
  $('opt-cache-ttl').value = String(o.cacheTtlDays ?? DEFAULT_CACHE_TTL_DAYS);
  $('opt-max-chapters').value = o.maxChaptersPerEpub;
  $('opt-img-res').value = o.compressedResolution;
  $('opt-img-fmt').value = o.compressedFormat;
  $('opt-image-quality').value = o.imageQuality ?? 85;
  $('opt-continue-on-error').checked = o.continueOnError !== false;
  $('opt-render-with-tab').checked = Boolean(o.renderWithTab);
  $('opt-auto-fallback-tab').checked = o.autoFallbackTab !== false;
  $('opt-prefer-open-tab-dom').checked = o.preferOpenTabDom !== false;
  $('opt-cover-jpeg').checked = o.restrictCoverJpeg;
  $('opt-compress-images').checked = o.compressImages;
  $('opt-skip-images').checked = o.skipImages;
  $('opt-use-svg').checked = o.useSvgForImages;
  $('opt-skip-404').checked = o.skip404;
  if ($('opt-skip-short-chapters')) $('opt-skip-short-chapters').checked = Boolean(o.skipShortChapters);
  if ($('opt-min-chapter-words')) $('opt-min-chapter-words').value = o.minChapterWords ?? 50;
  $('opt-font-family').value = o.fontFamily || 'reader-default';
  $('opt-text-align').value = o.textAlign || 'justify';
  $('opt-line-height').value = o.lineHeight ?? 1.55;
  $('opt-paragraph-indent').checked = Boolean(o.paragraphIndent);
  $('opt-stylesheet').value = o.stylesheet;
  const detectedPreset = resolveReaderPreset(o);
  o.readerPreset = detectedPreset;
  $('reader-preset').value = detectedPreset;
  if ($('adv-reader-preset')) $('adv-reader-preset').value = detectedPreset;
  const detectedExtraction = resolveExtractionMode(o);
  o.extractionMode = detectedExtraction;
  if ($('adv-extraction-mode')) $('adv-extraction-mode').value = detectedExtraction;
  if ($('opt-extraction-mode')) $('opt-extraction-mode').value = detectedExtraction;
  updateReaderPresetWarning();
  updateExtractionModeSummary();
  updateTypographyPreview();
  updatePackButtonLabel();
  updateSaveLocationUi();
  updatePathPreview();
  updateEndPagePreview();
  updateCoverPreview();
  refreshSettingsIndicators();
}

export function readOptionsFromUi({ markCustom = false, markExtractionCustom = false } = {}) {
  const prevPreset = state.options.readerPreset;
  const prevExtractionMode = state.options.extractionMode || 'auto';
  const ttlParsed = parseInt($('opt-cache-ttl').value, 10);
  const concurrencyParsed = parseInt($('opt-concurrency').value, 10);
  const retriesParsed = parseInt($('opt-retries').value, 10);
  const renderWaitParsed = parseInt($('opt-render-wait-ms').value, 10);
  const requestTimeoutParsed = parseInt($('opt-request-timeout-sec')?.value, 10);
  const spaTimeoutParsed = parseInt($('opt-spa-timeout-sec')?.value, 10);
  const minChapterWordsParsed = parseInt($('opt-min-chapter-words')?.value, 10);
  const qualityParsed = parseInt($('opt-image-quality').value, 10);
  const infoPageMode = $('opt-info-page-mode').value || 'always';
  const tocPageMode = $('opt-toc-page-mode').value || 'always';
  const bookStartPage = $('opt-book-start-page').value || 'chapter';
  const rawEndTitle = $('opt-end-title').value.trim();
  const rawEndMessage = $('opt-end-message').value.trim();
  state.options = {
    readerPreset: markCustom ? 'custom' : prevPreset,
    uiLang: $('opt-ui-lang').value || 'pt',
    theme: $('opt-theme').value || 'system',
    libraryViewMode: $('opt-library-view-mode')?.value === 'by-site' ? 'by-site' : 'unified',
    outputFormat: $('output-format').value || 'epub',
    defaultPackMode: $('opt-default-pack-mode')?.value || state.options.defaultPackMode || 'auto',
    rememberLastPackMode: $('opt-remember-pack-mode')
      ? $('opt-remember-pack-mode').checked
      : state.options.rememberLastPackMode !== false,
    lastPackMode: state.options.lastPackMode || '',
    saveTargetMode: state.options.saveTargetMode || 'downloads',
    customDirName: state.options.customDirName || '',
    rootFolderName: $('opt-root-folder').value.trim(),
    folderLayout: $('opt-folder-layout').value || 'root-title',
    customFolderTemplate: $('opt-folder-template').value.trim() || '%Root%/%Author%/%Title%',
    customFilename: $('opt-custom-filename').value.trim() || '%Filename%',
    noSaveAs: $('opt-no-save-as').checked,
    removeIllegal: $('opt-remove-illegal').checked,
    createEpub3: $('opt-epub3').checked,
    popupFootnotes: $('opt-popup-footnotes').checked,
    addInfoPage: infoPageMode !== 'none',
    infoPageMode,
    includeTocPage: tocPageMode !== 'none',
    tocPageMode,
    bookStartPage,
    tocTitle: $('opt-toc-title').value.trim(),
    addEndPage: $('opt-add-end-page').checked,
    endPageTitle: rawEndTitle === getDefaultEndPageTitle() ? '' : rawEndTitle,
    endPageMessage: rawEndMessage === getDefaultEndPageMessage() ? '' : rawEndMessage,
    endShowSummary: $('opt-end-show-summary').checked,
    endShowSource: $('opt-end-show-source').checked,
    endShowGenerator: $('opt-end-show-generator').checked,
    infoPageTitle: $('opt-info-title').value.trim(),
    infoShowTitle: $('opt-info-show-title').checked,
    infoShowAuthor: $('opt-info-show-author').checked,
    infoShowGenres: $('opt-info-show-genres').checked,
    infoShowSource: $('opt-info-show-source').checked,
    infoShowSynopsis: $('opt-info-show-synopsis').checked,
    removeNavLinks: $('opt-remove-nav').checked,
    pdfPageSize: $('opt-pdf-page-size').value || 'auto',
    pdfMargins: $('opt-pdf-margins').value || 'standard',
    pdfChapterBreak: $('opt-pdf-chapter-break').checked,
    mdYamlFrontmatter: $('opt-md-yaml').checked,
    comicLayoutMode: $('opt-comic-layout')?.value || state.options.comicLayoutMode || 'auto',
    filterSmallComicImages: $('opt-comic-filter-small')
      ? $('opt-comic-filter-small').checked
      : state.options.filterSmallComicImages !== false,
    cbzIncludeComicInfo: $('opt-cbz-comicinfo')
      ? $('opt-cbz-comicinfo').checked
      : state.options.cbzIncludeComicInfo !== false,
    scrollLazyImages: $('opt-scroll-lazy-images')
      ? $('opt-scroll-lazy-images').checked
      : Boolean(state.options.scrollLazyImages),
    parserId: $('opt-parser').value || 'auto',
    extractionMode: markExtractionCustom
      ? 'custom'
      : $('opt-extraction-mode')?.value || $('adv-extraction-mode')?.value || prevExtractionMode,
    smartAskAmbiguous: $('opt-smart-ask-ambiguous')
      ? $('opt-smart-ask-ambiguous').checked
      : state.options.smartAskAmbiguous !== false,
    smartConfirmNext: $('opt-smart-confirm-next')
      ? $('opt-smart-confirm-next').checked
      : state.options.smartConfirmNext !== false,
    smartIncludeSidebar: $('opt-smart-include-sidebar')
      ? $('opt-smart-include-sidebar').checked
      : state.options.smartIncludeSidebar !== false,
    smartAutoFillSelectors: $('opt-smart-autofill-selectors')
      ? $('opt-smart-autofill-selectors').checked
      : state.options.smartAutoFillSelectors !== false,
    smartFirstChapterUrl: ($('opt-first-chapter-url')?.value ?? $('smart-first-url')?.value ?? '').trim(),
    smartSecondChapterUrl: ($('opt-second-chapter-url')?.value ?? $('smart-second-url')?.value ?? '').trim(),
    customNextSelector: ($('opt-next-selector')?.value ?? '').trim(),
    aiEnabled: $('opt-ai-enabled') ? $('opt-ai-enabled').checked : Boolean(state.options.aiEnabled),
    aiConsentAccepted: Boolean(state.options.aiConsentAccepted),
    aiProvider: $('opt-ai-provider')?.value || state.options.aiProvider || 'gemini',
    aiApiKey: String(state.options.aiApiKey || '').trim(),
    aiBaseUrl: ($('opt-ai-base-url')?.value ?? state.options.aiBaseUrl ?? '').trim(),
    aiModel: ($('opt-ai-model')?.value ?? state.options.aiModel ?? '').trim(),
    aiDepthMode:
      ($('opt-ai-depth-mode')?.value || $('ai-depth-mode-quick')?.value || state.options.aiDepthMode) === 'deep'
        ? 'deep'
        : 'eco',
    customListSelector: $('opt-list-selector').value.trim(),
    customContentSelector: $('opt-content-selector').value.trim(),
    customExcludeSelector: $('opt-exclude-selector').value.trim(),
    customStripPatterns: $('opt-strip-regex').value,
    customUrlIncludeRegex: String(state.options.customUrlIncludeRegex || '').trim(),
    customUrlExcludeRegex: String(state.options.customUrlExcludeRegex || '').trim(),
    customTitleSelector: String(state.options.customTitleSelector || '').trim(),
    customTitleExcludeSelector: String(state.options.customTitleExcludeSelector || '').trim(),
    customTitleStripRegex: String(state.options.customTitleStripRegex || '').trim(),
    customDomSteps:
      Array.isArray(state.options.customDomSteps) && state.options.customDomSteps.length > 0
        ? state.options.customDomSteps
        : null,
    customSameOriginApi:
      state.options.customSameOriginApi && typeof state.options.customSameOriginApi === 'object'
        ? state.options.customSameOriginApi
        : null,
    customChapterOrder: ['auto', 'asc', 'desc'].includes(state.options.customChapterOrder)
      ? state.options.customChapterOrder
      : 'auto',
    customBookTitleSelector: String(state.options.customBookTitleSelector || '').trim(),
    customAuthorSelector: String(state.options.customAuthorSelector || '').trim(),
    customCoverSelector: String(state.options.customCoverSelector || '').trim(),
    customSynopsisSelector: String(state.options.customSynopsisSelector || '').trim(),
    customChapterTitleSelector: String(state.options.customChapterTitleSelector || '').trim(),
    crawlNextLinks: $('opt-crawl-next').checked,
    delayMs: Math.max(0, Math.min(30000, parseInt($('opt-delay').value, 10) || 0)),
    concurrency: Number.isNaN(concurrencyParsed) ? 1 : Math.max(1, Math.min(6, concurrencyParsed)),
    maxRetries: Number.isNaN(retriesParsed) ? 2 : Math.max(0, Math.min(5, retriesParsed)),
    safeMode: $('opt-safe-mode').checked,
    safeRpm: Math.max(5, Math.min(120, parseInt($('opt-safe-rpm').value, 10) || 22)),
    safeBatchSize: Math.max(0, Math.min(500, parseInt($('opt-safe-batch').value, 10) || 0)),
    autoPauseOnRateLimit: $('opt-auto-pause-ratelimit').checked,
    cacheTtlDays: Number.isNaN(ttlParsed) ? DEFAULT_CACHE_TTL_DAYS : ttlParsed,
    maxChaptersPerEpub: Math.max(1, parseInt($('opt-max-chapters').value, 10) || 10000),
    compressedResolution: Math.max(200, parseInt($('opt-img-res').value, 10) || 1080),
    compressedFormat: $('opt-img-fmt').value,
    imageQuality: Number.isNaN(qualityParsed) ? 85 : Math.max(40, Math.min(98, qualityParsed)),
    continueOnError: $('opt-continue-on-error').checked,
    renderWithTab: $('opt-render-with-tab').checked,
    renderWaitMs: Number.isNaN(renderWaitParsed) ? 950 : Math.max(0, Math.min(5000, renderWaitParsed)),
    requestTimeoutSec: Number.isNaN(requestTimeoutParsed) ? 30 : Math.max(5, Math.min(120, requestTimeoutParsed)),
    spaTimeoutSec: Number.isNaN(spaTimeoutParsed) ? 12 : Math.max(5, Math.min(60, spaTimeoutParsed)),
    autoFallbackTab: $('opt-auto-fallback-tab').checked,
    preferOpenTabDom: $('opt-prefer-open-tab-dom').checked,
    restrictCoverJpeg: $('opt-cover-jpeg').checked,
    compressImages: $('opt-compress-images').checked,
    grayscaleImages: false,
    skipImages: $('opt-skip-images').checked,
    useSvgForImages: $('opt-use-svg').checked,
    skip404: $('opt-skip-404').checked,
    skipShortChapters: $('opt-skip-short-chapters')
      ? $('opt-skip-short-chapters').checked
      : Boolean(state.options.skipShortChapters),
    minChapterWords: Number.isNaN(minChapterWordsParsed)
      ? 50
      : Math.max(0, Math.min(5000, minChapterWordsParsed)),
    fontFamily: $('opt-font-family').value || 'reader-default',
    textAlign: $('opt-text-align').value || 'justify',
    lineHeight: Math.min(2.4, Math.max(1.1, parseFloat($('opt-line-height').value) || 1.55)),
    paragraphIndent: $('opt-paragraph-indent').checked,
    stylesheet: $('opt-stylesheet').value
  };
  state.options.readerPreset = resolveReaderPreset(state.options);
  $('reader-preset').value = state.options.readerPreset;
  if ($('adv-reader-preset')) $('adv-reader-preset').value = state.options.readerPreset;
  state.options.extractionMode = resolveExtractionMode(state.options);
  if ($('adv-extraction-mode')) $('adv-extraction-mode').value = state.options.extractionMode;
  if ($('opt-extraction-mode')) $('opt-extraction-mode').value = state.options.extractionMode;
  if ($('smart-first-url') && $('smart-first-url').value !== state.options.smartFirstChapterUrl) {
    $('smart-first-url').value = state.options.smartFirstChapterUrl || '';
  }
  if ($('smart-second-url') && $('smart-second-url').value !== state.options.smartSecondChapterUrl) {
    $('smart-second-url').value = state.options.smartSecondChapterUrl || '';
  }
  updateReaderPresetWarning();
  updateExtractionModeSummary();
  if (state.options.parserId !== 'auto') {
    state.activeParser = getParserById(state.options.parserId) || state.activeParser;
  }
  updatePathPreview();
  updateEndPagePreview();
}

export function updateResetSeriesButtonState() {
  const btn = $('btn-reset-series');
  if (!btn) return;
  const hasContent = Boolean(
    state.chapters.length > 0 ||
      state.batchQueue.length > 0 ||
      state.metadata?.startingUrl ||
      state.metadata?.title ||
      state.metadata?.coverUrl ||
      ($('starting-url')?.value || '').trim()
  );
  btn.disabled = !hasContent || Boolean(state.running || state.batchRunning);
}

export function syncMetadataToUi() {
  const m = state.metadata;
  $('starting-url').value = m.startingUrl || '';
  $('meta-title').value = m.title || '';
  $('meta-author').value = m.author || '';
  $('meta-language').value = m.language || 'pt';
  $('meta-filename').value = m.filename || sanitizeFilename(m.title || '', true);
  $('meta-cover-url').value = m.coverUrl || '';
  $('meta-genres').value = (m.genres || []).join(', ');
  $('meta-synopsis').value = m.synopsis || '';
  if ($('meta-replacements')) $('meta-replacements').value = m.textReplacements || '';
  $('parser-badge').textContent = t('parserBadge', { name: state.activeParser?.name || 'Universal Smart Extractor' });
  $('series-status-pill').textContent =
    m.status || (state.chapters.length ? t('statusCapsCount', { count: state.chapters.length }) : t('statusWaitingUrl'));
  updateCoverPreview();
  updateEndPagePreview();
  updateResetSeriesButtonState();
}

export function readMetadataFromUi() {
  state.metadata.startingUrl = $('starting-url').value.trim();
  state.metadata.title = $('meta-title').value.trim() || 'WebPullBook';
  state.metadata.author = $('meta-author').value.trim() || '<unknown>';
  state.metadata.language = $('meta-language').value.trim() || 'pt';
  state.metadata.filename = $('meta-filename').value.trim() || sanitizeFilename(state.metadata.title, true);
  state.metadata.coverUrl = $('meta-cover-url').value.trim();
  state.metadata.genres = $('meta-genres').value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  state.metadata.synopsis = $('meta-synopsis').value.trim();
  if ($('meta-replacements')) state.metadata.textReplacements = $('meta-replacements').value.trim();
}
