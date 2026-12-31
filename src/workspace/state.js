import { DEFAULT_EPUB_CSS, PageDomCache, normalizeUrl, sanitizeFilename } from '../core/parser-engine.js';
import { DEFAULT_CACHE_TTL_DAYS } from '../core/cache-store.js';
import { genericHtmlParser } from '../parsers/generic-html.js';
import { translate } from './i18n.js';

export const DEFAULT_OPTIONS = {
  uiLang: 'pt',
  theme: 'system',
  readerPreset: 'standard',
  libraryViewMode: 'unified',
  outputFormat: 'epub',
  defaultPackMode: 'auto',
  rememberLastPackMode: true,
  lastPackMode: '',
  saveTargetMode: 'downloads',
  customDirName: '',
  rootFolderName: 'WebPullBook',
  folderLayout: 'root-title',
  customFolderTemplate: '%Root%/%Author%/%Title%',
  customFilename: '%Filename%',
  noSaveAs: true,
  removeIllegal: true,
  createEpub3: true,
  popupFootnotes: true,
  addInfoPage: true,
  infoPageMode: 'always',
  infoPageTitle: '',
  infoShowTitle: true,
  infoShowAuthor: true,
  infoShowGenres: true,
  infoShowSource: true,
  infoShowSynopsis: true,
  includeTocPage: true,
  tocPageMode: 'always',
  tocTitle: '',
  bookStartPage: 'chapter',
  addEndPage: true,
  endPageTitle: '',
  endPageMessage: '',
  endShowSummary: true,
  endShowSource: true,
  endShowGenerator: true,
  removeNavLinks: true,
  pdfPageSize: 'auto',
  pdfMargins: 'standard',
  pdfChapterBreak: true,
  mdYamlFrontmatter: false,
  comicLayoutMode: 'auto',
  filterSmallComicImages: true,
  cbzIncludeComicInfo: true,
  scrollLazyImages: false,
  parserId: 'auto',
  extractionMode: 'auto',
  smartAskAmbiguous: true,
  smartConfirmNext: true,
  smartIncludeSidebar: true,
  smartAutoFillSelectors: true,
  smartFirstChapterUrl: '',
  smartSecondChapterUrl: '',
  customNextSelector: '',
  aiEnabled: false,
  aiConsentAccepted: false,
  aiProvider: 'gemini',
  aiApiKey: '',
  aiBaseUrl: '',
  aiModel: 'gemini-2.5-flash',
  aiDepthMode: 'eco',
  customListSelector: '',
  customContentSelector: '',
  customExcludeSelector: '',
  customStripPatterns: '',
  customUrlIncludeRegex: '',
  customUrlExcludeRegex: '',
  customTitleSelector: '',
  customTitleExcludeSelector: '',
  customTitleStripRegex: '',
  customDomSteps: null,
  customSameOriginApi: null,
  customChapterOrder: 'auto',
  customBookTitleSelector: '',
  customAuthorSelector: '',
  customCoverSelector: '',
  customSynopsisSelector: '',
  customChapterTitleSelector: '',
  crawlNextLinks: true,
  delayMs: 350,
  concurrency: 1,
  maxRetries: 2,
  safeMode: false,
  safeRpm: 22,
  safeBatchSize: 25,
  autoPauseOnRateLimit: true,
  cacheTtlDays: DEFAULT_CACHE_TTL_DAYS,
  maxChaptersPerEpub: 10000,
  compressedResolution: 1080,
  compressedFormat: 'jpg',
  imageQuality: 85,
  restrictCoverJpeg: true,
  compressImages: false,
  grayscaleImages: false,
  skipImages: false,
  useSvgForImages: false,
  continueOnError: true,
  renderWithTab: false,
  renderWaitMs: 950,
  requestTimeoutSec: 30,
  spaTimeoutSec: 12,
  autoFallbackTab: true,
  preferOpenTabDom: true,
  skip404: false,
  skipShortChapters: false,
  minChapterWords: 50,
  fontFamily: 'reader-default',
  textAlign: 'justify',
  lineHeight: 1.55,
  paragraphIndent: false,
  stylesheet: DEFAULT_EPUB_CSS
};

// Every preset sets the same group of options (EPUB standard, images, typography) without overriding
// outputFormat so picking a profile works consistently across EPUB, PDF, HTML, Markdown, and TXT.
const PRESET_BASE = {
  restrictCoverJpeg: true,
  grayscaleImages: false,
  useSvgForImages: false,
  compressedFormat: 'jpg',
  imageQuality: 85,
  fontFamily: 'reader-default',
  textAlign: 'justify',
  lineHeight: 1.55,
  paragraphIndent: false
};

