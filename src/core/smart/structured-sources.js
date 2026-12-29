/**
 * Structured chapter sources for Universal Smart Extractor:
 * hidden chapter tabs, <select> dropdowns, JSON-LD ItemList/hasPart, and RSS/Atom feeds.
 */
import { buildReadableSelector } from '../parser/selector-utils.js';
import {
  ensureAscendingChapterOrder,
  extractVolumeLabel,
  normalizeSpaces,
  resolveSafeHttpUrl
} from '../text-utils.js';
import {
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isTaxonomyUrl,
  scoreUrlTemplateCoherence
} from './url-heuristics.js';

const HIDDEN_CHAPTER_TAB_RX =
  /^(?:cap[íi]tulos|chapters?|lista\s+de\s+cap[íi]tulos|chapter\s+list|todos\s+os\s+cap[íi]tulos|ver\s+todos(?:\s+os\s+cap[íi]tulos)?|mostrar\s+todos|carregar\s+mais|show\s+all(?:\s+chapters)?|load\s+more|load\s+\d+\s+more(?:\s+chapters?)?|view\s+all|table\s+of\s+contents|sum[áa]rio|[íi]ndice|目次|目录|目錄|목차|全\d+話)(?:\s*\(\d+\))?$/i;

export function detectHiddenChapterTab(doc) {
  if (!doc?.querySelectorAll) return null;
  const candidates = doc.querySelectorAll('button, [role="tab"], a[href^="#"], a[href*="tab="], summary');
  for (const el of candidates) {
    const label = normalizeSpaces(el.textContent || el.getAttribute?.('aria-label') || '');
    if (!label || label.length > 60) continue;
    if (HIDDEN_CHAPTER_TAB_RX.test(label)) {
      const ariaSelected = el.getAttribute?.('aria-selected');
      const isExpanded = el.getAttribute?.('aria-expanded');
      if (ariaSelected === 'true' || isExpanded === 'true') continue;
      return {
        label,
        tagName: el.tagName?.toLowerCase() || 'button'
      };
    }
  }
  return null;
}

export function extractRssFeedLinks(doc, baseUrl) {
  if (!doc?.querySelectorAll || !baseUrl) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    return [];
  }
  const seen = new Set();
  const feeds = [];
  for (const link of doc.querySelectorAll('link[rel="alternate"][href]')) {
    const type = String(link.getAttribute('type') || '').toLowerCase();
    if (!type.includes('rss') && !type.includes('atom')) continue;
    const absUrl = resolveSafeHttpUrl(link.getAttribute('href'), baseUrl);
    if (!absUrl || seen.has(absUrl)) continue;
    try {
      if (new URL(absUrl).origin !== baseOrigin) continue;
    } catch {
      continue;
    }
    seen.add(absUrl);
    feeds.push({
      url: absUrl,
      title: normalizeSpaces(link.getAttribute('title') || 'RSS/Atom Feed'),
      type
    });
  }
  return feeds;
}

export function parseRssAtomFeed(xmlText, feedUrl, indexUrl = '') {
  if (!xmlText || typeof xmlText !== 'string') {
    return { chapters: [], matchesCurrentPath: false, feedTitle: '' };
  }
  let baseOrigin;
  let indexPrefix;
  try {
    const parsedBase = new URL(indexUrl || feedUrl);
    baseOrigin = parsedBase.origin;
    const segs = parsedBase.pathname.split('/').filter(Boolean);
    indexPrefix = segs.length > 0 ? `/${segs[0].toLowerCase()}/` : '/';
  } catch {
    return { chapters: [], matchesCurrentPath: false, feedTitle: '' };
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.querySelector('parsererror')) {
    return { chapters: [], matchesCurrentPath: false, feedTitle: '' };
  }

  const feedTitle = normalizeSpaces(
    xmlDoc.querySelector('channel > title, feed > title')?.textContent || ''
  );
  const items = Array.from(xmlDoc.querySelectorAll('item, entry'));
  const seen = new Set();
  const chapters = [];
  let pathMatches = 0;

  for (const item of items) {
    const title = normalizeSpaces(item.querySelector('title')?.textContent || '');
    const linkEl = item.querySelector('link[href]') || item.querySelector('link');
    const rawHref = (linkEl?.getAttribute?.('href') || linkEl?.textContent || '').trim();
    const absUrl = resolveSafeHttpUrl(rawHref, feedUrl);
    if (!absUrl || seen.has(absUrl)) continue;
    let pathname = '';
    try {
      const u = new URL(absUrl);
      if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      pathname = (u.pathname || '').toLowerCase();
    } catch {
      continue;
    }
    seen.add(absUrl);
    if (indexPrefix === '/' || pathname.startsWith(indexPrefix)) {
      pathMatches += 1;
    }
    const dateRaw = normalizeSpaces(
      item.querySelector('pubDate, published, updated')?.textContent || ''
    );
    chapters.push({
      url: absUrl,
      numText: '',
      titleText: title || absUrl,
      dateText: dateRaw.slice(0, 16),
      displayTitle: title || absUrl,
      volume: extractVolumeLabel('', title, absUrl),
      included: true
    });
  }

  // RSS/Atom feeds are usually newest-first; normalize to ascending reading order
  const ordered = ensureAscendingChapterOrder(chapters.reverse(), false);
  const matchesCurrentPath =
    ordered.length > 0 && (indexPrefix === '/' || pathMatches / ordered.length >= 0.5);

  return { chapters: ordered, matchesCurrentPath, feedTitle };
}

