/**
 * Declarative Parser Rules v2: safe regex/CSS extraction for chapter lists,
 * clean titles, series/chapter metadata, and surgical DOM HTML snippets.
 */
import { extractCleanHeadingText } from './metadata-extractor.js';
import {
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  extractVolumeLabel,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../text-utils.js';

export const NON_CHAPTER_ACTION_PATH_RX =
  /\/(?:pdf|epub|mobi|azw3?|fb2|cbz|cbr|zip|rar|download|downloads|print|print_version|printable_version|comments?|share|bookmark|favorite|report)(?:\/|$)/i;

export const NON_CHAPTER_FILE_EXT_RX =
  /\.(?:pdf|epub|mobi|azw3?|zip|rar|7z|doc|docx|txt|mp3|mp4|jpg|jpeg|png|webp|gif|svg)$/i;

const SURGICAL_SKIP_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'iframe', 'template']);
const CHROME_CONTENT_TAGS = new Set(['NAV', 'HEADER', 'FOOTER', 'ASIDE', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const SURGICAL_VOID_TAGS = new Set(['img', 'br', 'hr', 'input', 'meta', 'link']);
const SURGICAL_KEEP_ATTRS = new Set([
  'id',
  'class',
  'href',
  'src',
  'rel',
  'role',
  'type',
  'name',
  'value',
  'title',
  'aria-label',
  'datetime',
  'itemprop'
]);
const LINK_ELEMENT_SELECTOR = 'a[href], [data-href], [data-url]';

export function isSecondaryActionUrl(absUrl) {
  try {
    const pathname = new URL(absUrl).pathname || '';
    return NON_CHAPTER_ACTION_PATH_RX.test(pathname) || NON_CHAPTER_FILE_EXT_RX.test(pathname);
  } catch {
    return false;
  }
}

export function compileOptionalRegex(rawPattern) {
  const trimmed = String(rawPattern || '').trim();
  if (!trimmed) return null;
  const rxMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  try {
    if (rxMatch) {
      const safeFlags = rxMatch[2].replace(/[gy]/g, '');
      return new RegExp(rxMatch[1], safeFlags || 'i');
    }
    return new RegExp(trimmed, 'i');
  } catch {
    return null;
  }
}

function escapeHtmlAttr(val) {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Serializes a privacy-safe, compact HTML skeleton of a DOM subtree so AI tools
 * can inspect actual tags, classes, child spans, and secondary action links.
 */
export function serializeSurgicalHtmlSnippet(
  el,
  { maxDepth = 4, maxChildren = 8, maxTextLen = 70, maxChars = 1400 } = {}
) {
  if (!el) return '';
  let total = '';
  let capped = false;

  const pushStr = (chunk) => {
    if (capped || !chunk) return;
    if (total.length + chunk.length > maxChars) {
      const remain = Math.max(0, maxChars - total.length - 3);
      total += `${chunk.slice(0, remain)}...`;
      capped = true;
      return;
    }
    total += chunk;
  };

  const walk = (node, depth) => {
    if (capped || !node) return;
    if (node.nodeType === 3) {
      const text = normalizeSpaces(node.nodeValue || '');
      if (!text) return;
      pushStr(text.length > maxTextLen ? `${text.slice(0, maxTextLen)}...` : text);
      return;
    }
    if (node.nodeType !== 1) return;

    const tag = String(node.tagName || '').toLowerCase();
    if (!tag || SURGICAL_SKIP_TAGS.has(tag)) return;

    const attrs = [];
    for (const attr of Array.from(node.attributes || [])) {
      const name = String(attr.name || '').toLowerCase();
      if (!SURGICAL_KEEP_ATTRS.has(name) && !name.startsWith('data-')) continue;
      const val = normalizeSpaces(attr.value || '').slice(0, 90);
      if (val) attrs.push(`${name}="${escapeHtmlAttr(val)}"`);
    }
    const openTag = attrs.length > 0 ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;
    pushStr(openTag);
    if (SURGICAL_VOID_TAGS.has(tag)) return;

    const children = Array.from(node.childNodes || []).filter((c) => {
      if (c.nodeType === 3) return Boolean(normalizeSpaces(c.nodeValue || ''));
      if (c.nodeType === 1) return !SURGICAL_SKIP_TAGS.has(String(c.tagName || '').toLowerCase());
      return false;
    });

    if (depth >= maxDepth) {
      const txt = normalizeSpaces(node.textContent || '');
      if (txt) pushStr(txt.length > maxTextLen ? `${txt.slice(0, maxTextLen)}...` : txt);
    } else {
      const shown = children.slice(0, maxChildren);
      for (const child of shown) {
        walk(child, depth + 1);
        if (capped) break;
      }
      if (!capped && children.length > maxChildren) {
        pushStr(`<!-- +${children.length - maxChildren} more -->`);
      }
    }
    pushStr(`</${tag}>`);
  };

  walk(el, 0);
  return total;
}

function cloneWithoutExcluded(el, excludeSelector) {
  const clone = el.cloneNode(true);
  const sel = String(excludeSelector || '').trim();
  if (sel) {
    try {
      for (const noise of clone.querySelectorAll(sel)) {
        noise.remove();
      }
    } catch {
      // Ignore malformed titleExcludeSelector cleanly
    }
  }
  return clone;
}

export function extractDeclarativeItemTitle(
  containerEl,
  anchorEl,
  { titleSelector = '', titleExcludeSelector = '' } = {}
) {
  const cleanTitleSel = String(titleSelector || '').trim();
  const baseNode = containerEl || anchorEl;

  if (cleanTitleSel && baseNode?.querySelectorAll) {
    try {
      const matched = Array.from(baseNode.querySelectorAll(cleanTitleSel));
      const parts = matched
        .map((node) => extractCleanHeadingText(cloneWithoutExcluded(node, titleExcludeSelector)))
        .filter(Boolean);
      if (parts.length > 0) {
        return normalizeSpaces(parts.join(' '));
      }
    } catch {
      // Fallback to anchor extraction when titleSelector is invalid CSS
    }
  }

  const target = anchorEl || containerEl;
  if (target) {
    const cleaned = extractCleanHeadingText(cloneWithoutExcluded(target, titleExcludeSelector));
    if (cleaned) return cleaned;
    const attrLabel = normalizeSpaces(target.getAttribute?.('aria-label') || target.getAttribute?.('title') || '');
    if (attrLabel) return attrLabel;
  }
  return '';
}

function pickPrimaryRowLink(rowEl, targetUrl) {
  if (!rowEl) return null;
  if (rowEl.matches?.(LINK_ELEMENT_SELECTOR)) {
    return rowEl;
  }
  const candidates = Array.from(rowEl.querySelectorAll?.(LINK_ELEMENT_SELECTOR) || []);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  for (const a of candidates) {
    const rawHref = a.getAttribute('href') || a.getAttribute('data-href') || a.getAttribute('data-url');
    const abs = resolveSafeHttpUrl(rawHref, targetUrl);
    if (!abs) continue;
    if (!isSecondaryActionUrl(abs) && normalizeSpaces(a.textContent || '')) {
      return a;
    }
  }
  for (const a of candidates) {
    const rawHref = a.getAttribute('href') || a.getAttribute('data-href') || a.getAttribute('data-url');
    const abs = resolveSafeHttpUrl(rawHref, targetUrl);
    if (abs && !isSecondaryActionUrl(abs)) return a;
  }
  return candidates[0];
}

/**
 * Extracts chapters using Declarative Parser Rules v2 (listSelector + URL regex
 * include/exclude + titleSelector/titleExcludeSelector + chapterOrder).
 */
export function extractChaptersWithDeclarativeRule(doc, targetUrl, rule = {}) {
  const selector = String(rule.listSelector || '').trim();
  if (!doc || !selector) {
    return {
      chapters: [],
      filteredNoiseCount: 0,
      filteredRegexCount: 0,
      reorderedToAscending: false,
      rawMatchedCount: 0
    };
  }

  let matchedEls = [];
  try {
    matchedEls = Array.from(doc.querySelectorAll(selector));
  } catch (err) {
    return {
      chapters: [],
      filteredNoiseCount: 0,
      filteredRegexCount: 0,
      reorderedToAscending: false,
      rawMatchedCount: 0,
      selectorError: err?.message || 'Invalid listSelector CSS syntax.'
    };
  }

  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    baseOrigin = '';
  }

  const normTarget = normalizeUrl(targetUrl);
  const urlIncludeRx = compileOptionalRegex(rule.urlIncludeRegex);
  const urlExcludeRx = compileOptionalRegex(rule.urlExcludeRegex);
  const titleStripRx = compileOptionalRegex(rule.titleStripRegex);
  const explicitActionSelector = NON_CHAPTER_ACTION_PATH_RX.test(selector) || /\.pdf\b/i.test(selector);
  const filterActionNoise = rule.filterActionNoise !== false && !urlIncludeRx && !explicitActionSelector;
  const sameOriginOnly = Boolean(rule.sameOriginOnly);
  const seen = new Set();
  const out = [];
  let filteredNoiseCount = 0;
  let filteredRegexCount = 0;
  let rawMatchedCount = 0;

  for (const el of matchedEls) {
    const anchor = pickPrimaryRowLink(el, targetUrl);
    if (!anchor) continue;
    const rawHref = anchor.getAttribute('href') || anchor.getAttribute('data-href') || anchor.getAttribute('data-url');
    const absUrl = resolveSafeHttpUrl(rawHref, targetUrl);
    if (!absUrl) continue;

    if (sameOriginOnly && baseOrigin) {
      try {
        if (new URL(absUrl).origin !== baseOrigin) continue;
      } catch {
        continue;
      }
    }

    const norm = normalizeUrl(absUrl);
    if (!norm || norm === normTarget || seen.has(norm)) continue;
    seen.add(norm);
    rawMatchedCount++;

    if (urlExcludeRx) {
      urlExcludeRx.lastIndex = 0;
      if (urlExcludeRx.test(norm)) {
        filteredRegexCount++;
        filteredNoiseCount++;
        continue;
      }
    }
    if (urlIncludeRx) {
      urlIncludeRx.lastIndex = 0;
      if (!urlIncludeRx.test(norm)) {
        filteredRegexCount++;
        filteredNoiseCount++;
        continue;
      }
    } else if (filterActionNoise && isSecondaryActionUrl(norm)) {
      filteredNoiseCount++;
      continue;
    }

    let displayTitle =
      extractDeclarativeItemTitle(el, anchor, {
        titleSelector: rule.titleSelector,
        titleExcludeSelector: rule.titleExcludeSelector
      }) || norm;
    if (titleStripRx && displayTitle !== norm) {
      const rxFlags = titleStripRx.flags.includes('g') ? titleStripRx.flags : `${titleStripRx.flags}g`;
      const stripped = normalizeSpaces(displayTitle.replace(new RegExp(titleStripRx.source, rxFlags), ''));
      if (stripped) displayTitle = stripped;
    }

    out.push({
      url: norm,
      numText: '',
      titleText: displayTitle,
      dateText: '',
      displayTitle,
      volume: extractVolumeLabel('', displayTitle, norm),
      included: true
    });
  }

  const order = ['auto', 'asc', 'desc'].includes(rule.chapterOrder) ? rule.chapterOrder : 'auto';
  const firstBefore = out[0]?.url || '';
  let chapters = out;
  if (order === 'desc') {
    chapters = [...out].reverse();
  } else if (order === 'auto' && out.length > 1) {
    chapters = ensureAscendingChapterOrder([...out], false);
  }
  const reorderedToAscending = Boolean(out.length > 1 && firstBefore && chapters[0]?.url && chapters[0].url !== firstBefore);

  return {
    chapters,
    filteredNoiseCount,
    filteredRegexCount,
    reorderedToAscending,
    rawMatchedCount
  };
}

function querySafeSingle(doc, selector) {
  const clean = String(selector || '').trim();
  if (!doc || !clean) return null;
  try {
    return doc.querySelector(clean);
  } catch {
    return null;
  }
}

export function extractMetadataWithDeclarativeRule(doc, targetUrl, rule = {}) {
  if (!doc) return {};
  const meta = {};

  const titleEl = querySafeSingle(doc, rule.bookTitleSelector);
  const title = titleEl ? extractCleanHeadingText(titleEl) : '';
  if (title) meta.title = title;

  const authorEl = querySafeSingle(doc, rule.authorSelector);
  const author = authorEl ? normalizeSpaces(authorEl.textContent || authorEl.getAttribute?.('content') || '') : '';
  if (author) meta.author = author;

  const coverEl = querySafeSingle(doc, rule.coverSelector);
  if (coverEl) {
    const rawCover =
      coverEl.getAttribute?.('data-src') ||
      coverEl.getAttribute?.('data-lazy-src') ||
      coverEl.getAttribute?.('src') ||
      coverEl.getAttribute?.('content') ||
      coverEl.getAttribute?.('href') ||
      normalizeSpaces(coverEl.textContent || '');
    const safeCover = resolveSafeHttpUrl(rawCover, targetUrl);
    if (safeCover) {
      meta.coverUrl = safeCover;
      meta.coverThumbUrl = safeCover;
    }
  }

  const cleanSynSel = String(rule.synopsisSelector || '').trim();
  if (cleanSynSel) {
    try {
      const synMatches = Array.from(doc.querySelectorAll(cleanSynSel));
      const topSynMatches = synMatches.filter(
        (el) => !synMatches.some((other) => other !== el && other.contains?.(el))
      );
      const chunks = [];
      for (const el of topSynMatches) {
        const part = extractCleanSynopsis(el);
        if (part) chunks.push(part);
      }
      if (chunks.length > 0) meta.synopsis = chunks.join('\n\n');
    } catch {
      // Ignore malformed synopsisSelector cleanly
    }
  }

  return meta;
}

function isLayoutChromeNode(el) {
  const tag = el?.tagName?.toUpperCase?.() || '';
  if (CHROME_CONTENT_TAGS.has(tag)) return true;
  if (tag !== 'BODY' && el?.closest?.('nav, header, footer, aside, script, style, noscript, template')) {
    return true;
  }
  return false;
}

function scoreContentNode(el) {
  const textLen = normalizeSpaces(el?.textContent || '').length;
  const imgCount =
    el?.tagName?.toUpperCase?.() === 'IMG' ? 1 : el?.querySelectorAll?.('img')?.length || 0;
  return textLen + imgCount * 400;
}

/**
 * Resolves a custom content CSS selector into a single DOM root without silently
 * truncating multi-node selectors (e.g. `.chapter p`, `.pages img`) or picking
 * a tiny navigation/spacer match ahead of the main prose container.
 */
export function resolveCustomContentRoot(doc, selector) {
  const clean = String(selector || '').trim();
  if (!doc || !clean) return null;

  let matches = [];
  try {
    matches = Array.from(doc.querySelectorAll(clean));
  } catch {
    return null;
  }
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  const topMatches = matches.filter((el) => !matches.some((other) => other !== el && other.contains(el)));
  if (topMatches.length === 1) return topMatches[0];

  const nonChrome = topMatches.filter((el) => !isLayoutChromeNode(el));
  const candidates = nonChrome.length > 0 ? nonChrome : topMatches;
  if (candidates.length === 1) return candidates[0];

  const scored = candidates.map((el) => ({ el, score: scoreContentNode(el) }));
  let totalScore = 0;
  let best = scored[0];
  for (const item of scored) {
    totalScore += item.score;
    if (item.score > best.score) best = item;
  }
  if (totalScore > 0 && best.score >= totalScore * 0.65) {
    return best.el;
  }

  const nonEmpty = scored.filter((item) => item.score > 0);
  if (nonEmpty.length === 0) return best.el;
  if (nonEmpty.length === 1) return nonEmpty[0].el;

  const wrapper = doc.createElement('div');
  wrapper.className = 'wpb-multi-content';
  for (const item of nonEmpty) {
    wrapper.appendChild(item.el.cloneNode(true));
  }
  return wrapper;
}

export function extractChapterWithDeclarativeRule(doc, chapter, rule = {}) {
  if (!doc) return {};
  const out = {};
  const contentEl = resolveCustomContentRoot(doc, rule.contentSelector);
  if (contentEl) out.contentRoot = contentEl;
  const titleEl = querySafeSingle(doc, rule.chapterTitleSelector);
  const title = titleEl ? extractCleanHeadingText(titleEl) : '';
  if (title) out.chapterTitle = title;
  if (!out.chapterTitle && chapter?.displayTitle) {
    out.chapterTitle = chapter.displayTitle;
  }
  return out;
}
