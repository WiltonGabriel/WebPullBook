/**
 * Workspace options sanitization and persistence in extension local storage,
 * plus backwards-compatible re-exports of directory handle and options UI helpers.
 */
import { getParserById } from '../../parsers/index.js';
import {
  checkCustomDirStatus,
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  persistDirectoryHandle,
  updatePathPreview,
  updateSaveLocationUi
} from '../export/directory-handle.js';
import {
  applyExtractionMode,
  applyReaderPreset,
  applyThemeChoice,
  getDefaultEndPageMessage,
  getDefaultEndPageTitle,
  populateAiModelSuggestions,
  populateRegistries,
  readMetadataFromUi,
  readOptionsFromUi,
  sanitizeCoverPreviewUrl,
  syncMetadataToUi,
  syncOptionsToUi,
  updateAiProviderFieldsUi,
  updateCoverPreview,
  updateEndPagePreview,
  updateExtractionModeSummary,
  updatePackButtonLabel,
  updateReaderPresetSummary,
  updateReaderPresetWarning,
  updateResetSeriesButtonState,
  updateTypographyPreview
} from './options-ui.js';
import { DEFAULT_OPTIONS, normalizeReaderPresetId, state } from '../state.js';

export {
  checkCustomDirStatus,
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  persistDirectoryHandle,
  updatePathPreview,
  updateSaveLocationUi,
  applyExtractionMode,
  applyReaderPreset,
  applyThemeChoice,
  getDefaultEndPageMessage,
  getDefaultEndPageTitle,
  populateAiModelSuggestions,
  populateRegistries,
  readMetadataFromUi,
  readOptionsFromUi,
  sanitizeCoverPreviewUrl,
  syncMetadataToUi,
  syncOptionsToUi,
  updateAiProviderFieldsUi,
  updateCoverPreview,
  updateEndPagePreview,
  updateExtractionModeSummary,
  updatePackButtonLabel,
  updateReaderPresetSummary,
  updateReaderPresetWarning,
  updateResetSeriesButtonState,
  updateTypographyPreview
};

export const SITE_SCOPED_OPTION_KEYS = [
  'customListSelector',
  'customContentSelector',
  'customExcludeSelector',
  'customStripPatterns',
  'smartFirstChapterUrl',
  'smartSecondChapterUrl',
  'customNextSelector',
  'customUrlIncludeRegex',
  'customUrlExcludeRegex',
  'customTitleSelector',
  'customTitleExcludeSelector',
  'customTitleStripRegex',
  'customDomSteps',
  'customSameOriginApi',
  'customChapterOrder',
  'customBookTitleSelector',
  'customAuthorSelector',
  'customCoverSelector',
  'customSynopsisSelector',
  'customChapterTitleSelector'
];

export const SENSITIVE_OPTION_KEYS = ['aiApiKey'];

export function stripSiteScopedOptions(opts) {
  const clean = { ...(opts || {}) };
  for (const key of SITE_SCOPED_OPTION_KEYS) {
    if (key === 'customChapterOrder') clean[key] = 'auto';
    else if (key === 'customDomSteps' || key === 'customSameOriginApi') clean[key] = null;
    else clean[key] = '';
  }
  return clean;
}

export function stripSensitiveOptions(opts) {
  const clean = { ...(opts || {}) };
  for (const key of SENSITIVE_OPTION_KEYS) {
    clean[key] = '';
  }
  return clean;
}

