import { AI_PROVIDERS, sanitizeFilename } from '../core/parser-engine.js';
import { DEFAULT_CACHE_TTL_DAYS } from '../core/cache-store.js';
import { getBookLocaleLabels } from '../core/epub-templates.js';
import { getParserById, parserRegistry } from '../parsers/index.js';
import { exporterRegistry } from '../exporters/index.js';
import { setButtonLabel } from './icons.js';
import {
  $,
  DEFAULT_OPTIONS,
  EXTRACTION_MODES,
  READER_PRESETS,
  normalizeReaderPresetId,
  resolveExtractionMode,
  resolveReaderPreset,
  state,
  t
} from './state.js';
import {
  checkCustomDirStatus,
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  persistDirectoryHandle,
  updatePathPreview,
  updateSaveLocationUi
} from './directory-handle.js';

export {
  checkCustomDirStatus,
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  persistDirectoryHandle,
  updatePathPreview,
  updateSaveLocationUi
};

const VALID_THEMES = new Set(['light', 'dark', 'sepia', 'midnight']);

export const SITE_SCOPED_OPTION_KEYS = [
  'customListSelector',
  'customContentSelector',
  'customExcludeSelector',
  'customStripPatterns',
  'smartFirstChapterUrl',
  'smartSecondChapterUrl',
  'customNextSelector'
];

export const SENSITIVE_OPTION_KEYS = ['aiApiKey'];