export function extractSelectChapters(doc, targetUrl) {
  if (!doc?.querySelectorAll || !targetUrl) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    return [];
  }

  const candidates = [];
  for (const select of doc.querySelectorAll('select')) {
    const options = Array.from(select.querySelectorAll('option[value]'));
    if (options.length < 3) continue;
    const seen = new Set();
    const links = [];

    for (const opt of options) {
      const val = (opt.getAttribute('value') || '').trim();
      if (!val || val === '#' || !/^(?:https?:\/\/|\/|\.{1,2}\/)/i.test(val)) continue;
      const absUrl = resolveSafeHttpUrl(val, targetUrl);
      if (!absUrl || seen.has(absUrl)) continue;
      try {
        const u = new URL(absUrl);
        if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      } catch {
        continue;
      }
      const text = normalizeSpaces(opt.textContent) || absUrl;
      if (text.length > 180) continue;
      seen.add(absUrl);
      links.push({ url: absUrl, text, dateText: '', el: opt });
    }

    if (links.length < 3) continue;
    if (isMenuLikeLinkCluster(links) || isGenreOrTagCluster(links)) continue;

    const coherence = scoreUrlTemplateCoherence(links.map((l) => l.url));
    if (coherence.coherence < 0.5 && coherence.dirCoherence < 0.6) continue;

    const chapters = ensureAscendingChapterOrder(
      links.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: '',
        displayTitle: l.text,
        volume: extractVolumeLabel('', l.text, l.url),
        included: true
      })),
      false
    );

    const score = 45 + Math.min(80, chapters.length * 2) + coherence.coherence * 25;
    candidates.push({
      id: `select_${candidates.length + 1}`,
      source: 'select',
      label: buildReadableSelector(select, doc) || 'select',
      selector: '',
      container: select,
      chapters,
      score,
      coherence: coherence.coherence,
      isExplicit: false,
      sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

export function extractJsonLdItemList(doc, targetUrl) {
  if (!doc?.querySelectorAll || !targetUrl) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    return [];
  }

  const seen = new Set();
  const chapters = [];

  const collectFromNode = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collectFromNode(item);
      return;
    }
    if (Array.isArray(node['@graph'])) {
      collectFromNode(node['@graph']);
    }

    const typeStr = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');
    const listItems =
      /ItemList/i.test(typeStr) && Array.isArray(node.itemListElement)
        ? node.itemListElement
        : Array.isArray(node.hasPart)
          ? node.hasPart
          : [];

    for (const entry of listItems) {
      const target = entry?.item && typeof entry.item === 'object' ? entry.item : entry;
      const rawUrl = typeof target === 'string' ? target : target?.url || target?.['@id'] || entry?.url || '';
      const absUrl = resolveSafeHttpUrl(rawUrl, targetUrl);
      if (!absUrl || seen.has(absUrl)) continue;
      try {
        const u = new URL(absUrl);
        if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      } catch {
        continue;
      }
      const title = normalizeSpaces(
        (typeof target === 'object' ? target?.name || target?.headline : '') || entry?.name || ''
      );
      seen.add(absUrl);
      chapters.push({
        url: absUrl,
        numText: '',
        titleText: title || absUrl,
        dateText: '',
        displayTitle: title || absUrl,
        volume: extractVolumeLabel('', title, absUrl),
        included: true
      });
    }
  };

  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = (script.textContent || '').trim();
    if (!raw) continue;
    try {
      collectFromNode(JSON.parse(raw));
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  if (chapters.length < 2 || isMenuLikeLinkCluster(chapters) || isGenreOrTagCluster(chapters)) return [];
  const coherence = scoreUrlTemplateCoherence(chapters.map((c) => c.url));
  const ordered = ensureAscendingChapterOrder(chapters, false);
  return [
    {
      id: 'jsonld_1',
      source: 'jsonld',
      label: 'JSON-LD ItemList',
      selector: '',
      container: null,
      chapters: ordered,
      score: 50 + Math.min(70, ordered.length * 2) + coherence.coherence * 20,
      coherence: coherence.coherence,
      isExplicit: false,
      sampleTitles: ordered.slice(0, 3).map((c) => c.displayTitle)
    }
  ];
}
