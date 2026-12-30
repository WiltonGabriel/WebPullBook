/**
 * Ranked chapter-list candidate discovery across explicit containers, DOM link clusters,
 * CTA auto-seeding, structured sources (<select>/JSON-LD), and documentation sidebars.
 */
import { isSecondaryActionUrl } from '../parser/declarative-rule.js';
import { isDescendantOf } from '../parser/parser-helpers.js';
import { buildReadableSelector } from '../parser/selector-utils.js';
import {
  ensureAscendingChapterOrder,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../text-utils.js';
import {
  CHAPTER_HINT_RX,
  CTA_TEXT_RX,
  EXCLUDED_CONTAINER_NO_NAV_ASIDE_SELECTOR,
  EXCLUDED_CONTAINER_SELECTOR,
  URL_HINT_RX,
  extractLinkTextAndDate,
  getSpacedTextContent,
  inferVolumeFromAncestors,
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isNoiseRegion,
  isRelatedSeriesCardCluster,
  isTaxonomyUrl,
  scoreUrlTemplateCoherence
} from './url-heuristics.js';
import {
  detectHiddenChapterTab,
  extractJsonLdItemList,
  extractRssFeedLinks,
  extractSelectChapters
} from './structured-sources.js';
import { inferChaptersFromSeed } from './seed-inference.js';

function extractSameOriginLinksFrom(container, targetUrl, baseOrigin, { ignoreNavAside = false } = {}) {
  const links = [];
  const seen = new Set();
  const excludeSel = ignoreNavAside
    ? EXCLUDED_CONTAINER_NO_NAV_ASIDE_SELECTOR
    : EXCLUDED_CONTAINER_SELECTOR;

  for (const a of container.querySelectorAll('a[href]')) {
    if (isNoiseRegion(a, excludeSel)) continue;
    const relTokens = String(a.getAttribute('rel') || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (relTokens.includes('tag')) continue;
    const absUrl = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
    if (!absUrl) continue;

    try {
      const u = new URL(absUrl);
      if (u.origin !== baseOrigin) continue;
      if (isTaxonomyUrl(u)) continue;
    } catch {
      continue;
    }
    const normAbs = normalizeUrl(absUrl);
    if (!normAbs || normAbs === normalizeUrl(targetUrl) || seen.has(normAbs)) continue;
    if (isSecondaryActionUrl(normAbs)) continue;

    const { text, dateText } = extractLinkTextAndDate(a);
    const spacedText = getSpacedTextContent(a);
    if (!text || text.length > 180 || CTA_TEXT_RX.test(text) || CTA_TEXT_RX.test(spacedText)) continue;

    seen.add(normAbs);
    links.push({ url: normAbs, text, dateText, el: a });
  }
  return links;
}

function findAutoSeedCtaUrl(doc, targetUrl, baseOrigin) {
  if (!doc?.querySelectorAll) return '';
  for (const a of doc.querySelectorAll('a[href]')) {
    if (a.closest('#comments, .comments, footer')) continue;
    const text = normalizeSpaces(a.textContent);
    const spaced = getSpacedTextContent(a);
    if (!CTA_TEXT_RX.test(text) && !CTA_TEXT_RX.test(spaced)) continue;
    const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
    if (!abs) continue;
    try {
      const u = new URL(abs);
      if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      const norm = normalizeUrl(abs);
      if (norm && norm !== normalizeUrl(targetUrl)) return norm;
    } catch {
      // ignore
    }
  }
  return '';
}

function scoreMainListCandidate(container, targetUrl, baseOrigin, context = {}) {
  if (isNoiseRegion(container)) return { score: -999, links: [], coherence: 0, hasChapterSignals: false };
  const links = extractSameOriginLinksFrom(container, targetUrl, baseOrigin);
  if (links.length === 0) return { score: -1, links, coherence: 0, hasChapterSignals: false };
  if (isMenuLikeLinkCluster(links)) return { score: -50, links, coherence: 0, hasChapterSignals: false };
  const isExplicitClass = container.matches('.chapter-list, .chapters, #chapter-list, .toc, [class*="chapter"], [id*="chapter"]');
  if (isGenreOrTagCluster(links, { isExplicit: isExplicitClass })) {
    return { score: -60, links, coherence: 0, hasChapterSignals: false };
  }
  if (!isExplicitClass && isRelatedSeriesCardCluster(links, targetUrl)) {
    return { score: -70, links, coherence: 0, hasChapterSignals: false };
  }

  const knownPrefixes = context?.knownPrefixes || new Set();
  let matchesKnownPrefix = false;
  let chapterHints = 0;
  let urlHints = 0;
  let numericHints = 0;
  const prefixCounts = new Map();

  for (const l of links) {
    if (CHAPTER_HINT_RX.test(l.text)) chapterHints += 1;
    if (URL_HINT_RX.test(l.url)) urlHints += 1;
    if (/[0-9０-９]+/.test(l.text)) numericHints += 1;
    try {
      const parts = new URL(l.url).pathname.split('/').filter(Boolean);
      const prefix = parts.length > 1 ? `/${parts[0]}/` : '/';
      if (knownPrefixes.has(prefix)) matchesKnownPrefix = true;
      prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
    } catch {
      // ignore
    }
  }

  if (links.length < 2 && !matchesKnownPrefix && chapterHints === 0 && urlHints === 0) {
    return { score: -1, links, coherence: 0, hasChapterSignals: false };
  }

  const tplStats = scoreUrlTemplateCoherence(links.map((l) => l.url));
  const hasChapterSignals =
    chapterHints > 0 || urlHints > 0 || numericHints > 0 || tplStats.numericShare >= 0.25 || matchesKnownPrefix || isExplicitClass;
  const maxPrefixShare = Math.max(0, ...prefixCounts.values()) / links.length;
  const rawTextLen = normalizeSpaces(container.textContent).length;
  let timeChars = 0;
  for (const t of container.querySelectorAll('time')) {
    timeChars += normalizeSpaces(t.textContent).length;
  }
  const textChars = Math.max(1, rawTextLen - timeChars);
  const linkChars = links.reduce((sum, l) => sum + l.text.length, 0);
  const linkCoverage = linkChars / textChars;

  let inlineProseLinks = 0;
  const paragraphStatsCache = new Map();
  for (const l of links) {
    const p = l.el?.closest?.('p');
    if (!p || !container.contains(p)) continue;
    let pStats = paragraphStatsCache.get(p);
    if (!pStats) {
      const pTotalLen = normalizeSpaces(p.textContent).length;
      let pLinkLen = 0;
      for (const a of p.querySelectorAll('a[href]')) {
        pLinkLen += normalizeSpaces(a.textContent).length;
      }
      pStats = { pTotalLen, pLinkLen };
      paragraphStatsCache.set(p, pStats);
    }
    if (pStats.pTotalLen >= 120 && pStats.pLinkLen / pStats.pTotalLen < 0.45) {
      inlineProseLinks += 1;
    }
  }
  const inlineProseShare = inlineProseLinks / links.length;
  if (
    !isExplicitClass &&
    inlineProseShare >= 0.45 &&
    linkCoverage < 0.3 &&
    textChars >= 1000 &&
    chapterHints / links.length < 0.25
  ) {
    return { score: -80, links, coherence: tplStats.coherence, hasChapterSignals: false };
  }

  let score = links.length * 2.5;
  score += chapterHints * 3;
  score += urlHints * 2;
  score += numericHints * 1.2;
  if (matchesKnownPrefix) score += 20;
  if (maxPrefixShare > 0.7 && links.length >= 2) score += 15;
  if (tplStats.coherence >= 0.7 && links.length >= 2) score += 18;
  else if (tplStats.coherence < 0.35 && links.length >= 4 && chapterHints === 0) score -= 18;
  if (linkCoverage > 0.45) score += 10;
  if (linkCoverage < 0.2) score -= 15;
  if (container.querySelector('form, .synopsis, .description, [data-testid*="synopsis"]')) {
    score -= 40;
  } else if (container.querySelector('h1') && !(chapterHints >= 5 && chapterHints / links.length >= 0.45)) {
    score -= 40;
  }
  if (isExplicitClass) {
    score += 30;
  }

  return { score, links, coherence: tplStats.coherence, hasChapterSignals };
}

function discoverDocsSidebarCandidates(doc, targetUrl, baseOrigin) {
  let targetSegs = [];
  try {
    targetSegs = new URL(targetUrl).pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
  } catch {
    return [];
  }
  const primaryPrefix = targetSegs.length > 0 ? `/${targetSegs[0]}/` : '';

  const sidebars = Array.from(
    doc.querySelectorAll(
      'aside, nav.sidebar, nav[aria-label*="doc" i], nav[aria-label*="sidebar" i], nav[aria-label*="toc" i], nav[aria-label*="menu" i], .docs-sidebar, .sidebar-nav, .wy-menu'
    )
  );
  const results = [];

  for (const box of sidebars) {
    if (box.closest('header, footer, #comments, .comments')) continue;
    const links = extractSameOriginLinksFrom(box, targetUrl, baseOrigin, { ignoreNavAside: true });
    if (links.length < 3 || isMenuLikeLinkCluster(links) || isGenreOrTagCluster(links, { allowShortTopics: true })) {
      continue;
    }

    const matchingPrefix = primaryPrefix
      ? links.filter((l) => {
          try {
            return new URL(l.url).pathname.toLowerCase().startsWith(primaryPrefix);
          } catch {
            return false;
          }
        })
      : [];

    const effectiveLinks = matchingPrefix.length >= 3 ? matchingPrefix : links;
    const prefixRatio = primaryPrefix ? matchingPrefix.length / links.length : 0;
    const coherence = scoreUrlTemplateCoherence(effectiveLinks.map((l) => l.url));
    const hasNestedList = Boolean(box.querySelector('ul ul, ol ol'));
    const isExplicitDocsBox = box.matches(
      'nav.sidebar, nav[aria-label*="doc" i], nav[aria-label*="toc" i], .docs-sidebar, .sidebar-nav, .wy-menu'
    );

    // Guardrail: never trust a generic sidebar unless it has strong prefix affinity or explicit multi-level docs structure
    if (prefixRatio < 0.5 && !(coherence.dirCoherence >= 0.7 && (hasNestedList || isExplicitDocsBox))) continue;

    const chapters = ensureAscendingChapterOrder(
      effectiveLinks.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: l.dateText || '',
        displayTitle: l.text,
        volume: inferVolumeFromAncestors(l.el, box, l.text, l.url),
        included: true
      })),
      false
    );

    const score =
      28 +
      Math.min(55, chapters.length * 1.8) +
      prefixRatio * 25 +
      coherence.dirCoherence * 15 +
      (hasNestedList ? 8 : 0);

    results.push({
      id: `sidebar_${results.length + 1}`,
      source: 'sidebar-docs',
      label: buildReadableSelector(box, doc, 'a[href]') || 'aside a[href]',
      selector: buildReadableSelector(box, doc, 'a[href]'),
      container: box,
      chapters,
      score,
      coherence: Math.max(coherence.coherence, coherence.dirCoherence),
      prefixRatio,
      isExplicit: false,
      sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
    });
  }

  return results.sort((a, b) => b.score - a.score);
}

