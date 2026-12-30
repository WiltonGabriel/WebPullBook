import {
  BaseParser,
  extractCleanSynopsis,
  extractVolumeLabel,
  normalizeAuthorName,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../core/parser-engine.js';
import { extractCleanHeadingText } from '../core/parser/metadata-extractor.js';

/**
 * Dedicated adapter for AlphaPolis (`alphapolis.co.jp`) web novels (free public episodes only).
 */
export class AlphaPolisParser extends BaseParser {
  constructor() {
    super({
      id: 'alphapolis',
      name: 'AlphaPolis',
      maxIndexPages: 20
    });
  }

  getIndexWaitSelector() {
    return '.p-table-of-contents__episodes a.p-table-of-contents__episode-link';
  }

  getChapterWaitSelector() {
    return '#novelBody p, #novelBody br';
  }

  requiresTabForChapters() {
    return true;
  }

  matchScore(doc, url = '') {
    let score = 0;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (/(?:^|\.)alphapolis\.co\.jp$/i.test(host)) score += 25;
    } catch {
      // ignore invalid URL
    }
    if (doc.querySelector('.p-table-of-contents__episodes')) score += 55;
    if (doc.querySelector('#novelBody.p-novel-episode__text, #novelBody')) score += 55;
    return Math.min(100, score);
  }

  findNextPageUrl() {
    return null;
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = { language: 'ja' };
    const title = extractCleanHeadingText(doc.querySelector('h1.p-content-info__title'));
    if (title) out.title = title;

    const author = normalizeAuthorName(normalizeSpaces(doc.querySelector('a.p-content-info__author')?.textContent || ''));
    if (author) out.author = author;

    const coverEl = doc.querySelector('.c-content-cover img');
    const coverSrc = coverEl?.getAttribute('src') || coverEl?.getAttribute('data-src') || '';
    const safeCover = resolveSafeHttpUrl(coverSrc, targetUrl);
    if (safeCover) {
      out.coverUrl = safeCover;
      out.coverThumbUrl = safeCover;
    }

    const syn = extractCleanSynopsis(doc.querySelector('.p-content-info__abstract'));
    if (syn) out.synopsis = syn;

    const genres = [];
    const seenGenres = new Set();
    for (const a of doc.querySelectorAll('.c-category-rank__name a, .p-content-info__tags a')) {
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
    const root = doc.querySelector('.p-table-of-contents__episodes');
    if (!root) return [];
    const chapters = [];
    const seen = new Set();
    let currentVol = 'Volume 01';

    const visit = (node) => {
      for (const child of node.children || []) {
        // Skip rental/paywalled volume panels completely
        if (
          child.classList?.contains('p-table-of-contents__rental') ||
          child.classList?.contains('p-table-of-contents__chapter-rental')
        ) {
          continue;
        }
        if (child.classList?.contains('p-table-of-contents__chapter')) {
          const volRaw = normalizeSpaces(child.textContent || '');
          if (volRaw) currentVol = extractVolumeLabel(volRaw, '', '');
          continue;
        }
        const link = child.matches?.('a.p-table-of-contents__episode-link[href]') ? child : null;
        if (link) {
          if (link.closest('.p-table-of-contents__rental')) continue;
          const abs = resolveSafeHttpUrl(link.getAttribute('href'), targetUrl);
          if (!abs) continue;
          const norm = normalizeUrl(abs);
          if (seen.has(norm)) continue;
          seen.add(norm);
          const titleText =
            normalizeSpaces(link.querySelector('.p-table-of-contents__episode-title')?.textContent || '') ||
            normalizeSpaces(link.textContent || '') ||
            norm;
          const dateText = normalizeSpaces(
            link.querySelector('.p-table-of-contents__episode-uptime')?.textContent || ''
          );
          chapters.push({
            url: norm,
            numText: '',
            titleText,
            dateText,
            displayTitle: titleText,
            volume: currentVol,
            included: true
          });
        } else if (child.querySelector?.('a.p-table-of-contents__episode-link[href]')) {
          visit(child);
        }
      }
    };
    visit(root);
    return chapters;
  }

  extractChapterHeading(doc, chapter) {
    const title = extractCleanHeadingText(doc.querySelector('h2.p-novel-episode__episode-title'));
    return {
      chapterTitle: title || chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  findChapterContentRoot(doc) {
    const body = doc.querySelector('#novelBody');
    if (!body) return null;
    if (body.querySelector('.g-recaptcha')) return null;
    const clone = body.cloneNode(true);
    for (const bad of clone.querySelectorAll('script, style, noscript')) {
      bad.remove();
    }
    if (normalizeSpaces(clone.textContent || '').length < 40) return null;
    return body;
  }
}

export const alphaPolisParser = new AlphaPolisParser();
