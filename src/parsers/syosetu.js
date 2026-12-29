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
 * Dedicated adapter for Syosetu (`ncode.syosetu.com`) serialized web novels.
 */
export class SyosetuParser extends BaseParser {
  constructor() {
    super({
      id: 'syosetu',
      name: 'Syosetu',
      maxIndexPages: 100
    });
  }

  matchScore(doc, url = '') {
    let score = 0;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (/(?:^|\.)syosetu\.com$/i.test(host)) score += 25;
    } catch {
      // ignore invalid URL
    }
    if (doc.querySelector('.p-eplist a.p-eplist__subtitle')) score += 55;
    if (doc.querySelector('.p-novel__body .p-novel__text')) score += 55;
    if (doc.querySelector('.c-pager__item--next')) score += 15;
    return Math.min(100, score);
  }

  findNextPageUrl(doc, currentUrl) {
    const nextEl = doc.querySelector('a.c-pager__item--next[href]');
    const abs = resolveSafeHttpUrl(nextEl?.getAttribute('href'), currentUrl);
    if (!abs) return null;
    try {
      if (new URL(abs).origin !== new URL(currentUrl).origin) return null;
      const norm = normalizeUrl(abs);
      return norm !== normalizeUrl(currentUrl) ? norm : null;
    } catch {
      return null;
    }
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = { language: 'ja' };
    const title = extractCleanHeadingText(doc.querySelector('h1.p-novel__title'));
    if (title) out.title = title;

    const authorEl = doc.querySelector('.p-novel__author a, .p-novel__author');
    const rawAuthor = normalizeSpaces(authorEl?.textContent || '').replace(/^作者\s*[:：]\s*/, '');
    const author = normalizeAuthorName(rawAuthor);
    if (author) out.author = author;

    const syn = extractCleanSynopsis(doc.querySelector('#novel_ex.p-novel__summary, #novel_ex'));
    if (syn) out.synopsis = syn;

    const ogCover = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const safeCover = resolveSafeHttpUrl(ogCover, targetUrl);
    if (safeCover) {
      out.coverUrl = safeCover;
      out.coverThumbUrl = safeCover;
    }
    return out;
  }

  collectChapterNodes(doc, targetUrl) {
    const container = doc.querySelector('.p-eplist');
    if (!container) return [];
    const chapters = [];
    const seen = new Set();
    let currentVol = 'Volume 01';

    for (const child of container.children || []) {
      if (child.classList?.contains('p-eplist__chapter-title')) {
        const volRaw = normalizeSpaces(child.textContent || '');
        if (volRaw) currentVol = extractVolumeLabel(volRaw, '', '');
        continue;
      }
      const link = child.matches?.('a.p-eplist__subtitle[href]')
        ? child
        : child.querySelector?.('a.p-eplist__subtitle[href]');
      if (!link) continue;
      const abs = resolveSafeHttpUrl(link.getAttribute('href'), targetUrl);
      if (!abs) continue;
      const norm = normalizeUrl(abs);
      if (seen.has(norm)) continue;
      seen.add(norm);

      const titleText = normalizeSpaces(link.textContent || '') || norm;
      const dateRaw = normalizeSpaces(child.querySelector?.('.p-eplist__update')?.textContent || '');
      const dateText = dateRaw.match(/\d{4}\/\d{2}\/\d{2}/)?.[0] || dateRaw.slice(0, 16);

      chapters.push({
        url: norm,
        numText: '',
        titleText,
        dateText,
        displayTitle: titleText,
        volume: currentVol,
        included: true
      });
    }
    return chapters;
  }

  extractChapterHeading(doc, chapter) {
    const title = extractCleanHeadingText(doc.querySelector('h1.p-novel__title'));
    return {
      chapterTitle: title || chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  findChapterContentRoot(doc) {
    const body = doc.querySelector('.p-novel__body');
    if (!body) return null;
    const mainBlocks = Array.from(
      body.querySelectorAll('.p-novel__text:not(.p-novel__text--preface):not(.p-novel__text--afterword)')
    );
    const chosen = mainBlocks.length > 0 ? mainBlocks : Array.from(body.querySelectorAll('.p-novel__text'));
    if (chosen.length === 1) return chosen[0];
    if (chosen.length > 1) {
      const wrapper = doc.createElement('div');
      wrapper.className = 'wpb-syosetu-body';
      for (const blk of chosen) {
        wrapper.appendChild(blk.cloneNode(true));
      }
      return wrapper;
    }
    return body;
  }
}

export const syosetuParser = new SyosetuParser();
