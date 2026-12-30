/**
 * Read-only local DOM inspection and rule-dry-run tools invoked by the agentic AI loop.
 * Never executes arbitrary scripts or external fetches; operates only on parsed DOM trees.
 */
import { applyCustomTextStripPatterns } from '../parser/base-parser.js';
import {
  extractChapterWithDeclarativeRule,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  serializeSurgicalHtmlSnippet
} from '../parser/declarative-rule.js';
import { extractCommonMetadata } from '../parser/metadata-extractor.js';
import { HtmlSanitizer } from '../sanitizer/sanitizer.js';
import {
  extractSelectChapters,
  findSmartContentRoot,
  inferChaptersFromNonLinkRowsAndSeed,
  isTaxonomyUrl
} from '../smart/smart-extractor.js';
import { getSpacedTextContent } from '../smart/url-heuristics.js';
import {
  compileOptionalRegex,
  extractChaptersFromSameOriginApi
} from '../parser/declarative-rule.js';
import { buildReadableSelector } from '../parser/selector-utils.js';
import {
  cleanChapterDisplayTitle,
  extractVolumeLabel,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../text-utils.js';

export const DATE_IN_TITLE_RX =
  /(?:\b(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|january|february|march|april|may|june|july|august|september|october|november|december|jan|fev|feb|mar|abr|apr|mai|may|jun|jul|ago|aug|set|sep|sept|out|oct|nov|dez|dec)\.?\s+\d{1,2}(?:,?\s+\d{2,4})?\b|\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+\d{4}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b)/i;

export function detectSuspiciousChapterTitles(chapters = []) {
  const dateMatches = [];
  for (const ch of chapters) {
    const title = normalizeSpaces(ch?.displayTitle || '');
    if (!title) continue;
    if (DATE_IN_TITLE_RX.test(title)) {
      dateMatches.push(title.slice(0, 120));
    }
  }
  return {
    count: dateMatches.length,
    samples: dateMatches.slice(0, 4)
  };
}

function handleInspectHtml(args, { indexDoc, chapterDoc }) {
  const target = args?.target === 'chapter' ? 'chapter' : 'index';
  const targetDoc = target === 'chapter' ? chapterDoc : indexDoc;
  const selector = String(args?.selector || '').trim();
  if (!targetDoc) {
    return { ok: false, action: 'inspect_html', error: `No ${target} DOM is available to inspect.` };
  }
  if (!selector) {
    return { ok: false, action: 'inspect_html', error: 'inspect_html requires a non-empty CSS selector.' };
  }
  let matches = [];
  try {
    matches = Array.from(targetDoc.querySelectorAll(selector));
  } catch (err) {
    return { ok: false, action: 'inspect_html', error: `Invalid CSS selector "${selector}": ${err.message}` };
  }

  const limitRaw = Number(args?.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(4, Math.trunc(limitRaw))) : 2;
  const maxCharsRaw = Number(args?.maxChars);
  const maxChars = Number.isFinite(maxCharsRaw) ? Math.max(300, Math.min(2400, Math.trunc(maxCharsRaw))) : 1600;
  const perItemMaxChars = Math.max(300, Math.floor(maxChars / Math.min(limit, Math.max(1, matches.length))));

  const samples = matches.slice(0, limit).map((el) =>
    serializeSurgicalHtmlSnippet(el, {
      maxDepth: 5,
      maxChildren: 10,
      maxTextLen: 90,
      maxChars: perItemMaxChars
    })
  );

  return {
    ok: true,
    action: 'inspect_html',
    target,
    selector,
    matchCount: matches.length,
    samples
  };
}

/**
 * Measures sanitized text characters and image count for a candidate chapter content root.
 */
function summarizeSanitizedBlock(node) {
  if (!node) return '';
  const tag = String(node.tagName || (node.nodeType === 3 ? 'text' : '')).toLowerCase();
  const text = normalizeSpaces(node.textContent || '');
  if (!text) return '';
  const clipped = text.length > 120 ? `${text.slice(0, 117)}...` : text;
  return tag && tag !== 'text' ? `<${tag}>${clipped}</${tag}>` : clipped;
}

export function measureContentRootCoverage(
  root,
  { chapterUrl = '', excludeSelector = '', chapterTitle = '', stripPatterns = '' } = {}
) {
  if (!root) {
    return { chars: 0, images: 0, cleanText: '', stripPreview: null, firstBlocks: [], lastBlocks: [] };
  }
  let cleanText = normalizeSpaces(root.textContent || '');
  let images = root.tagName?.toUpperCase?.() === 'IMG' ? 1 : root.querySelectorAll?.('img')?.length || 0;
  let stripPreview = null;
  let firstBlocks = [];
  let lastBlocks = [];
  try {
    const sanitizer = new HtmlSanitizer({
      removeNavLinks: true,
      excludeSelector: String(excludeSelector || '').trim(),
      chapterTitle: chapterTitle || ''
    });
    const clean = sanitizer.sanitize(root, chapterUrl || 'https://localhost/');
    const nodes = Array.isArray(clean.nodes) ? clean.nodes : [];
    const beforeChars = normalizeSpaces(nodes.map((n) => n.textContent || '').join(' ')).length;
    const beforeCount = nodes.length;
    const hasStrip = Boolean(String(stripPatterns || '').trim());
    if (hasStrip) {
      applyCustomTextStripPatterns(nodes, stripPatterns);
    }
    cleanText = normalizeSpaces(nodes.map((n) => n.textContent || '').join(' '));
    images = Array.isArray(clean.images) ? clean.images.length : images;
    const nonEmptyBlocks = nodes.map(summarizeSanitizedBlock).filter(Boolean);
    firstBlocks = nonEmptyBlocks.slice(0, 5);
    lastBlocks = nonEmptyBlocks.length > 5 ? nonEmptyBlocks.slice(-3) : [];
    if (hasStrip) {
      const afterChars = cleanText.length;
      const strippedPct = beforeChars > 0 ? Number((((beforeChars - afterChars) / beforeChars) * 100).toFixed(1)) : 0;
      stripPreview = {
        beforeChars,
        afterChars,
        removedBlocks: Math.max(0, beforeCount - nodes.length),
        strippedPct
      };
    }
  } catch {
    // Keep raw normalized text length if sanitizer throws on edge fixture
  }
  return { chars: cleanText.length, images, cleanText, stripPreview, firstBlocks, lastBlocks };
}

/**
 * Computes baseline sanitized coverage from the built-in smart content root detector.
 */
export function computeBaselineChapterCoverage(chapterDoc, chapterUrl = '') {
  if (!chapterDoc) return { chars: 0, images: 0 };
  const root = findSmartContentRoot(chapterDoc);
  if (!root) return { chars: 0, images: 0 };
  const cov = measureContentRootCoverage(root, { chapterUrl });
  return { chars: cov.chars, images: cov.images };
}

/**
 * Flags selectors that silently capture less than 45% of readable prose compared to baseline.
 */
export function checkContentCoverageError({ selector = '', chars = 0, images = 0, baselineChars = 0 } = {}) {
  const cleanSel = String(selector || '').trim();
  if (!cleanSel || baselineChars < 600 || images >= 3) return '';
  if (chars >= baselineChars * 0.45) return '';
  const pct = Math.max(0, Math.round((chars / baselineChars) * 100));
  return `contentSelector "${cleanSel}" captured only ${chars} chars (~${pct}% of the ${baselineChars}-char baseline chapter body). Target the container wrapping the ENTIRE chapter body or leave contentSelector empty.`;
}

export const CTA_CHAPTER_LABEL_RX =
  /^(?:start\s+reading|read\s+now|read\s+first|latest\s+chapter|last\s+chapter|continue\s+reading|come[çc]ar\s+a\s+ler|ler\s+agora|[úu]ltimo\s+cap[íi]tulo|primeiro\s+cap[íi]tulo)$/i;

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function cleanAiChapterLabel(rawLabel, titleStripRx = null, chapterUrl = '') {
  let text = normalizeSpaces(String(rawLabel || ''));
  if (!text) return '';
  if (titleStripRx) {
    const rxFlags = titleStripRx.flags.includes('g') ? titleStripRx.flags : `${titleStripRx.flags}g`;
    text = normalizeSpaces(text.replace(new RegExp(titleStripRx.source, rxFlags), ''));
  }
  const trailingDate = text.match(/\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})$/);
  if (trailingDate && text.length > trailingDate[0].length + 1) {
    text = normalizeSpaces(text.slice(0, -trailingDate[0].length));
  }
  return cleanChapterDisplayTitle(text, chapterUrl);
}

