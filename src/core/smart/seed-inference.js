/**
 * Seed-based chapter inference, Lowest Common Ancestor (LCA) structural matching,
 * numeric URL range generation, and non-link JS chapter row detection.
 */
import { isDescendantOf } from '../parser/parser-helpers.js';
import { buildReadableSelector, isStableCssClass } from '../parser/selector-utils.js';
import {
  ensureAscendingChapterOrder,
  extractVolumeLabel,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../text-utils.js';
import {
  CTA_TEXT_RX,
  MENU_TEXT_RX,
  computeUrlTemplate,
  extractLinkTextAndDate,
  getSpacedTextContent,
  inferVolumeFromAncestors,
  isNoiseRegion,
  isTaxonomyUrl
} from './url-heuristics.js';

const NON_LINK_CHAPTER_ROW_RX =
  /^(?:(?:cap(?:[íi]tulo)?\.?\s*#?\s*(\d+(?:\.\d+)?)|chapter\.?\s*#?\s*(\d+(?:\.\d+)?)|ch\.?\s*#?\s*(\d+(?:\.\d+)?)|ep(?:is[óo]dio|isode)?\.?\s*#?\s*(\d+(?:\.\d+)?)|parte?\.?\s*#?\s*(\d+(?:\.\d+)?)|#\s*(\d+(?:\.\d+)?))\b|第\s*(\d+(?:\.\d+)?)\s*[章話话回])(?:\s*[:—–-]\s*(.+))?/i;

const TRAILING_RELATIVE_TIME_RX =
  /\s+(?:há\s+\d+\s*[a-z]+|\d+\s*(?:d|h|min|m|s|w|y|dias?|horas?|semanas?|mes(?:es)?|anos?|days?|hours?|mins?|weeks?|months?|years?)(?:\s+ago)?|\d{2}\/\d{2}\/\d{2,4})$/i;

export function findLowestCommonAncestor(nodeA, nodeB) {
  if (!nodeA || !nodeB) return null;
  const ancestors = new Set();
  let cur = nodeA;
  while (cur) {
    ancestors.add(cur);
    cur = cur.parentElement;
  }
  cur = nodeB;
  while (cur) {
    if (ancestors.has(cur)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

export function computeRelativeDomSignature(anchorEl, containerEl) {
  if (!anchorEl || !containerEl) return 'a';
  const parts = [];
  let cur = anchorEl;
  let guard = 0;
  while (cur && cur !== containerEl && guard < 8) {
    const tag = cur.tagName?.toLowerCase() || '';
    const rawClass = typeof cur.className === 'string' ? cur.className : cur.getAttribute?.('class') || '';
    const stableClasses = rawClass
      .trim()
      .split(/\s+/)
      .filter(isStableCssClass)
      .slice(0, 2)
      .sort()
      .join('.');
    parts.unshift(stableClasses ? `${tag}.${stableClasses}` : tag);
    cur = cur.parentElement;
    guard += 1;
  }
  return parts.join('>');
}

function normalizePathLoose(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return {
      host: u.hostname.replace(/^www\./i, '').toLowerCase(),
      path: u.pathname.replace(/\/+$/, '') || '/',
      search: u.search || ''
    };
  } catch {
    return null;
  }
}

export function findAnchorByUrl(doc, indexUrl, seedUrl) {
  if (!doc?.querySelectorAll || !seedUrl) return null;
  const normSeed = normalizeUrl(seedUrl);
  const looseSeed = normalizePathLoose(seedUrl);
  if (!normSeed || !looseSeed) return null;

  let pathFallback = null;
  for (const el of doc.querySelectorAll('a[href], [data-href], [data-url]')) {
    const rawHref = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-url');
    const abs = resolveSafeHttpUrl(rawHref, indexUrl);
    if (!abs) continue;
    const normAbs = normalizeUrl(abs);
    if (normAbs === normSeed) {
      return { el, url: normAbs };
    }
    if (!pathFallback) {
      const looseAbs = normalizePathLoose(abs);
      if (
        looseAbs &&
        looseAbs.host === looseSeed.host &&
        looseAbs.path === looseSeed.path &&
        (!looseSeed.search || looseAbs.search === looseSeed.search)
      ) {
        pathFallback = { el, url: normAbs };
      }
    }
  }
  return pathFallback;
}

function collectSeedMatchedLinks(container, indexUrl, seedInfo, options = {}) {
  const baseOrigin = seedInfo.origin;
  const allowTemplates = new Set(seedInfo.templates || []);
  const allowDirs = new Set(seedInfo.dirs || []);
  const allowSigs = new Set(seedInfo.signatures || []);
  const requireTemplateOrSig = options.strict !== false;

  const seen = new Set();
  const matched = [];
  let totalSameOrigin = 0;

  for (const a of container.querySelectorAll('a[href]')) {
    const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
    if (!abs) continue;
    const normAbs = normalizeUrl(abs);
    if (!normAbs || normAbs === normalizeUrl(indexUrl) || seen.has(normAbs)) continue;

    let parsed;
    try {
      parsed = new URL(normAbs);
      if (parsed.origin !== baseOrigin || isTaxonomyUrl(parsed)) continue;
    } catch {
      continue;
    }
    totalSameOrigin += 1;

    const { text, dateText } = extractLinkTextAndDate(a);
    if (!text || text.length > 180 || CTA_TEXT_RX.test(text) || MENU_TEXT_RX.test(text)) continue;

    const tplInfo = computeUrlTemplate(normAbs);
    const sig = computeRelativeDomSignature(a, container);
    const templateHit = allowTemplates.has(tplInfo.template);
    const dirHit = tplInfo.dirPrefix !== '/' && allowDirs.has(tplInfo.dirPrefix);
    const sigHit = allowSigs.has(sig);

    if (requireTemplateOrSig && !templateHit && !(sigHit && (dirHit || tplInfo.depth === seedInfo.depth))) {
      continue;
    }

    seen.add(normAbs);
    matched.push({
      url: normAbs,
      numText: '',
      titleText: text,
      dateText,
      displayTitle: text,
      volume: inferVolumeFromAncestors(a, container, text, normAbs),
      included: true,
      el: a
    });
  }

  return { matched, totalSameOrigin };
}

/**
 * Infers a chapter list from a user-provided (or auto-discovered) First Chapter URL,
 * optionally refined with a Second Chapter URL via Lowest Common Ancestor (LCA).
 */
export function inferChaptersFromSeed(doc, indexUrl, firstChapterUrl, secondChapterUrl = '') {
  if (!doc || !indexUrl || !firstChapterUrl) {
    return {
      found: false,
      strategy: 'seed-invalid',
      chapters: [],
      selector: '',
      container: null,
      confidence: 'none',
      sampleTitles: []
    };
  }

  const firstHit = findAnchorByUrl(doc, indexUrl, firstChapterUrl);
  if (!firstHit) {
    return {
      found: false,
      strategy: 'seed-not-in-index',
      chapters: [],
      selector: '',
      container: null,
      confidence: 'none',
      sampleTitles: []
    };
  }

  const firstTpl = computeUrlTemplate(firstHit.url);
  const secondHit = secondChapterUrl ? findAnchorByUrl(doc, indexUrl, secondChapterUrl) : null;

  // Two-anchor LCA refinement: exact structural + URL intersection
  if (secondHit && secondHit.el !== firstHit.el) {
    const secondTpl = computeUrlTemplate(secondHit.url);
    const lca = findLowestCommonAncestor(firstHit.el, secondHit.el);
    if (lca && lca !== doc.documentElement) {
      const sig1 = computeRelativeDomSignature(firstHit.el, lca);
      const sig2 = computeRelativeDomSignature(secondHit.el, lca);
      const { matched } = collectSeedMatchedLinks(lca, indexUrl, {
        origin: firstTpl.origin,
        depth: firstTpl.depth,
        templates: [firstTpl.template, secondTpl.template].filter(Boolean),
        dirs: [firstTpl.dirPrefix, secondTpl.dirPrefix].filter(Boolean),
        signatures: [sig1, sig2]
      });
      if (matched.length >= 2) {
        const cleanChapters = ensureAscendingChapterOrder(
          matched.map(({ el: _el, ...rest }) => rest),
          false
        );
        const selector = buildReadableSelector(lca, doc, 'a[href]');
        return {
          found: true,
          strategy: 'seed-lca',
          chapters: cleanChapters,
          selector,
          container: lca,
          confidence: 'high',
          sampleTitles: cleanChapters.slice(0, 3).map((c) => c.displayTitle)
        };
      }
    }
  }

  // Single-anchor upward walk: find tightest repeating ancestor preserving matching URL/DOM structure
  let cur = firstHit.el.parentElement;
  let best = null;
  for (let depth = 0; depth < 6 && cur && cur !== doc.documentElement; depth++) {
    const sig = computeRelativeDomSignature(firstHit.el, cur);
    const { matched, totalSameOrigin } = collectSeedMatchedLinks(cur, indexUrl, {
      origin: firstTpl.origin,
      depth: firstTpl.depth,
      templates: [firstTpl.template],
      dirs: [firstTpl.dirPrefix],
      signatures: [sig]
    });

    if (matched.length >= 2) {
      const purity = totalSameOrigin > 0 ? matched.length / totalSameOrigin : 0;
      const isBody = cur.tagName?.toLowerCase() === 'body';
      const score = matched.length * 3 + purity * 40 - depth * 4 - (isBody ? 25 : 0);
      if (
        !best ||
        (matched.length > best.matched.length * 1.25 && purity >= 0.45) ||
        (score > best.score && purity >= best.purity - 0.15)
      ) {
        best = { container: cur, matched, purity, score };
      }
      if (purity >= 0.85 && matched.length >= 5 && !isBody && depth >= 2 && best.matched.length === matched.length) {
        break;
      }
    }
    cur = cur.parentElement;
  }

  if (!best) {
    const { text, dateText } = extractLinkTextAndDate(firstHit.el);
    return {
      found: true,
      strategy: 'seed-single',
      chapters: [
        {
          url: firstHit.url,
          numText: '1',
          titleText: text || firstHit.url,
          dateText,
          displayTitle: text || firstHit.url,
          volume: inferVolumeFromAncestors(firstHit.el, firstHit.el.parentElement, text, firstHit.url),
          included: true
        }
      ],
      selector: '',
      container: firstHit.el.parentElement,
      confidence: 'ambiguous',
      sampleTitles: [text || firstHit.url]
    };
  }

  const cleanChapters = ensureAscendingChapterOrder(
    best.matched.map(({ el: _el, ...rest }) => rest),
    false
  );
  const selector = buildReadableSelector(best.container, doc, 'a[href]');
  return {
    found: true,
    strategy: 'seed-anchor',
    chapters: cleanChapters,
    selector,
    container: best.container,
    confidence: best.purity >= 0.55 ? 'high' : 'ambiguous',
    sampleTitles: cleanChapters.slice(0, 3).map((c) => c.displayTitle)
  };
}

/**
 * Opt-in numeric sequence generator: only succeeds when firstUrl and lastUrl share the exact same
 * origin, path, and query structure differing strictly by a single integer token.
 */
export function generateNumericUrlRange(firstUrl, lastUrl, maxItems = 2000) {
  const safeFirst = resolveSafeHttpUrl(firstUrl);
  const safeLast = resolveSafeHttpUrl(lastUrl);
  if (!safeFirst || !safeLast) {
    return { valid: false, reason: 'invalid_url', chapters: [] };
  }

  let u1;
  let u2;
  try {
    u1 = new URL(safeFirst);
    u2 = new URL(safeLast);
  } catch {
    return { valid: false, reason: 'invalid_url', chapters: [] };
  }
  if (u1.origin !== u2.origin) {
    return { valid: false, reason: 'origin_mismatch', chapters: [] };
  }

  const s1 = u1.toString();
  const s2 = u2.toString();
  if (s1 === s2) {
    return { valid: false, reason: 'identical_urls', chapters: [] };
  }

  const tokens1 = s1.match(/\d+|\D+/g) || [];
  const tokens2 = s2.match(/\d+|\D+/g) || [];
  if (tokens1.length !== tokens2.length) {
    return { valid: false, reason: 'pattern_mismatch', chapters: [] };
  }

  let diffIdx = -1;
  for (let i = 0; i < tokens1.length; i++) {
    if (tokens1[i] === tokens2[i]) continue;
    if (!/^\d+$/.test(tokens1[i]) || !/^\d+$/.test(tokens2[i])) {
      return { valid: false, reason: 'pattern_mismatch', chapters: [] };
    }
    if (diffIdx !== -1) {
      return { valid: false, reason: 'multiple_numbers_changed', chapters: [] };
    }
    diffIdx = i;
  }

  if (diffIdx === -1) {
    return { valid: false, reason: 'pattern_mismatch', chapters: [] };
  }

  const startRaw = tokens1[diffIdx];
  const endRaw = tokens2[diffIdx];
  const startNum = parseInt(startRaw, 10);
  const endNum = parseInt(endRaw, 10);
  const step = endNum >= startNum ? 1 : -1;
  const count = Math.abs(endNum - startNum) + 1;

  if (count < 2 || count > maxItems) {
    return { valid: false, reason: count > maxItems ? 'range_too_large' : 'pattern_mismatch', chapters: [] };
  }

  const padWidth = startRaw.length > 1 && startRaw.startsWith('0') ? startRaw.length : 0;
  const prefix = tokens1.slice(0, diffIdx).join('');
  const suffix = tokens1.slice(diffIdx + 1).join('');
  const chapters = [];

  for (let i = 0; i < count; i++) {
    const val = startNum + i * step;
    const formatted = padWidth ? String(val).padStart(padWidth, '0') : String(val);
    const url = normalizeUrl(`${prefix}${formatted}${suffix}`);
    const title = `Capítulo ${val}`;
    chapters.push({
      url,
      numText: String(val),
      titleText: title,
      dateText: '',
      displayTitle: title,
      volume: extractVolumeLabel('', title, url),
      included: true
    });
  }

  return { valid: true, count: chapters.length, chapters };
}

function cleanNonLinkRowTitle(rawText) {
  let clean = normalizeSpaces(rawText || '');
  while (TRAILING_RELATIVE_TIME_RX.test(clean)) {
    clean = clean.replace(TRAILING_RELATIVE_TIME_RX, '').trim();
  }
  return clean;
}

/**
 * Detects JS/SPA chapter rows rendered as non-link elements (e.g. <div>, <button>, <li>
 * with text like "CAP. 274", "CAP. 273", ...) that lack clickable <a href> URLs.
 */
export function detectNonLinkChapterRows(doc) {
  const empty = {
    found: false,
    container: null,
    selector: '',
    count: 0,
    minNum: null,
    maxNum: null,
    rows: [],
    sampleTitles: []
  };
  if (!doc?.querySelectorAll) return empty;
  const root = doc.querySelector('main') || doc.body;
  if (!root) return empty;

  const rawMatches = [];
  for (const el of root.querySelectorAll('button, li, [role="button"], [role="listitem"], div, tr')) {
    if (isNoiseRegion(el)) continue;
    if (el.closest('a[href]') || el.querySelector('a[href]')) continue;
    const text = getSpacedTextContent(el);
    if (!text || text.length > 140) continue;
    const cleanTitle = cleanNonLinkRowTitle(text);
    const m = cleanTitle.match(NON_LINK_CHAPTER_ROW_RX);
    if (!m) continue;
    const rawNum = m[1] || m[2] || m[3] || m[4] || m[5] || m[6] || m[7] || '';
    const num = parseFloat(rawNum);
    if (!Number.isFinite(num)) continue;
    rawMatches.push({ el, num, rawNum, title: cleanTitle || text });
  }

  if (rawMatches.length < 3) return empty;

  // Keep only tightest row nodes (discard outer containers wrapping an already-matched child row)
  const leafMatches = rawMatches.filter(
    (cand) => !rawMatches.some((other) => other !== cand && isDescendantOf(other.el, cand.el))
  );
  if (leafMatches.length < 3) return empty;

  const getDepth = (el) => {
    let d = 0;
    let c = el;
    while (c && c.parentElement && c !== doc.body) {
      d += 1;
      c = c.parentElement;
    }
    return d;
  };

  const groups = new Map();
  for (const item of leafMatches) {
    let cur = item.el.parentElement;
    for (let up = 0; up < 5 && cur && cur !== doc.body && cur !== doc.documentElement; up++) {
      if (cur === root && up > 0) break;
      if (!groups.has(cur)) {
        groups.set(cur, { depth: getDepth(cur), byNum: new Map() });
      }
      const grp = groups.get(cur);
      if (!grp.byNum.has(item.num)) {
        grp.byNum.set(item.num, { num: item.num, rawNum: item.rawNum, title: item.title });
      }
      cur = cur.parentElement;
    }
  }

  let bestContainer = null;
  let bestDepth = -1;
  let bestRows = [];
  for (const [container, grp] of groups.entries()) {
    if (grp.byNum.size > bestRows.length || (grp.byNum.size === bestRows.length && grp.depth > bestDepth)) {
      bestContainer = container;
      bestDepth = grp.depth;
      bestRows = Array.from(grp.byNum.values());
    }
  }

  if (!bestContainer || bestRows.length < 3) return empty;
  bestRows.sort((a, b) => a.num - b.num);

  return {
    found: true,
    container: bestContainer,
    selector: buildReadableSelector(bestContainer, doc),
    count: bestRows.length,
    minNum: bestRows[0].num,
    maxNum: bestRows[bestRows.length - 1].num,
    rows: bestRows,
    sampleTitles: bestRows.slice(0, 3).map((r) => r.title)
  };
}

/**
 * Combines JS non-link chapter rows detected on an index page (e.g. CAP. 274 .. CAP. 1)
 * with a user-supplied 1st-chapter reference URL to build the complete chapter list.
 */
export function inferChaptersFromNonLinkRowsAndSeed(doc, firstChapterUrl) {
  const safeFirst = resolveSafeHttpUrl(firstChapterUrl);
  if (!safeFirst) {
    return { found: false, strategy: 'invalid-seed-url', chapters: [] };
  }

  const nonLink = detectNonLinkChapterRows(doc);
  if (!nonLink.found) {
    return { found: false, strategy: 'no-nonlink-rows', chapters: [] };
  }

  let parsed;
  try {
    parsed = new URL(safeFirst);
  } catch {
    return { found: false, strategy: 'invalid-seed-url', chapters: [], nonLink };
  }

  const pathAndSearch = `${parsed.pathname}${parsed.search}`;
  const tokens = [];
  const numRx = /\d+(?:\.\d+)?/g;
  let m;
  while ((m = numRx.exec(pathAndSearch)) !== null) {
    const raw = m[0];
    const intDigits = raw.split('.')[0].length;
    if (intDigits >= 7 && nonLink.minNum < 1e6) continue;
    tokens.push({
      raw,
      num: parseFloat(raw),
      start: m.index,
      end: m.index + raw.length
    });
  }

  if (tokens.length === 0) {
    return { found: false, strategy: 'seed-url-non-numeric', chapters: [], nonLink };
  }

  const rowNums = new Set(nonLink.rows.map((r) => r.num));
  const chapterPrefixRx = /(?:cap(?:itulo)?|chapter|ch|ep(?:isodio|isode)?|parte?|read|ler|c)[-_=/]?$/i;

  const matchingTokens = tokens.filter(
    (tok) => tok.num === nonLink.minNum || tok.num === 1 || rowNums.has(tok.num)
  );
  const pool = matchingTokens.length > 0 ? matchingTokens : [tokens[tokens.length - 1]];
  let chosenTok = pool[pool.length - 1];
  for (let i = pool.length - 1; i >= 0; i--) {
    const prefix = pathAndSearch.slice(Math.max(0, pool[i].start - 16), pool[i].start);
    if (chapterPrefixRx.test(prefix)) {
      chosenTok = pool[i];
      break;
    }
  }

  const prefixStr = pathAndSearch.slice(0, chosenTok.start);
  const suffixStr = pathAndSearch.slice(chosenTok.end);
  const padWidth =
    !chosenTok.raw.includes('.') && chosenTok.raw.length > 1 && chosenTok.raw.startsWith('0')
      ? chosenTok.raw.length
      : 0;
  const formatNum = (val) => {
    const s = String(val);
    if (!padWidth || s.includes('.')) return s;
    return s.padStart(padWidth, '0');
  };
  const buildUrlFor = (val) => normalizeUrl(`${parsed.origin}${prefixStr}${formatNum(val)}${suffixStr}`);

  const rowByNum = new Map(nonLink.rows.map((r) => [r.num, r]));
  const seedNum = chosenTok.num;
  const isVirtualizedRange =
    !rowByNum.has(seedNum) &&
    nonLink.minNum > seedNum &&
    Number.isInteger(seedNum) &&
    Number.isInteger(nonLink.maxNum) &&
    nonLink.maxNum - seedNum + 1 <= 2000;

  const entries = isVirtualizedRange
    ? Array.from({ length: nonLink.maxNum - seedNum + 1 }, (_, i) => {
        const n = seedNum + i;
        const row = rowByNum.get(n);
        return { num: n, title: row ? row.title : `Capítulo ${n}` };
      })
    : nonLink.rows;

  const chapters = entries.map((entry) => {
    const url = buildUrlFor(entry.num);
    return {
      url,
      numText: String(entry.num),
      titleText: entry.title,
      dateText: '',
      displayTitle: entry.title,
      volume: extractVolumeLabel('', entry.title, url),
      included: true
    };
  });

  return {
    found: chapters.length >= 2,
    strategy: 'nonlink-rows-seed',
    chapters,
    selector: nonLink.selector,
    container: nonLink.container,
    confidence: 'high',
    sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
  };
}