export function sanitizeImportedOptions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid options payload');
  }
  const clean = { ...DEFAULT_OPTIONS };
  const numberBounds = {
    delayMs: [0, 30000],
    concurrency: [1, 6],
    maxRetries: [0, 5],
    safeRpm: [5, 120],
    safeBatchSize: [0, 500],
    cacheTtlDays: [0, 3650],
    maxChaptersPerEpub: [1, 100000],
    compressedResolution: [200, 8192],
    imageQuality: [40, 98],
    renderWaitMs: [0, 5000],
    requestTimeoutSec: [5, 120],
    spaTimeoutSec: [5, 60],
    minChapterWords: [0, 5000],
    lineHeight: [1.1, 2.4]
  };
  const allowedEnums = {
    uiLang: new Set(['pt', 'en']),
    theme: new Set(['system', 'light', 'dark', 'sepia', 'midnight']),
    libraryViewMode: new Set(['unified', 'by-site']),
    outputFormat: new Set(['epub', 'cbz', 'pdf', 'html', 'md', 'txt']),
    defaultPackMode: new Set(['auto', 'by-volume', 'single']),
    lastPackMode: new Set(['', 'by-volume', 'single']),
    comicLayoutMode: new Set(['auto', 'reflowable', 'manga-rtl', 'comic-ltr', 'webtoon']),
    saveTargetMode: new Set(['downloads', 'custom-dir']),
    folderLayout: new Set([
      'root-title',
      'root-author-title',
      'root-format-title',
      'root-only',
      'title-only',
      'author-title',
      'flat',
      'custom'
    ]),
    compressedFormat: new Set(['jpg', 'png', 'webp']),
    fontFamily: new Set(['reader-default', 'serif', 'sans', 'monospace']),
    textAlign: new Set(['justify', 'left', 'start']),
    pdfPageSize: new Set(['auto', 'a4', 'letter', 'a5']),
    pdfMargins: new Set(['standard', 'compact', 'wide']),
    infoPageMode: new Set(['always', 'auto', 'none']),
    tocPageMode: new Set(['always', 'auto', 'none']),
    bookStartPage: new Set(['chapter', 'cover', 'info', 'toc']),
    extractionMode: new Set(['auto', 'assisted', 'manual', 'custom']),
    aiProvider: new Set(['gemini', 'openai', 'ollama', 'local-openai']),
    aiDepthMode: new Set(['eco', 'deep']),
    customChapterOrder: new Set(['auto', 'asc', 'desc'])
  };

  for (const key of Object.keys(DEFAULT_OPTIONS)) {
    if (!Object.hasOwn(raw, key)) continue;
    const val = raw[key];
    const expectedType = typeof DEFAULT_OPTIONS[key];
    if (expectedType === 'boolean') {
      if (typeof val === 'boolean') clean[key] = val;
    } else if (expectedType === 'number') {
      const n = Number(val);
      if (Number.isFinite(n)) {
        const bounds = numberBounds[key];
        const clamped = bounds ? Math.max(bounds[0], Math.min(bounds[1], n)) : n;
        clean[key] = key === 'lineHeight' ? clamped : Math.trunc(clamped);
      }
    } else if (expectedType === 'string') {
      if (typeof val === 'string') {
        if (key === 'parserId') {
          if (val === 'auto' || getParserById(val)) clean[key] = val;
          continue;
        }
        if (key === 'readerPreset') {
          const normalized = normalizeReaderPresetId(val);
          if (normalized) clean[key] = normalized;
          continue;
        }
        const enumSet = allowedEnums[key];
        if (!enumSet || enumSet.has(val)) {
          clean[key] = val;
        }
      }
    }
  }
  if (!Object.hasOwn(raw, 'infoPageMode') && typeof raw.addInfoPage === 'boolean') {
    clean.infoPageMode = raw.addInfoPage ? 'always' : 'none';
  }
  clean.addInfoPage = clean.infoPageMode !== 'none';
  if (!Object.hasOwn(raw, 'tocPageMode') && typeof raw.includeTocPage === 'boolean') {
    clean.tocPageMode = raw.includeTocPage ? 'always' : 'none';
  }
  clean.includeTocPage = clean.tocPageMode !== 'none';
  clean.grayscaleImages = false;
  return stripSensitiveOptions(clean);
}

export async function saveOptions() {
  if (chrome?.storage?.local) {
    // Per-site CSS selectors/strip filters persist exclusively via wpbDomainRules so one site never poisons another
    await chrome.storage.local.set({ wpbOptions: stripSiteScopedOptions(state.options) });
  }
}

export async function loadOptions(onLoadedLanguage) {
  if (chrome?.storage?.local) {
    const res = await chrome.storage.local.get('wpbOptions');
    if (res?.wpbOptions) {
      const stored = stripSiteScopedOptions(res.wpbOptions);
      if (stored.folderLayout === undefined && stored.subfolder === false) {
        stored.folderLayout = 'flat';
      }
      delete stored.subfolder;
      if (stored.infoPageMode === undefined && typeof stored.addInfoPage === 'boolean') {
        stored.infoPageMode = stored.addInfoPage ? 'always' : 'none';
      }
      if (stored.tocPageMode === undefined && typeof stored.includeTocPage === 'boolean') {
        stored.tocPageMode = stored.includeTocPage ? 'always' : 'none';
      }
      // Preserve color on reader presets by never leaving grayscale forced
      stored.grayscaleImages = false;
      if (stored.readerPreset) {
        stored.readerPreset = normalizeReaderPresetId(stored.readerPreset) || DEFAULT_OPTIONS.readerPreset;
      }
      state.options = { ...DEFAULT_OPTIONS, ...stored };
    }
  }
  state.customDirHandle = await loadSavedDirectoryHandle();
  await checkCustomDirStatus();
  syncOptionsToUi();
  applyThemeChoice(state.options.theme);
  if (onLoadedLanguage) onLoadedLanguage(state.options.uiLang);
}

function mergeLibraryArrays(remoteList, localList) {
  const map = new Map();
  for (const item of remoteList || []) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of localList || []) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
  );
}

export async function loadLibrary(onRenderLibrary) {
  if (chrome?.storage?.local) {
    const res = await chrome.storage.local.get('wpbLibrary');
    if (Array.isArray(res?.wpbLibrary)) {
      state.library = res.wpbLibrary;
    }
  }
  if (onRenderLibrary) onRenderLibrary();
}

export async function saveLibrary({ removeId = null, upsertEntry = null } = {}, onRenderLibrary) {
  if (chrome?.storage?.local) {
    const res = await chrome.storage.local.get('wpbLibrary');
    let merged = Array.isArray(res?.wpbLibrary) ? [...res.wpbLibrary] : [...state.library];
    if (removeId) {
      merged = merged.filter((x) => x.id !== removeId);
    }
    if (upsertEntry) {
      merged = mergeLibraryArrays(merged, [upsertEntry]);
    }
    state.library = merged;
    await chrome.storage.local.set({ wpbLibrary: state.library });
  }
  if (onRenderLibrary) onRenderLibrary();
}