export function stripSiteScopedOptions(opts) {
  const clean = { ...(opts || {}) };
  for (const key of SITE_SCOPED_OPTION_KEYS) {
    clean[key] = '';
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
    outputFormat: new Set(['epub', 'pdf', 'html', 'md', 'txt']),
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
    aiProvider: new Set(['gemini', 'openai', 'ollama', 'local-openai'])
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

export function applyThemeChoice(theme) {
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (VALID_THEMES.has(theme)) {
    root.dataset.theme = theme;
    if (meta) {
      meta.content = theme === 'dark' || theme === 'midnight' ? 'dark' : 'light';
    }
    try {
      localStorage.setItem('wpb-color-scheme', theme);
    } catch {
      // ignore
    }
  } else {
    delete root.dataset.theme;
    if (meta) meta.content = 'light dark';
    try {
      localStorage.removeItem('wpb-color-scheme');
    } catch {
      // ignore
    }
  }
  const themeEl = $('opt-theme');
  if (themeEl) {
    themeEl.value = VALID_THEMES.has(theme) ? theme : 'system';
  }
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

export function updateTypographyPreview() {
  const el = $('typo-live-preview');
  if (!el) return;
  const font = $('opt-font-family').value || 'reader-default';
  const align = $('opt-text-align').value || 'justify';
  const lineH = Math.min(2.4, Math.max(1.1, parseFloat($('opt-line-height').value) || 1.55));
  const indent = $('opt-paragraph-indent').checked;

  el.style.fontFamily =
    font === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : font === 'sans'
        ? 'system-ui, -apple-system, "Segoe UI", sans-serif'
        : 'inherit';
  el.style.textAlign = align;
  el.style.lineHeight = String(lineH);
  el.classList.toggle('indent', indent);
}

export function updateReaderPresetSummary() {
  const preset = $('reader-preset')?.value || state.options.readerPreset || 'standard';
  const fmt = $('output-format')?.value || state.options.outputFormat || 'epub';
  const fmtGroup = fmt === 'epub' ? 'Epub' : fmt === 'pdf' || fmt === 'html' ? 'Visual' : 'Text';
  const presetCap =
    preset === 'standard'
      ? 'Standard'
      : preset === 'compact'
        ? 'Compact'
        : preset === 'textonly'
          ? 'TextOnly'
          : preset === 'compat'
            ? 'Compat'
            : 'Custom';
  const key =
    presetCap === 'TextOnly' || presetCap === 'Custom'
      ? `presetSummary${presetCap}`
      : `presetSummary${presetCap}${fmtGroup}`;
  const text = t(key);
  for (const sumId of ['reader-preset-summary', 'adv-reader-preset-summary']) {
    const el = $(sumId);
    if (el) el.textContent = text;
  }
}

export function updateReaderPresetWarning() {
  const preset = $('reader-preset')?.value || state.options.readerPreset;
  const fmt = $('output-format')?.value || state.options.outputFormat || 'epub';
  const isCompat = preset === 'compat';
  const warnText = fmt === 'epub' ? t('presetLegacyWarning') : t('presetCompatNonEpubNote');
  for (const warnId of ['legacy-preset-warning', 'adv-legacy-preset-warning']) {
    const warnEl = $(warnId);
    if (warnEl) {
      warnEl.textContent = warnText;
      warnEl.classList.toggle('hidden', !isCompat);
    }
  }
  updateReaderPresetSummary();
}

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

export function updateExtractionModeSummary() {
  const mode = state.options.extractionMode || 'auto';
  const keyMap = {
    auto: 'extractionSummaryAuto',
    assisted: 'extractionSummaryAssisted',
    manual: 'extractionSummaryManual',
    custom: 'extractionSummaryCustom'
  };
  const summaryEl = $('adv-extraction-mode-summary');
  if (summaryEl) {
    summaryEl.textContent = t(keyMap[mode] || 'extractionSummaryAuto');
  }
  const parserId = $('opt-parser')?.value || state.options.parserId || 'auto';
  const isManual = mode === 'manual';
  for (const toggleId of [
    'opt-smart-ask-ambiguous',
    'opt-smart-confirm-next',
    'opt-smart-include-sidebar',
    'opt-smart-autofill-selectors',
    'opt-crawl-next'
  ]) {
    const el = $(toggleId);
    if (el) el.disabled = isManual;
  }
  const noteEl = $('smart-extractor-parser-note');
  if (noteEl) {
    const usingSmart = parserId === 'auto' || parserId === 'generic-html';
    noteEl.classList.toggle('hidden', usingSmart);
  }
}

const AI_PROVIDER_HELP_KEYS = {
  gemini: 'aiProviderHelpGemini',
  openai: 'aiProviderHelpOpenAi',
  ollama: 'aiProviderHelpOllama',
  'local-openai': 'aiProviderHelpLocalOpenAi'
};

export function populateAiModelSuggestions(models = []) {
  const datalist = $('opt-ai-model-list');
  if (!datalist) return;
  const unique = Array.from(new Set((Array.isArray(models) ? models : []).map((m) => String(m || '').trim()).filter(Boolean)));
  const opts = unique.map((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    return opt;
  });
  datalist.replaceChildren(...opts);
}

export function updateAiProviderFieldsUi() {
  const provEl = $('opt-ai-provider');
  const modelEl = $('opt-ai-model');
  const baseEl = $('opt-ai-base-url');
  const keyEl = $('opt-ai-api-key');
  const keyWrap = $('ai-key-field-wrap');
  const toggleBtn = $('btn-toggle-ai-key-visibility');
  const helpEl = $('ai-provider-help');
  if (!provEl) return;
  const cfg = AI_PROVIDERS[provEl.value] || AI_PROVIDERS.gemini;
  const keyDisabled = cfg.id === 'ollama';
  if (modelEl) {
    modelEl.placeholder = cfg.defaultModel;
  }
  if (baseEl) {
    baseEl.placeholder = cfg.defaultBaseUrl;
  }
  if (keyEl) {
    keyEl.disabled = keyDisabled;
    keyEl.placeholder = keyDisabled
      ? t('placeholderAiKeyNotUsed')
      : cfg.isLocal
        ? t('placeholderAiKeyOptional')
        : cfg.id === 'gemini'
          ? 'AIza...'
          : 'sk-...';
  }
  if (toggleBtn) {
    toggleBtn.disabled = keyDisabled;
  }
  if (keyWrap) {
    keyWrap.classList.toggle('muted-field', cfg.isLocal);
  }
  if (helpEl) {
    const helpKey = AI_PROVIDER_HELP_KEYS[cfg.id] || 'aiProviderHelpGemini';
    helpEl.textContent = t(helpKey);
  }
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

const FORMAT_I18N_KEYS = {
  epub: 'formatEpub',
  pdf: 'formatPdf',
  html: 'formatHtml',
  md: 'formatMd',
  txt: 'formatTxt'
};

export function populateRegistries() {
  const parserSel = $('opt-parser');
  const currentVal = parserSel.value || state.options.parserId || 'auto';
  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.setAttribute('data-i18n', 'parserAutoOption');
  autoOpt.textContent = t('parserAutoOption');
  const parserOpts = [autoOpt];
  for (const p of parserRegistry.list()) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    parserOpts.push(opt);
  }
  parserSel.replaceChildren(...parserOpts);
  parserSel.value = currentVal;

  const fmtSel = $('output-format');
  const currentFmt = fmtSel.value || state.options.outputFormat || 'epub';
  const fmtOpts = exporterRegistry.list().map((exp) => {
    const opt = document.createElement('option');
    opt.value = exp.id;
    const i18nKey = FORMAT_I18N_KEYS[exp.id];
    if (i18nKey) {
      opt.setAttribute('data-i18n', i18nKey);
      opt.textContent = t(i18nKey);
    } else {
      opt.textContent = exp.name;
    }
    return opt;
  });
  fmtSel.replaceChildren(...fmtOpts);
  fmtSel.value = currentFmt;
}

export function updatePackButtonLabel() {
  const exporter = exporterRegistry.get($('output-format').value || 'epub');
  setButtonLabel(
    $('btn-pack-epub'),
    exporter.id === 'epub'
      ? t('btnPackEpub')
      : t('btnExportFmt', { ext: exporter.extension.toUpperCase() })
  );
}

export function sanitizeCoverPreviewUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function updateCoverPreview() {
  const safeUrl = sanitizeCoverPreviewUrl($('meta-cover-url').value);
  const img = $('cover-preview');
  const placeholder = $('cover-placeholder');
  const formatNote = $('cover-format-note');
  const editBtn = $('btn-edit-cover');
  const restrictJpeg = Boolean($('opt-cover-jpeg')?.checked ?? state.options.restrictCoverJpeg);

  if (safeUrl) {
    img.src = safeUrl;
    img.hidden = false;
    placeholder.classList.add('hidden');
    if (editBtn) editBtn.classList.remove('hidden');
    const isWebpOrAvif =
      /\.(?:webp|avif)(?:$|\?)/i.test(safeUrl) || /^data:image\/(?:webp|avif);/i.test(safeUrl);
    if (formatNote) formatNote.classList.toggle('hidden', !(isWebpOrAvif && !restrictJpeg));
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    placeholder.classList.remove('hidden');
    if (editBtn) editBtn.classList.add('hidden');
    if (formatNote) formatNote.classList.add('hidden');
  }
}

export function getDefaultEndPageTitle() {
  return t('defaultEndPageTitle');
}

export function getDefaultEndPageMessage() {
  return t('defaultEndPageMessage');
}

export function updateEndPagePreview() {
  const box = $('end-page-preview');
  if (!box) return;

  const enabled = $('opt-add-end-page') ? $('opt-add-end-page').checked : state.options.addEndPage !== false;
  if (!enabled) {
    const disabledP = document.createElement('p');
    disabledP.className = 'muted sm';
    disabledP.textContent = t('endPageDisabledPreview');
    box.replaceChildren(disabledP);
    return;
  }

  const uiLang = state.options.uiLang || 'pt';
  const bookLang = ($('meta-language')?.value || state.metadata.language || uiLang).trim();
  const labels = getBookLocaleLabels(bookLang, uiLang);

  const rawTitle = ($('opt-end-title')?.value ?? state.options.endPageTitle ?? '').trim();
  const headingText = rawTitle || getDefaultEndPageTitle();

  const rawMessage = ($('opt-end-message')?.value ?? state.options.endPageMessage ?? '').trim();
  const msgLines = (rawMessage || getDefaultEndPageMessage())
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const showSummary = $('opt-end-show-summary')
    ? $('opt-end-show-summary').checked
    : state.options.endShowSummary !== false;
  const showSource = $('opt-end-show-source')
    ? $('opt-end-show-source').checked
    : state.options.endShowSource !== false;
  const showGenerator = $('opt-end-show-generator')
    ? $('opt-end-show-generator').checked
    : state.options.endShowGenerator !== false;

  const nodes = [];
  const hr = document.createElement('hr');
  hr.className = 'end-page-preview-divider';
  nodes.push(hr);

  const headingEl = document.createElement('p');
  headingEl.className = 'end-page-preview-heading';
  headingEl.textContent = headingText;
  nodes.push(headingEl);

  const msgWrap = document.createElement('div');
  msgWrap.className = 'end-page-preview-msg';
  for (const line of msgLines) {
    const p = document.createElement('p');
    p.textContent = line;
    msgWrap.appendChild(p);
  }
  nodes.push(msgWrap);

  const metaParts = [];
  if (showSummary) {
    const titleText = ($('meta-title')?.value || state.metadata.title || '').trim() || t('endPreviewSampleTitle');
    const authorText = ($('meta-author')?.value || state.metadata.author || '').trim() || t('endPreviewSampleAuthor');
    const chapterCount = state.chapters?.filter((c) => c.included !== false).length || state.chapters?.length || 12;
    const summaryTitle = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = titleText;
    summaryTitle.appendChild(strong);
    metaParts.push(summaryTitle);

    const summaryAuthor = document.createElement('p');
    summaryAuthor.textContent = `${labels.author}: ${authorText} • ${chapterCount} ${labels.chapterWord(chapterCount)}`;
    metaParts.push(summaryAuthor);
  }

  if (showSource) {
    const sourceUrl = ($('starting-url')?.value || state.metadata.startingUrl || '').trim();
    const displayUrl = /^https?:\/\//i.test(sourceUrl) ? sourceUrl : t('endPreviewSampleSource');
    const sourceP = document.createElement('p');
    sourceP.textContent = `${labels.source}: ${displayUrl}`;
    metaParts.push(sourceP);
  }

  if (metaParts.length > 0) {
    const metaBox = document.createElement('div');
    metaBox.className = 'end-page-preview-meta';
    metaBox.append(...metaParts);
    nodes.push(metaBox);
  }

  if (showGenerator) {
    const dateStr = new Date().toISOString().slice(0, 10);
    const colophon = document.createElement('p');
    colophon.className = 'end-page-preview-colophon';
    colophon.textContent = `${labels.generatedWith} • ${dateStr}`;
    nodes.push(colophon);
  }

  box.replaceChildren(...nodes);
}

export function syncOptionsToUi() {
  const o = state.options;
  $('opt-ui-lang').value = o.uiLang || 'pt';
  $('output-format').value = o.outputFormat || 'epub';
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
  if ($('opt-ai-provider')) $('opt-ai-provider').value = AI_PROVIDERS[o.aiProvider] ? o.aiProvider : 'gemini';
  if ($('opt-ai-model')) $('opt-ai-model').value = o.aiModel ?? '';
  if ($('opt-ai-base-url')) $('opt-ai-base-url').value = o.aiBaseUrl || '';
  if ($('opt-ai-api-key')) $('opt-ai-api-key').value = o.aiApiKey || '';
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
    aiApiKey: ($('opt-ai-api-key')?.value ?? state.options.aiApiKey ?? '').trim(),
    aiBaseUrl: ($('opt-ai-base-url')?.value ?? state.options.aiBaseUrl ?? '').trim(),
    aiModel: ($('opt-ai-model')?.value ?? state.options.aiModel ?? '').trim(),
    customListSelector: $('opt-list-selector').value.trim(),
    customContentSelector: $('opt-content-selector').value.trim(),
    customExcludeSelector: $('opt-exclude-selector').value.trim(),
    customStripPatterns: $('opt-strip-regex').value,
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
}