export const READER_PRESETS = {
  standard: {
    ...PRESET_BASE,
    createEpub3: true,
    popupFootnotes: true,
    compressImages: false,
    skipImages: false,
    compressedResolution: 1080
  },
  compact: {
    ...PRESET_BASE,
    createEpub3: true,
    popupFootnotes: true,
    compressImages: true,
    skipImages: false,
    compressedResolution: 1200
  },
  textonly: {
    ...PRESET_BASE,
    createEpub3: true,
    popupFootnotes: true,
    compressImages: false,
    skipImages: true,
    compressedResolution: 1080
  },
  compat: {
    ...PRESET_BASE,
    createEpub3: false,
    popupFootnotes: false,
    compressImages: true,
    skipImages: false,
    compressedResolution: 1200
  }
};

const LEGACY_PRESET_MAP = {
  modern: 'standard',
  kobo: 'compact',
  'kindle-modern': 'compact',
  kindle: 'compat',
  legacy: 'compat'
};

export const EXTRACTION_MODES = {
  auto: {
    smartAskAmbiguous: true,
    smartConfirmNext: true,
    smartIncludeSidebar: true,
    smartAutoFillSelectors: true,
    crawlNextLinks: true
  },
  assisted: {
    smartAskAmbiguous: true,
    smartConfirmNext: true,
    smartIncludeSidebar: true,
    smartAutoFillSelectors: true,
    crawlNextLinks: true
  },
  manual: {
    smartAskAmbiguous: false,
    smartConfirmNext: true,
    smartIncludeSidebar: false,
    smartAutoFillSelectors: false,
    crawlNextLinks: false
  }
};

export function resolveExtractionMode(opts = {}) {
  const mode = String(opts.extractionMode || 'auto').trim();
  if (mode === 'custom') return 'custom';
  if (mode === 'assisted' && Object.entries(EXTRACTION_MODES.assisted).every(([k, v]) => Boolean(opts[k]) === v)) {
    return 'assisted';
  }
  if (mode === 'manual' && Object.entries(EXTRACTION_MODES.manual).every(([k, v]) => Boolean(opts[k]) === v)) {
    return 'manual';
  }
  if (Object.entries(EXTRACTION_MODES.auto).every(([k, v]) => Boolean(opts[k]) === v)) {
    return mode === 'assisted' ? 'assisted' : 'auto';
  }
  return 'custom';
}

export function normalizeReaderPresetId(raw) {
  const key = String(raw || '').trim();
  if (key === 'custom' || Object.hasOwn(READER_PRESETS, key)) return key;
  if (Object.hasOwn(LEGACY_PRESET_MAP, key)) return LEGACY_PRESET_MAP[key];
  return null;
}

export const state = {
  metadata: {
    startingUrl: '',
    title: '',
    author: '',
    language: 'pt',
    filename: '',
    coverUrl: '',
    coverThumbUrl: '',
    genres: [],
    synopsis: '',
    status: ''
  },
  activeParser: genericHtmlParser,
  seriesRequiresTab: false,
  chapters: [],
  chapterCache: new Map(),
  cachedChapterKeys: new Set(),
  pageDomCache: new PageDomCache(),
  library: [],
  domainRules: {},
  appliedRuleDomain: '',
  lastLoadedDomain: '',
  autoFilledSelectors: null,
  customDirHandle: null,
  customDirPermission: 'none',
  options: { ...DEFAULT_OPTIONS },
  librarySiteFilter: 'all',
  volumeFilter: null,
  showUrls: false,
  lastClickedIdx: -1,
  lastClickedChapState: null,
  lastClickedVolIdx: -1,
  lastClickedVolState: null,
  activePreviewChapter: null,
  activePreviewEditable: false,
  coverViewMode: 'cover',
  illustrations: [],
  activeIllustrationIndex: 0,
  pickerRequest: null,
  running: false,
  batchRunning: false,
  batchQueue: [],
  activeBatchQueueIndex: -1,
  paused: false,
  abortController: null,
  logs: [],
  logSeq: 0,
  logFilter: 'all',
  lastReport: null,
  lastDownloadBrowserPrompted: false,
  firefoxPermMissing: false,
  onCacheChanged: null,
  onLibraryUpdateAfterExport: null,
  onOpenChapterPreview: null,
  smartDiagnostics: null,
  smartAssistantOpen: false,
  aiAssistantOpen: false,
  smartCrawlAbort: null,
  aiAbortController: null,
  aiResult: null,
  aiChatHistory: [],
  aiRunning: false,
  lastRemovedChaptersSnapshot: null,
  onSmartReloadRequested: null,
  onSmartNextPicked: null,
  onSmartPreviewPickUpdated: null
};

