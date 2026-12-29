import {
  BaseParser,
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../core/parser-engine.js';
import { extractCleanHeadingText } from '../core/parser/metadata-extractor.js';

/**
 * Dedicated adapter for WEBTOON (`webtoons.com`) vertical comic episodes.
 */
export class WebtoonsParser extends BaseParser {
  constructor() {
    super({
      id: 'webtoons',
      name: 'WEBTOON',
      maxIndexPages: 100
    });
  }

  matchScore(doc, url = '') {
    let score = 0;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (/(?:^|\.)webtoons\.com$/i.test(host)) score += 25;
    } catch {
      // ignore invalid URL
    }
    if (doc.querySelector('ul#_listUl li._episodeItem')) score += 60;
    if (doc.querySelector('#_imageList.viewer_img, #_imageList')) score += 60;
    return Math.min(100, score);
  }

  findNextPageUrl(doc, currentUrl) {
    const pag = doc.querySelector('.paginate');
    if (!pag) return null;
    const nextEl = pag.querySelector('a.pg_next[href]:not(.off)');
    if (nextEl) {
      const abs = resolveSafeHttpUrl(nextEl.getAttribute('href'), currentUrl);
      if (abs && normalizeUrl(abs) !== normalizeUrl(currentUrl)) {
        return normalizeUrl(abs);
      }
    }
    try {
      const curU = new URL(currentUrl);
      const curPage = parseInt(curU.searchParams.get('page') || '1', 10);
      for (const a of pag.querySelectorAll('a.pg_page[href], a[href*="page="]')) {
        const abs = resolveSafeHttpUrl(a.getAttribute('href'), currentUrl);
        if (!abs) continue;
        const candU = new URL(abs);
        if (candU.origin !== curU.origin) continue;
        const candPage = parseInt(candU.searchParams.get('page') || '0', 10);
        if (candPage === curPage + 1) return normalizeUrl(abs);
      }
    } catch {
      return null;
    }
    return null;
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = {};
    const title = extractCleanHeadingText(doc.querySelector('.info h1.subj, h1.subj'));
    if (title) out.title = title;

    const author = normalizeSpaces(doc.querySelector('.info .author_area, .author_area')?.textContent || '');
    if (author) out.author = author;

    const genre = normalizeSpaces(doc.querySelector('h2.genre, .info .genre')?.textContent || '');
    if (genre) out.genres = [genre];

    const syn = extractCleanSynopsis(doc.querySelector('p.summary, .aside.detail p.summary'));
    if (syn) out.synopsis = syn;

    const ogCover = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const safeCover = resolveSafeHttpUrl(ogCover, targetUrl);
    if (safeCover) {
      out.coverUrl = safeCover;
      out.coverThumbUrl = safeCover;
    }
    return out;
  }

  collectChapterNodes(doc, targetUrl, _options, context = {}) {
    const list = doc.querySelector('ul#_listUl');
    if (!list) return [];
    const chapters = [];
    const seen = new Set();

    for (const li of list.querySelectorAll('li._episodeItem')) {
      const a = li.querySelector('a.detail_list_link[href], a[href]');
      if (!a) continue;
      const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
      if (!abs) continue;
      const norm = normalizeUrl(abs);
      if (seen.has(norm)) continue;
      seen.add(norm);

      const numRaw =
        (li.getAttribute('data-episode-no') || '').trim() ||
        normalizeSpaces(a.querySelector('.tx')?.textContent || '').replace(/^#/, '');
      const titleText =
        normalizeSpaces(a.querySelector('.subj span')?.textContent || '') ||
        normalizeSpaces(a.querySelector('.subj')?.textContent || '') ||
        (numRaw ? `Episode ${numRaw}` : norm);
      const dateText = normalizeSpaces(a.querySelector('.date')?.textContent || '');

      chapters.push({
        url: norm,
        numText: numRaw,
        titleText,
        dateText,
        displayTitle: titleText,
        volume: 'Volume 01',
        included: true
      });
    }

    return ensureAscendingChapterOrder(chapters, false);
  }

  extractChapterHeading(doc, chapter) {
    const title = extractCleanHeadingText(doc.querySelector('h1.subj_episode'));
    return {
      chapterTitle: title || chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  findChapterContentRoot(doc) {
    return doc.querySelector('#_imageList');
  }
}

export const webtoonsParser = new WebtoonsParser();
