import {
  BaseParser,
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  extractVolumeLabel,
  normalizeAuthorName,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../core/parser-engine.js';
import { extractCleanHeadingText } from '../core/parser/metadata-extractor.js';

/**
 * Dedicated adapter for Wuxiaworld (`wuxiaworld.com`) — GitHub Issue #6.
 * Renders via browser tab for SPA hydration and cleanly skips locked Karma/Wait-to-Unlock chapters.
 */
export class WuxiaworldParser extends BaseParser {
  constructor() {
    super({
      id: 'wuxiaworld',
      name: 'Wuxiaworld',
      maxIndexPages: 20
    });
  }

  getIndexWaitSelector() {
    return 'a[href^="/novel/"]';
  }

  getChapterWaitSelector() {
    return '.chapter-content p';
  }

  requiresTabForChapters() {
    return true;
  }

  matchScore(doc, url = '') {
    let score = 0;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (/(?:^|\.)wuxiaworld\.com$/i.test(host)) score += 25;
    } catch {
      // ignore invalid URL
    }
    if (doc.querySelector('.chapter-content .chapter-term')) score += 55;
    if (doc.querySelector('svg[data-testid="karma-icon"]')) score += 35;
    if (doc.querySelector('a[href*="/novels/?genre="]')) score += 30;
    return Math.min(100, score);
  }

  findNextPageUrl() {
    return null;
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = {};
    const title = extractCleanHeadingText(doc.querySelector('main h1, h1'));
    if (title) out.title = title;

    for (const el of doc.querySelectorAll('div, p, span')) {
      const txt = normalizeSpaces(el.textContent || '');
      if (
        /^Author\s*:\s*\S+/i.test(txt) &&
        !/Translator\s*:/i.test(txt) &&
        txt.length <= 80 &&
        el.children.length <= 2
      ) {
        const cleaned = txt.replace(/^Author\s*:\s*/i, '').replace(/\s*\([^)]*[\u3040-\u9fff][^)]*\)\s*/g, ' ');
        const author = normalizeAuthorName(cleaned);
        if (author) {
          out.author = author;
          break;
        }
      }
    }

    const coverEl = doc.querySelector('img[src*="/images/covers/"], main img');
    const coverSrc = coverEl?.getAttribute('src') || '';
    const safeCover = resolveSafeHttpUrl(coverSrc, targetUrl);
    if (safeCover) {
      out.coverUrl = safeCover;
      out.coverThumbUrl = safeCover;
    }

    const syn =
      extractCleanSynopsis(doc.querySelector('[class*="synopsis" i], [data-testid*="synopsis"]')) ||
      normalizeSpaces(doc.querySelector('meta[name="description"]')?.getAttribute('content') || '');
    if (syn) out.synopsis = syn;

    const genres = [];
    const seenGenres = new Set();
    for (const a of doc.querySelectorAll('a[href*="/novels/?genre="]')) {
      const g = normalizeSpaces(a.textContent || '');
      if (g && !seenGenres.has(g)) {
        seenGenres.add(g);
        genres.push(g);
      }
    }
    if (genres.length > 0) out.genres = genres;
    return out;
  }

  collectChapterNodes(doc, targetUrl) {
    let basePath = '';
    try {
      basePath = new URL(targetUrl).pathname.replace(/\/+$/, '').toLowerCase();
    } catch {
      return [];
    }
    const chapters = [];
    const seen = new Set();

    for (const a of doc.querySelectorAll('a[href^="/novel/"]')) {
      const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
      if (!abs) continue;
      let u;
      try {
        u = new URL(abs);
      } catch {
        continue;
      }
      const chPath = u.pathname.replace(/\/+$/, '').toLowerCase();
      if (!basePath || chPath === basePath || !chPath.startsWith(`${basePath}/`)) continue;

      // Skip locked Karma / Wait-to-Unlock chapters cleanly
      const row = a.closest('div.border-b, li, [role="listitem"]') || a;
      if (
        row.querySelector('svg[data-testid="karma-icon"], [title="wait"], [aria-label*="locked" i]')
      ) {
        continue;
      }

      const norm = normalizeUrl(abs);
      if (seen.has(norm)) continue;
      seen.add(norm);

      const titleText = normalizeSpaces(a.textContent || '') || norm;
      const acc = a.closest('.MuiAccordion-root');
      const volRaw = normalizeSpaces(acc?.querySelector('.MuiAccordionSummary-content')?.textContent || '');
      const volume = volRaw ? extractVolumeLabel(volRaw, '', norm) : extractVolumeLabel('', titleText, norm);

      chapters.push({
        url: norm,
        numText: '',
        titleText,
        dateText: '',
        displayTitle: titleText,
        volume,
        included: true
      });
    }

    return ensureAscendingChapterOrder(chapters, false);
  }

  extractChapterHeading(doc, chapter) {
    const title = extractCleanHeadingText(doc.querySelector('main h4, article h4, h1'));
    return {
      chapterTitle: title || chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  findChapterContentRoot(doc) {
    const root = doc.querySelector('.chapter-content');
    if (!root) return null;
    const clone = root.cloneNode(true);
    for (const badge of clone.querySelectorAll('span[aria-hidden="true"], .MuiBadge-root')) {
      badge.remove();
    }
    return clone;
  }
}

export const wuxiaworldParser = new WuxiaworldParser();