function buildTemplateChaptersForAi(rule, indexDoc, indexUrl) {
  const tpl = String(rule?.urlTemplate || '').trim();
  const minN = Math.trunc(Number(rule?.minChapter));
  const maxN = Math.trunc(Number(rule?.maxChapter));
  const tokenCount = (tpl.match(/\{N\}/g) || []).length;
  if (tokenCount !== 1 || !Number.isInteger(minN) || !Number.isInteger(maxN) || maxN <= minN || maxN - minN + 1 > 2000) {
    return {
      error: 'url_template requires a single {N} token and valid integer bounds (2..2000 chapters).',
      chapters: []
    };
  }
  let baseOrigin = '';
  try {
    baseOrigin = new URL(indexUrl).origin;
  } catch {
    return { error: 'Invalid indexUrl for url_template.', chapters: [] };
  }
  const titleStripRx = compileOptionalRegex(rule?.titleStripRegex);
  const existingByUrl = new Map();
  if (indexDoc?.querySelectorAll) {
    for (const a of indexDoc.querySelectorAll('a[href]')) {
      const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
      if (!abs) continue;
      const norm = normalizeUrl(abs);
      if (!norm) continue;
      const rawTxt = getSpacedTextContent(a);
      if (!rawTxt || CTA_CHAPTER_LABEL_RX.test(rawTxt)) continue;
      const cleaned = cleanAiChapterLabel(rawTxt, titleStripRx, norm);
      if (!cleaned || CTA_CHAPTER_LABEL_RX.test(cleaned)) continue;
      if (!existingByUrl.has(norm)) existingByUrl.set(norm, cleaned);
    }
  }
  const built = [];
  for (let n = minN; n <= maxN; n++) {
    const candidate = resolveSafeHttpUrl(tpl.replace('{N}', String(n)), indexUrl);
    if (!candidate) continue;
    try {
      if (new URL(candidate).origin !== baseOrigin) continue;
    } catch {
      continue;
    }
    const norm = normalizeUrl(candidate);
    const existingTitle = existingByUrl.get(norm);
    const title = existingTitle || `Capítulo ${n}`;
    built.push({
      url: norm,
      numText: String(n),
      titleText: title,
      dateText: '',
      displayTitle: title,
      volume: extractVolumeLabel('', title, norm),
      included: true
    });
  }
  if (built.length < 2) {
    return { error: 'url_template produced fewer than 2 safe same-origin URLs.', chapters: [] };
  }
  return { error: '', chapters: built };
}