function overlapRatio(chaptersA, chaptersB) {
  if (!chaptersA.length || !chaptersB.length) return 0;
  const setA = new Set(chaptersA.map((c) => normalizeUrl(c.url)));
  let shared = 0;
  for (const c of chaptersB) {
    if (setA.has(normalizeUrl(c.url))) shared += 1;
  }
  return shared / Math.min(setA.size, chaptersB.length);
}

/**
 * Discovers ranked chapter-list candidates across multiple safe strategies and classifies
 * overall confidence ('high' | 'ambiguous' | 'none') so the UI stays silent on high-confidence
 * matches and asks the user quickly when uncertain.
 */
export function discoverListCandidates(doc, targetUrl, options = {}, context = {}) {
  const hiddenTabHint = detectHiddenChapterTab(doc);
  const rssFeeds = extractRssFeedLinks(doc, targetUrl);

  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    return {
      confidence: 'none',
      candidates: [],
      bestCandidate: null,
      reason: 'invalid_url',
      hiddenTabHint,
      rssFeeds,
      autoSeedUrl: ''
    };
  }

  const autoSeedUrl = findAutoSeedCtaUrl(doc, targetUrl, baseOrigin);
  const rawCandidates = [];

  // 1. Explicit chapter list container
  const explicit = doc?.querySelector?.('.chapter-list, .chapters, #chapter-list, .toc');
  if (explicit) {
    const directLinks = extractSameOriginLinksFrom(explicit, targetUrl, baseOrigin);
    if (directLinks.length > 0 && !isMenuLikeLinkCluster(directLinks)) {
      const coherence = scoreUrlTemplateCoherence(directLinks.map((l) => l.url));
      const chapters = directLinks.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: l.dateText || '',
        displayTitle: l.text,
        volume: inferVolumeFromAncestors(l.el, explicit, l.text, l.url),
        included: true
      }));
      rawCandidates.push({
        id: 'explicit_1',
        source: 'explicit',
        label: buildReadableSelector(explicit, doc, 'a[href]'),
        selector: buildReadableSelector(explicit, doc, 'a[href]'),
        container: explicit,
        chapters: context?.pageIndex !== undefined ? chapters : ensureAscendingChapterOrder(chapters, false),
        score: 999,
        coherence: Math.max(coherence.coherence, coherence.dirCoherence),
        isExplicit: true,
        sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
      });
    }
  }

  // 2. Main content DOM cluster scoring
  const root = doc?.querySelector?.('main, article') || doc?.body;
  if (root) {
    const elements = Array.from(root.querySelectorAll('ul, ol, table, div, section'));
    const scoredDom = [];
    for (const el of elements) {
      const evaluated = scoreMainListCandidate(el, targetUrl, baseOrigin, context);
      if (evaluated.score >= 12 && evaluated.links.length > 0) {
        scoredDom.push({ ...evaluated, container: el });
      }
    }

    scoredDom.sort((a, b) => b.score - a.score);
    const keptDom = [];
    for (const item of scoredDom) {
      let replaced = false;
      for (let i = 0; i < keptDom.length; i++) {
        const existing = keptDom[i];
        if (
          isDescendantOf(item.container, existing.container) &&
          item.links.length >= Math.max(2, Math.ceil(existing.links.length * 0.85)) &&
          item.score >= existing.score * 0.8
        ) {
          keptDom[i] = item;
          replaced = true;
          break;
        }
        if (isDescendantOf(item.container, existing.container) || isDescendantOf(existing.container, item.container)) {
          replaced = true;
          break;
        }
      }
      if (!replaced) {
        keptDom.push(item);
        if (keptDom.length >= 4) break;
      }
    }

    for (let i = 0; i < keptDom.length; i++) {
      const domItem = keptDom[i];
      const chapters = domItem.links.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: l.dateText || '',
        displayTitle: l.text,
        volume: inferVolumeFromAncestors(l.el, domItem.container, l.text, l.url),
        included: true
      }));
      const ordered = context?.pageIndex !== undefined ? chapters : ensureAscendingChapterOrder(chapters, false);
      const sel = buildReadableSelector(domItem.container, doc, 'a[href]');
      rawCandidates.push({
        id: `dom_${i + 1}`,
        source: 'dom-cluster',
        label: sel || domItem.container.tagName.toLowerCase(),
        selector: sel,
        container: domItem.container,
        chapters: ordered,
        score: domItem.score,
        coherence: domItem.coherence,
        hasChapterSignals: Boolean(domItem.hasChapterSignals),
        isExplicit: false,
        sampleTitles: ordered.slice(0, 3).map((c) => c.displayTitle)
      });
    }
  }

  // 3. Auto-seed from "Start Reading" / "Começar a ler" CTA button
  if (autoSeedUrl) {
    const seedRes = inferChaptersFromSeed(doc, targetUrl, autoSeedUrl);
    if (seedRes.found && seedRes.chapters.length >= 2) {
      rawCandidates.push({
        id: 'cta_seed_1',
        source: 'cta-seed',
        label: seedRes.selector || 'Start Reading Anchor',
        selector: seedRes.selector,
        container: seedRes.container,
        chapters: seedRes.chapters,
        score: 75 + Math.min(80, seedRes.chapters.length * 2),
        coherence: 0.9,
        isExplicit: false,
        sampleTitles: seedRes.sampleTitles
      });
    }
  }

  // 4. <select> chapter dropdowns & JSON-LD ItemList
  rawCandidates.push(...extractSelectChapters(doc, targetUrl));
  rawCandidates.push(...extractJsonLdItemList(doc, targetUrl));

  // 5. Docs Sidebar fallback (<aside> / <nav>) when enabled
  if (options.smartIncludeSidebar !== false) {
    const sidebarCandidates = discoverDocsSidebarCandidates(doc, targetUrl, baseOrigin);
    const hasStrongMain = rawCandidates.some((c) => c.isExplicit || (c.score >= 55 && c.chapters.length >= 3));
    for (const sc of sidebarCandidates) {
      rawCandidates.push({
        ...sc,
        score: hasStrongMain ? Math.min(sc.score, 40) : sc.score
      });
    }
  }

  rawCandidates.sort((a, b) => b.score - a.score);
  const candidates = [];
  for (const cand of rawCandidates) {
    if (!cand.chapters || cand.chapters.length === 0) continue;
    const isDuplicate = candidates.some((kept) => overlapRatio(kept.chapters, cand.chapters) >= 0.78);
    if (!isDuplicate) {
      candidates.push(cand);
      if (candidates.length >= 4) break;
    }
  }

  // Last-resort loose chapter-hint links inside main root (low confidence)
  if (candidates.length === 0 && root) {
    const fallbackLinks = extractSameOriginLinksFrom(root, targetUrl, baseOrigin).filter(
      (l) => CHAPTER_HINT_RX.test(l.text) || URL_HINT_RX.test(l.url)
    );
    if (fallbackLinks.length > 0 && !isMenuLikeLinkCluster(fallbackLinks)) {
      const chapters = ensureAscendingChapterOrder(
        fallbackLinks.map((l) => ({
          url: l.url,
          numText: '',
          titleText: l.text,
          dateText: l.dateText || '',
          displayTitle: l.text,
          volume: inferVolumeFromAncestors(l.el, root, l.text, l.url),
          included: true
        })),
        false
      );
      const coherence = scoreUrlTemplateCoherence(chapters.map((c) => c.url));
      candidates.push({
        id: 'fallback_1',
        source: 'loose-hints',
        label: 'Links com padrão de capítulo',
        selector: '',
        container: root,
        chapters,
        score: 10,
        coherence: coherence.coherence,
        isExplicit: false,
        sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
      });
    }
  }

  const best = candidates[0] || null;
  if (!best || best.chapters.length === 0) {
    return {
      confidence: 'none',
      candidates: [],
      bestCandidate: null,
      reason: hiddenTabHint ? 'hidden_chapter_tab' : 'no_list_found',
      hiddenTabHint,
      rssFeeds,
      autoSeedUrl
    };
  }

  let confidence = 'high';
  let reason = best.source;

  if (best.isExplicit && best.chapters.length >= 2) {
    confidence = 'high';
  } else if (best.chapters.length < 2) {
    confidence = 'none';
    reason = 'single_link_only';
  } else if (
    candidates.length >= 2 &&
    candidates[1].chapters.length >= 2 &&
    candidates[1].score >= best.score * 0.6 &&
    !best.isExplicit
  ) {
    confidence = 'ambiguous';
    reason = 'multiple_candidate_lists';
  } else if (best.source === 'loose-hints') {
    confidence = 'ambiguous';
    reason = 'loose_link_hints';
  } else if (best.source === 'sidebar-docs' && (best.prefixRatio ?? 0) < 0.75) {
    confidence = 'ambiguous';
    reason = 'sidebar_weak_prefix';
  } else if (best.source === 'dom-cluster' && !best.hasChapterSignals) {
    confidence = 'ambiguous';
    reason = 'no_chapter_signals';
  } else if (best.coherence < 0.45 && best.score < 65) {
    confidence = 'ambiguous';
    reason = 'low_url_coherence';
  }

  return {
    confidence,
    candidates,
    bestCandidate: best,
    reason,
    hiddenTabHint,
    rssFeeds,
    autoSeedUrl
  };
}
