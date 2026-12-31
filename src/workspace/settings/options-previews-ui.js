/**
 * Settings and workspace UI previews (theme, typography, profile/mode summaries,
 * cover preview sanitization, AI provider field hints, and end-page live preview).
 */
import { getBookLocaleLabels } from '../../core/packaging/epub-templates.js';
import { AI_PROVIDERS } from '../../core/parser-engine.js';
import { exporterRegistry } from '../../exporters/index.js';
import { parserRegistry } from '../../parsers/index.js';
import { setButtonLabel } from '../icons.js';
import { $, state, t } from '../state.js';

const VALID_THEMES = new Set(['light', 'dark', 'sepia', 'midnight']);

const AI_PROVIDER_HELP_KEYS = {
  gemini: 'aiProviderHelpGemini',
  openai: 'aiProviderHelpOpenAi',
  ollama: 'aiProviderHelpOllama',
  'local-openai': 'aiProviderHelpLocalOpenAi'
};

const FORMAT_I18N_KEYS = {
  epub: 'formatEpub',
  cbz: 'formatCbz',
  pdf: 'formatPdf',
  html: 'formatHtml',
  md: 'formatMd',
  txt: 'formatTxt'
};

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
  const fmtGroup = fmt === 'epub' ? 'Epub' : fmt === 'cbz' || fmt === 'pdf' || fmt === 'html' ? 'Visual' : 'Text';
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
  const saveKeyBtn = $('btn-save-ai-key');
  const clearKeyBtn = $('btn-clear-ai-key');
  const keyStatusEl = $('ai-key-status');
  const helpEl = $('ai-provider-help');
  if (!provEl) return;
  const cfg = AI_PROVIDERS[provEl.value] || AI_PROVIDERS.gemini;
  const keyDisabled = cfg.id === 'ollama';
  const hasSavedKey = Boolean(String(state.options.aiApiKey || '').trim());
  if (modelEl) {
    modelEl.placeholder = cfg.defaultModel;
  }
  if (baseEl) {
    baseEl.placeholder = cfg.defaultBaseUrl;
    const baseWrap = baseEl.closest('.field');
    if (baseWrap) {
      const isLocal = cfg.id === 'ollama' || cfg.id === 'local-openai';
      if (isLocal) {
        baseWrap.removeAttribute('data-advanced');
      } else {
        baseWrap.setAttribute('data-advanced', 'true');
      }
    }
  }
  if (keyEl) {
    keyEl.disabled = keyDisabled;
    keyEl.placeholder = keyDisabled
      ? t('placeholderAiKeyNotUsed')
      : hasSavedKey
        ? t('placeholderAiKeySaved')
        : cfg.isLocal
          ? t('placeholderAiKeyOptional')
          : cfg.id === 'gemini'
            ? 'AIza...'
            : 'sk-...';
  }
  if (saveKeyBtn) {
    saveKeyBtn.disabled = keyDisabled;
  }
  if (clearKeyBtn) {
    clearKeyBtn.disabled = keyDisabled;
    clearKeyBtn.classList.toggle('hidden', keyDisabled || !hasSavedKey);
  }
  if (keyStatusEl) {
    keyStatusEl.textContent = !keyDisabled && hasSavedKey ? t('aiKeySavedStatus') : '';
    keyStatusEl.classList.toggle('hidden', keyDisabled || !hasSavedKey);
  }
  if (keyWrap) {
    keyWrap.classList.toggle('muted-field', cfg.isLocal);
  }
  if (helpEl) {
    const helpKey = AI_PROVIDER_HELP_KEYS[cfg.id] || 'aiProviderHelpGemini';
    helpEl.textContent = t(helpKey);
  }
}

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