function handleInspectEmbeddedJson(args, { indexDoc, chapterDoc }) {
  const target = args?.target === 'chapter' ? 'chapter' : 'index';
  const targetDoc = target === 'chapter' ? chapterDoc : indexDoc;
  if (!targetDoc?.querySelectorAll) {
    return { ok: false, action: 'inspect_embedded_json', error: `No ${target} DOM is available.` };
  }
  const sources = [];
  const pushJson = (sourceName, rawText) => {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return;
    try {
      sources.push({ source: sourceName, data: JSON.parse(trimmed) });
    } catch {
      // Ignore malformed JSON script tags
    }
  };
  const nextEl = targetDoc.querySelector('script#__NEXT_DATA__');
  if (nextEl) pushJson('__NEXT_DATA__', nextEl.textContent);
  let ldIdx = 0;
  for (const el of targetDoc.querySelectorAll('script[type="application/ld+json"]')) {
    pushJson(`ld+json[${ldIdx++}]`, el.textContent);
    if (ldIdx >= 4) break;
  }
  let appIdx = 0;
  for (const el of targetDoc.querySelectorAll('script[type="application/json"]:not(#__NEXT_DATA__)')) {
    pushJson(`json[${appIdx++}]`, el.textContent);
    if (appIdx >= 4) break;
  }
  const dataPageEl = targetDoc.querySelector('[data-page]');
  if (dataPageEl) pushJson('data-page', dataPageEl.getAttribute('data-page'));

  if (sources.length === 0) {
    return { ok: true, action: 'inspect_embedded_json', target, sourceCount: 0, sources: [] };
  }

  const rawPath = String(args?.path || '').trim();
  const maxCharsRaw = Number(args?.maxChars);
  const maxChars = Number.isFinite(maxCharsRaw) ? Math.max(300, Math.min(2400, Math.trunc(maxCharsRaw))) : 1800;

  if (!rawPath) {
    const inventory = sources.map(({ source, data }) => {
      if (Array.isArray(data)) {
        return { source, type: 'array', length: data.length, sampleKeys: data[0] && typeof data[0] === 'object' ? Object.keys(data[0]).slice(0, 12) : [] };
      }
      if (data && typeof data === 'object') {
        const keys = Object.keys(data).slice(0, 16);
        return { source, type: 'object', keys };
      }
      return { source, type: typeof data };
    });
    return { ok: true, action: 'inspect_embedded_json', target, sourceCount: sources.length, sources: inventory };
  }

  const segs = rawPath.split('.').map((s) => s.trim()).filter(Boolean);
  if (segs.some((s) => FORBIDDEN_JSON_KEYS.has(s))) {
    return { ok: false, action: 'inspect_embedded_json', error: 'Unsafe JSON path segment.' };
  }

  const sourceHint = String(args?.source || '').trim();
  const candidateSources = sourceHint ? sources.filter((s) => s.source === sourceHint) : sources;
  for (const { source, data } of candidateSources) {
    let cur = data;
    let okPath = true;
    for (const seg of segs) {
      if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, seg)) {
        cur = cur[seg];
      } else {
        okPath = false;
        break;
      }
    }
    if (okPath) {
      const serialized = JSON.stringify(cur);
      return {
        ok: true,
        action: 'inspect_embedded_json',
        target,
        source,
        path: rawPath,
        isArray: Array.isArray(cur),
        length: Array.isArray(cur) ? cur.length : undefined,
        preview: serialized.length > maxChars ? `${serialized.slice(0, maxChars - 3)}...` : serialized
      };
    }
  }
  return { ok: false, action: 'inspect_embedded_json', error: `Path "${rawPath}" not found in embedded JSON sources.` };
}