export const $ = (id) => document.getElementById(id);

export function t(key, vars = {}) {
  return translate(state.options.uiLang || 'pt', key, vars);
}

export function detectMatchingReaderPreset(opts) {
  for (const key of Object.keys(READER_PRESETS)) {
    if (presetMatches(key, opts)) return key;
  }
  return 'custom';
}

function presetMatches(key, opts) {
  const cfg = READER_PRESETS[key];
  return Boolean(cfg) && Object.entries(cfg).every(([field, expected]) => opts[field] === expected);
}

/**
 * Presets are fixed. A preset stays selected only while every one of its fields still matches;
 * 'custom' is sticky until the user explicitly picks a preset again.
 */
export function resolveReaderPreset(opts) {
  const normalized = normalizeReaderPresetId(opts.readerPreset);
  const key = normalized || opts.readerPreset;
  if (key === 'custom') return 'custom';
  if (presetMatches(key, opts)) return key;
  return detectMatchingReaderPreset(opts);
}

export function normalizeRuleDomain(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    return u.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function getOriginDomain(rawUrl) {
  const host = normalizeRuleDomain(rawUrl);
  return host || 'local';
}

export function getCacheKey(
  chapterUrl,
  parserId = state.activeParser?.id || 'auto',
  { forceIncludeImages = false } = {}
) {
  const effectiveSkipImages = forceIncludeImages ? false : Boolean(state.options.skipImages);
  const stripPatterns = String(state.options.customStripPatterns || '').trim();
  const replacements = String(state.metadata?.textReplacements || '').trim();
  const baseKey = `${normalizeUrl(chapterUrl)}|${parserId || 'auto'}|${effectiveSkipImages}|${Boolean(state.options.removeNavLinks)}|${state.options.customContentSelector || ''}|${state.options.customExcludeSelector || ''}`;
  let outKey = stripPatterns ? `${baseKey}|${stripPatterns}` : baseKey;
  if (replacements) outKey = `${outKey}|rep:${replacements}`;
  return outKey;
}

export function isChapterCached(ch, parserId = state.activeParser?.id || 'auto') {
  if (!ch?.url) return false;
  const key = ch.pinnedCacheKey || getCacheKey(ch.url, parserId);
  return state.chapterCache.has(key) || state.cachedChapterKeys.has(key);
}

export function resolvePackMode(volumeCount = 1, { sessionPackMode = '' } = {}) {
  const isValid = (v) => v === 'by-volume' || v === 'single';
  const autoMode = volumeCount > 1 ? 'by-volume' : 'single';
  if (state.options.rememberLastPackMode !== false) {
    if (isValid(sessionPackMode)) return sessionPackMode;
    if (isValid(state.options.lastPackMode)) return state.options.lastPackMode;
  }
  const pref = state.options.defaultPackMode || 'auto';
  return isValid(pref) ? pref : autoMode;
}

export function applyResolvedPackMode(volumeCount = 1, opts = {}) {
  const mode = resolvePackMode(volumeCount, opts);
  if (typeof document !== 'undefined') {
    const modeRadio = document.querySelector(`input[name="pack-mode"][value="${mode}"]`);
    if (modeRadio) modeRadio.checked = true;
  }
  return mode;
}

export function getCurrentSeriesKey() {
  const raw = state.metadata.startingUrl || $('starting-url').value.trim();
  const norm = raw ? normalizeUrl(raw) : '';
  return norm || `local:${sanitizeFilename(state.metadata.title || 'webpullbook', true)}`;
}

export function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimeRemaining(expiresAt) {
  const diff = Math.max(0, (expiresAt || 0) - Date.now());
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);
  if (days >= 1) return `${days}d ${hours % 24}h`;
  return `${Math.max(1, hours)}h`;
}

export function switchTab(targetTab) {
  for (const b of document.querySelectorAll('.tab-btn')) {
    const isSelected = b.dataset.tab === targetTab;
    b.classList.toggle('active', isSelected);
    b.setAttribute('aria-selected', String(isSelected));
    b.tabIndex = isSelected ? 0 : -1;
    if (isSelected) {
      b.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    const isVisible = panel.id === `tab-${targetTab}`;
    panel.classList.toggle('hidden', !isVisible);
    panel.hidden = !isVisible;
  }
}
