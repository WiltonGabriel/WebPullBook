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
 * Dedicated adapter for Faloo (`b.faloo.com`) Chinese serialized novels (free public chapters only).
 */
export class FalooParser extends BaseParser {
  constructor() {
    super({
      id: 'faloo',
      name: 'Faloo',
      maxIndexPages: 20
    });
  }

  matchScore(doc, url = '') {
    let score = 0;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (/(?:^|\.)faloo\.com$/i.test(host)) score += 25;
    } catch {
      // ignore invalid URL
    }
    if (doc.querySelector('h1#novelName') && doc.querySelector('.DivTable')) score += 55;
    if (doc.querySelector('.noveContent.readline, .noveContent')) score += 55;
    return Math.min(100, score);
  }

  findNextPageUrl() {
    return null;
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = { language: 'zh' };
    const title = extractCleanHeadingText(doc.querySelector('h1#novelName'));
    if (title) out.title = title;

    const author = normalizeAuthorName(
      normalizeSpaces(doc.querySelector('.T-L-O-Z-Box1_1 a, a.colorQianHui')?.textContent || '')
    );
    if (author) out.author = author;

    const coverEl = doc.querySelector('img.imgcss');
    const coverSrc = coverEl?.getAttribute('src') || coverEl?.getAttribute('data-src') || '';
    const safeCover = resolveSafeHttpUrl(coverSrc, targetUrl);
    if (safeCover) {
      out.coverUrl = safeCover;
      out.coverThumbUrl = safeCover;
    }

    const syn = extractCleanSynopsis(doc.querySelector('.T-L-T-Content .T-L-T-C-Box1'));
    if (syn) out.synopsis = syn;

    const genres = [];
    const seenGenres = new Set();
    for (const a of doc.querySelectorAll('.T-R-T-Box2 a, .T-R-T-B2-Box1 a')) {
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
    const tables = Array.from(doc.querySelectorAll('.DivTable'));
    if (tables.length === 0) return [];
    const chapters = [];
    const seen = new Set();

    for (const table of tables) {
      // Skip VIP paywalled sections completely
      let prev = table.previousElementSibling;
      let volHeading = '';
      let isVip = false;
      for (let steps = 0; prev && steps < 4; steps++) {
        if (prev.matches?.('.DivVip, .viph2') || /VIP章节/i.test(prev.textContent || '')) {
          isVip = true;
          break;
        }
        const h3 = prev.matches?.('.C-Fo-Z-ML-TitleBox') ? prev.querySelector('h3') : prev.querySelector?.('.C-Fo-Z-ML-TitleBox h3');
        if (h3) {
          volHeading = normalizeSpaces(h3.textContent || '');
          break;
        }
        prev = prev.previousElementSibling;
      }
      if (isVip) continue;
      const volLabel = volHeading && !/作品相关/.test(volHeading) ? extractVolumeLabel(volHeading, '', '') : 'Volume 01';

      // Collect ONLY free public chapter cells (.DivTd3), never VIP (.DivTd) or volume header links
      for (const a of table.querySelectorAll('.DivTr .DivTd3 a[href]')) {
        const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
        if (!abs) continue;
        const norm = normalizeUrl(abs);
        if (seen.has(norm)) continue;
        seen.add(norm);
        const titleText = normalizeSpaces(a.textContent || '') || norm;
        chapters.push({
          url: norm,
          numText: '',
          titleText,
          dateText: '',
          displayTitle: titleText,
          volume: volLabel,
          included: true
        });
      }
    }

    return ensureAscendingChapterOrder(chapters, false);
  }

  extractChapterHeading(doc, chapter) {
    const title = extractCleanHeadingText(doc.querySelector('.c_l_title h1'));
    return {
      chapterTitle: title || chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  findChapterContentRoot(doc) {
    return doc.querySelector('.noveContent.readline, .noveContent');
  }
}

export const falooParser = new FalooParser();