function handleSearchLinks(args, { indexDoc, chapterDoc, indexUrl }) {
  const target = args?.target === 'chapter' ? 'chapter' : 'index';
  const targetDoc = target === 'chapter' ? chapterDoc : indexDoc;
  if (!targetDoc?.querySelectorAll) {
    return { ok: false, action: 'search_links', error: `No ${target} DOM is available to search.` };
  }
  const query = String(args?.query || '').trim();
  if (!query) {
    return { ok: false, action: 'search_links', error: 'search_links requires a non-empty query.' };
  }
  const limitRaw = Number(args?.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(25, Math.trunc(limitRaw))) : 15;
  const queryLower = query.toLowerCase();
  const matches = [];
  for (const el of targetDoc.querySelectorAll('a[href], button')) {
    const text = normalizeSpaces(el.textContent || '');
    const rawHref = el.getAttribute?.('href') || '';
    const href = rawHref ? resolveSafeHttpUrl(rawHref, indexUrl) || rawHref : '';
    if (!text.toLowerCase().includes(queryLower) && !href.toLowerCase().includes(queryLower)) {
      continue;
    }
    matches.push({
      tag: String(el.tagName || '').toLowerCase(),
      text: text.slice(0, 100),
      href: href.slice(0, 200),
      selector: buildReadableSelector(el, targetDoc)
    });
    if (matches.length >= limit) break;
  }
  return {
    ok: true,
    action: 'search_links',
    target,
    query,
    matchCount: matches.length,
    items: matches
  };
}

function handleSearchDomText(args, { indexDoc, chapterDoc }) {
  const target = args?.target === 'chapter' ? 'chapter' : 'index';
  const targetDoc = target === 'chapter' ? chapterDoc : indexDoc;
  if (!targetDoc?.querySelectorAll) {
    return { ok: false, action: 'search_dom_text', error: `No ${target} DOM is available to search.` };
  }
  const query = String(args?.query || '').trim();
  if (!query) {
    return { ok: false, action: 'search_dom_text', error: 'search_dom_text requires a non-empty query.' };
  }
  const limitRaw = Number(args?.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(10, Math.trunc(limitRaw))) : 8;
  const queryLower = query.toLowerCase();
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE']);
  const matches = [];
  for (const el of targetDoc.querySelectorAll('body *')) {
    if (SKIP_TAGS.has(String(el.tagName || '').toUpperCase())) continue;
    const ownText = Array.from(el.childNodes || [])
      .filter((n) => n.nodeType === 3)
      .map((n) => n.nodeValue || '')
      .join(' ');
    if (!ownText.toLowerCase().includes(queryLower)) continue;
    const text = normalizeSpaces(el.textContent || '');
    if (!text) continue;
    const parent = el.parentElement;
    matches.push({
      tag: String(el.tagName || '').toLowerCase(),
      text: text.slice(0, 120),
      selector: buildReadableSelector(el, targetDoc),
      parentHtml: parent
        ? serializeSurgicalHtmlSnippet(parent, { maxDepth: 2, maxChildren: 6, maxTextLen: 60, maxChars: 260 })
        : ''
    });
    if (matches.length >= limit) break;
  }
  return {
    ok: true,
    action: 'search_dom_text',
    target,
    query,
    matchCount: matches.length,
    items: matches
  };
}

async function handleProbeUrl(args, ctx = {}) {
  const rawUrl = String(args?.url || '').trim();
  const indexUrl = ctx.indexUrl || '';
  if (!rawUrl) {
    return { ok: false, action: 'probe_url', error: 'probe_url requires a non-empty url.' };
  }
  const safeUrl = resolveSafeHttpUrl(rawUrl, indexUrl);
  if (!safeUrl) {
    return { ok: false, action: 'probe_url', error: `Invalid or unsafe URL "${rawUrl}".` };
  }
  let baseOrigin = '';
  let targetOrigin = '';
  try {
    baseOrigin = new URL(indexUrl).origin;
    targetOrigin = new URL(safeUrl).origin;
  } catch {
    return { ok: false, action: 'probe_url', error: 'Could not validate URL origin.' };
  }
  if (!baseOrigin || targetOrigin !== baseOrigin) {
    return {
      ok: false,
      action: 'probe_url',
      error: `probe_url only permits same-origin requests (${baseOrigin}). Cross-origin URL rejected.`
    };
  }
  const budget = ctx.probeBudget || { used: 0, max: 3 };
  if (budget.used >= budget.max) {
    return {
      ok: false,
      action: 'probe_url',
      error: `probe_url limit reached (${budget.max} probes per analysis session).`
    };
  }
  budget.used++;

  if (typeof ctx.probeUrlImpl === 'function') {
    return ctx.probeUrlImpl(safeUrl, { indexUrl });
  }
  const fetchFn = ctx.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, action: 'probe_url', error: 'fetch API unavailable for probe_url.' };
  }
  try {
    const res = await fetchFn(safeUrl, { method: 'GET', credentials: 'include' });
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    const bodyText = await res.text();
    const trimmedBody = bodyText.trim();
    if (contentType.includes('json') || trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmedBody);
        const serialized = JSON.stringify(parsed);
        return {
          ok: res.ok,
          action: 'probe_url',
          status: res.status,
          url: safeUrl,
          contentType: 'json',
          isArray: Array.isArray(parsed),
          length: Array.isArray(parsed) ? parsed.length : undefined,
          keys: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed).slice(0, 16) : undefined,
          preview: serialized.length > 1400 ? `${serialized.slice(0, 1397)}...` : serialized
        };
      } catch {
        // Fall through to HTML parsing when body is not valid JSON
      }
    }
    const doc = new DOMParser().parseFromString(bodyText, 'text/html');
    const links = Array.from(doc.querySelectorAll('a[href]')).slice(0, 6).map((a) => ({
      text: normalizeSpaces(a.textContent || '').slice(0, 60),
      href: (a.getAttribute('href') || '').slice(0, 140)
    }));
    const smartRoot = findSmartContentRoot(doc);
    return {
      ok: res.ok,
      action: 'probe_url',
      status: res.status,
      url: safeUrl,
      title: normalizeSpaces(doc.title || '').slice(0, 120),
      h1: normalizeSpaces(doc.querySelector('h1')?.textContent || '').slice(0, 120),
      contentChars: smartRoot ? normalizeSpaces(smartRoot.textContent || '').length : 0,
      linkCount: doc.querySelectorAll('a[href]').length,
      sampleLinks: links
    };
  } catch (err) {
    return { ok: false, action: 'probe_url', url: safeUrl, error: err.message };
  }
}

export function validateOptionalRegexSyntax(fieldName, rawPattern) {
  const trimmed = String(rawPattern || '').trim();
  if (!trimmed) return '';
  if (!compileOptionalRegex(trimmed)) {
    return `Invalid regex syntax in ${fieldName}: "${trimmed}"`;
  }
  return '';
}

async function handleTestRule(args, { indexDoc, indexUrl, chapterDoc, chapterUrl, fetchImpl }) {
  const rule = args?.rule && typeof args.rule === 'object' ? args.rule : args || {};
  const errors = [];
  if (!indexDoc) {
    return { ok: false, action: 'test_rule', errors: ['No index DOM available.'] };
  }
  for (const [fieldName, rawPattern] of [
    ['urlIncludeRegex', rule.urlIncludeRegex],
    ['urlExcludeRegex', rule.urlExcludeRegex],
    ['titleStripRegex', rule.titleStripRegex]
  ]) {
    const rxErr = validateOptionalRegexSyntax(fieldName, rawPattern);
    if (rxErr) errors.push(rxErr);
  }

  let chapters = [];
  let filteredNoiseCount = 0;
  let filteredRegexCount = 0;
  let reorderedToAscending = false;
  const strategy = String(rule.strategy || '').trim();

  if (strategy === 'same_origin_api' || (rule.sameOriginApi && typeof rule.sameOriginApi === 'object' && !String(rule.listSelector || '').trim())) {
    const apiRes = await extractChaptersFromSameOriginApi(rule.sameOriginApi, indexUrl, { fetchImpl });
    if (apiRes.error) errors.push(apiRes.error);
    chapters = apiRes.chapters;
  } else if (strategy === 'url_template' || (String(rule.urlTemplate || '').includes('{N}') && !String(rule.listSelector || '').trim())) {
    const tplRes = buildTemplateChaptersForAi(rule, indexDoc, indexUrl);
    if (tplRes.error) errors.push(tplRes.error);
    chapters = tplRes.chapters;
  } else if (strategy === 'nonlink_rows_with_seed') {
    const safeSeed = resolveSafeHttpUrl(rule.firstChapterUrl, indexUrl);
    if (!safeSeed) {
      errors.push('nonlink_rows_with_seed requires a valid firstChapterUrl.');
    } else {
      const inferred = inferChaptersFromNonLinkRowsAndSeed(indexDoc, safeSeed);
      if (!inferred.found || inferred.chapters.length < 2) {
        errors.push(`Could not reconstruct chapters from non-link rows and seed URL (${inferred.strategy}).`);
      } else {
        chapters = inferred.chapters;
      }
    }
  } else if (strategy === 'select_dropdown') {
    const cands = extractSelectChapters(indexDoc, indexUrl);
    if (cands.length === 0) {
      errors.push('select_dropdown found no valid chapter <select> element.');
    } else {
      chapters = cands[0].chapters;
    }
  } else {
    const extracted = extractChaptersWithDeclarativeRule(indexDoc, indexUrl, {
      ...rule,
      sameOriginOnly: true
    });
    if (extracted.selectorError) {
      errors.push(`Invalid CSS syntax in listSelector: ${extracted.selectorError}`);
    }
    chapters = extracted.chapters.filter((ch) => {
      try {
        return !isTaxonomyUrl(new URL(ch.url));
      } catch {
        return true;
      }
    });
    filteredNoiseCount = extracted.filteredNoiseCount;
    filteredRegexCount = extracted.filteredRegexCount;
    reorderedToAscending = extracted.reorderedToAscending;
    if (chapters.length < 2 && String(rule.listSelector || '').trim()) {
      errors.push(`listSelector matched only ${chapters.length} valid chapter(s).`);
    }
  }

  const metadata = extractMetadataWithDeclarativeRule(indexDoc, indexUrl, rule);
  const defaultMeta = extractCommonMetadata(indexDoc, indexUrl);
  const effectiveSynopsis = metadata.synopsis || defaultMeta.synopsis || '';
  const effectiveMetadata = {
    title: metadata.title || defaultMeta.title || '',
    author: metadata.author || defaultMeta.author || '<unknown>',
    synopsisChars: effectiveSynopsis.length,
    synopsisExcerpt: effectiveSynopsis.slice(0, 140)
  };
  const suspiciousTitles = detectSuspiciousChapterTitles(chapters);

  let chapterPreview = null;
  if (chapterDoc) {
    const normSampleUrl = chapterUrl ? normalizeUrl(chapterUrl) : '';
    const sampleChapterEntry =
      (normSampleUrl && chapters.find((c) => c?.url && normalizeUrl(c.url) === normSampleUrl)) ||
      chapters[0] ||
      { url: chapterUrl };
    const chRes = extractChapterWithDeclarativeRule(chapterDoc, sampleChapterEntry, rule);
    const hasExplicitContentSel = Boolean(String(rule.contentSelector || '').trim());
    const previewRoot = chRes.contentRoot || (!hasExplicitContentSel ? findSmartContentRoot(chapterDoc) : null);
    const baseline = computeBaselineChapterCoverage(chapterDoc, chapterUrl || indexUrl);
    if (hasExplicitContentSel && !chRes.contentRoot) {
      errors.push(`contentSelector "${rule.contentSelector}" matched 0 elements on sample chapter.`);
    } else if (previewRoot) {
      const cov = measureContentRootCoverage(previewRoot, {
        chapterUrl: chapterUrl || indexUrl,
        excludeSelector: rule.excludeSelector,
        chapterTitle: chRes.chapterTitle || '',
        stripPatterns: rule.stripPatterns || ''
      });
      const truncErr = checkContentCoverageError({
        selector: rule.contentSelector,
        chars: cov.chars,
        images: cov.images,
        baselineChars: baseline.chars
      });
      if (truncErr) errors.push(truncErr);
      if (
        cov.stripPreview &&
        cov.stripPreview.beforeChars >= 600 &&
        cov.stripPreview.afterChars < cov.stripPreview.beforeChars * 0.55
      ) {
        errors.push(
          `stripPatterns removed too much prose (${cov.stripPreview.strippedPct}% dropped: ${cov.stripPreview.beforeChars} -> ${cov.stripPreview.afterChars} chars). Anchor regexes to complete boilerplate lines only.`
        );
      }
      chapterPreview = {
        chapterTitle: chRes.chapterTitle || '',
        chars: cov.chars,
        images: cov.images,
        baselineChars: baseline.chars,
        coverageRatio: baseline.chars > 0 ? Number((cov.chars / baseline.chars).toFixed(2)) : 1,
        excerptStart: cov.cleanText.slice(0, 140),
        excerptEnd: cov.cleanText.length > 160 ? cov.cleanText.slice(-140) : '',
        firstBlocks: cov.firstBlocks,
        lastBlocks: cov.lastBlocks,
        ...(cov.stripPreview ? { stripPreview: cov.stripPreview } : {})
      };
    }
  }

  return {
    ok: errors.length === 0 && chapters.length >= 2,
    action: 'test_rule',
    chapterCount: chapters.length,
    filteredNoiseCount,
    filteredRegexCount,
    reorderedToAscending,
    first3: chapters.slice(0, 3).map((c) => ({ title: c.displayTitle, url: c.url })),
    last3: chapters.length > 3 ? chapters.slice(-3).map((c) => ({ title: c.displayTitle, url: c.url })) : [],
    suspiciousTitles,
    metadata,
    effectiveMetadata,
    chapterPreview,
    errors
  };
}

/**
 * Executes a single read-only DOM tool request (`inspect_html`, `search_links`, `probe_url`, or `test_rule`).
 */
export async function executeAiToolCall(call, ctx = {}) {
  const action = String(call?.action || '').trim();
  const args = call?.args && typeof call.args === 'object' ? call.args : call || {};
  if (action === 'inspect_html') {
    return handleInspectHtml(args, ctx);
  }
  if (action === 'inspect_embedded_json') {
    return handleInspectEmbeddedJson(args, ctx);
  }
  if (action === 'search_links') {
    return handleSearchLinks(args, ctx);
  }
  if (action === 'search_dom_text') {
    return handleSearchDomText(args, ctx);
  }
  if (action === 'probe_url') {
    return handleProbeUrl(args, ctx);
  }
  if (action === 'test_rule') {
    return handleTestRule(args, ctx);
  }
  return {
    ok: false,
    action,
    error: `Unknown tool action "${action}". Allowed tools: inspect_html, inspect_embedded_json, search_links, search_dom_text, probe_url, test_rule, submit_rule.`
  };
}
