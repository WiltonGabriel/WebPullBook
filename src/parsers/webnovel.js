import {
  BaseParser,
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  extractVolumeLabel,
  fetchDocumentWithOptions,
  normalizeAuthorName,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../core/parser-engine.js';
import { extractCleanHeadingText } from '../core/parser/metadata-extractor.js';

/**
 * Dedicated adapter for WebNovel (`webnovel.com`) — GitHub Issue #8.
 * Collects free public chapters from `/book/<id>/catalog` and cleanly skips `#i-lock` paid chapters.
 */
export class WebNovelParser extends BaseParser {
  constructor() {
    super({
      id: 'webnovel',
      name: 'WebNovel',
      maxIndexPages: 20
    });
  }

  matchScore(doc, url = '') {
    let score = 0;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (/(?:^|\.)webnovel\.com$/i.test(host)) score += 25;
    } catch {
      // ignore invalid URL
    }
    if (doc.querySelector('.j_catalog_list .volume-item')) score += 60;
    if (doc.querySelector('.cha-words .cha-paragraph, .cha-words')) score += 60;
    if (doc.querySelector('a.j_show_contents') && doc.querySelector('.j_synopsis')) score += 55;
    return Math.min(100, score);
  }

  async resolveIndexDocument(inputUrl, doc, signal, options = {}) {
    const targetUrl = normalizeUrl(inputUrl);
    if (doc.querySelector('.j_catalog_list .volume-item')) {
      return { targetUrl, doc };
    }
    const catalogLink = doc.querySelector('a.j_show_contents[href]');
    let catalogUrl = resolveSafeHttpUrl(catalogLink?.getAttribute('href'), targetUrl);
    if (!catalogUrl) {
      const idMatch = targetUrl.match(/\/book\/(?:[^/?#]+_)?(\d+)(?:\/|$)/i);
      if (idMatch) {
        try {
          catalogUrl = `${new URL(targetUrl).origin}/book/${idMatch[1]}/catalog`;
        } catch {
          catalogUrl = null;
        }
      }
    }
    if (!catalogUrl || normalizeUrl(catalogUrl) === targetUrl) {
      return { targetUrl, doc };
    }
    try {
      const catalogDoc = await fetchDocumentWithOptions(catalogUrl, options, signal);
      if (catalogDoc.querySelector('.j_catalog_list .volume-item, ol.content-list a')) {
        catalogDoc._wpbBookMetaDoc = doc;
        return { targetUrl: normalizeUrl(catalogUrl), doc: catalogDoc };
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
    return { targetUrl, doc };
  }

  findNextPageUrl() {
    return null;
  }

  extractSiteMetadata(doc, targetUrl) {
    const metaDoc = doc._wpbBookMetaDoc || doc;
    const out = {};
    const title = extractCleanHeadingText(metaDoc.querySelector('h1'));
    if (title) out.title = title;

    const author = normalizeAuthorName(
      normalizeSpaces(metaDoc.querySelector('.fw700 a[href*="/profile/"], a[href*="/profile/"]')?.textContent || '')
    );
    if (author) out.author = author;

    const coverEl = metaDoc.querySelector('.g_thumb img');
    const coverSrc = coverEl?.getAttribute('data-original') || coverEl?.getAttribute('src') || '';
    const safeCover = resolveSafeHttpUrl(coverSrc, targetUrl);
    if (safeCover) {
      out.coverUrl = safeCover;
      out.coverThumbUrl = safeCover;
    }

    const syn = extractCleanSynopsis(metaDoc.querySelector('.j_synopsis'));
    if (syn) out.synopsis = syn;

    const genres = [];
    const seenGenres = new Set();
    for (const a of metaDoc.querySelectorAll('.m-tags a')) {
      const g = normalizeSpaces(a.textContent || '').replace(/^#\s*/, '');
      if (g && !seenGenres.has(g)) {
        seenGenres.add(g);
        genres.push(g);
      }
    }
    if (genres.length > 0) out.genres = genres;
    return out;
  }

  collectChapterNodes(doc, targetUrl) {
    const catalog = doc.querySelector('.j_catalog_list');
    if (!catalog) return [];
    const chapters = [];
    const seen = new Set();

    for (const vol of catalog.querySelectorAll('.volume-item')) {
      const volRaw = normalizeSpaces(vol.querySelector('h4, .volume-title, .oh')?.textContent || '');
      const volLabel = volRaw ? extractVolumeLabel(volRaw, '', '') : 'Volume 01';

      for (const a of vol.querySelectorAll('ol.content-list a[href]')) {
        // Skip locked/paid chapters cleanly (works across browser & jsdom HTML5 XMLNS parsing)
        const hasLockUse = Array.from(a.querySelectorAll('use')).some((u) =>
          /#i-lock/i.test(u.getAttribute('href') || u.getAttribute('xlink:href') || '')
        );
        const isLocked =
          hasLockUse || Boolean(a.querySelector('svg[class*="lock" i], .icon-lock'));
        if (isLocked) continue;

        const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
        if (!abs) continue;
        const norm = normalizeUrl(abs);
        if (seen.has(norm)) continue;
        seen.add(norm);

        const numText = normalizeSpaces(a.querySelector('i._num')?.textContent || '');
        const rawTitle = normalizeSpaces(a.querySelector('strong')?.textContent || '') || normalizeSpaces(a.textContent || '');
        const displayTitle =
          numText && rawTitle && !rawTitle.startsWith(numText) ? `Ch. ${numText} — ${rawTitle}` : rawTitle || norm;
        const dateText = normalizeSpaces(a.querySelector('small')?.textContent || '');

        chapters.push({
          url: norm,
          numText,
          titleText: rawTitle,
          dateText,
          displayTitle,
          volume: volLabel,
          included: true
        });
      }
    }

    return ensureAscendingChapterOrder(chapters, false);
  }

  extractChapterHeading(doc, chapter) {
    const h1 = doc.querySelector('.cha-tit h1');
    if (h1) {
      const clone = h1.cloneNode(true);
      for (const badge of clone.querySelectorAll('i.para-comment-num, .para-comment-num')) {
        badge.remove();
      }
      const clean = extractCleanHeadingText(clone);
      if (clean) return { chapterTitle: clean, subtitle: '' };
    }
    return {
      chapterTitle: chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  findChapterContentRoot(doc) {
    const words = doc.querySelector('.cha-words');
    if (!words) return null;
    const clone = words.cloneNode(true);
    for (const noise of clone.querySelectorAll('i.para-comment-num, .para-comment-num, .j_chapterLoading, .j_bottom')) {
      noise.remove();
    }
    return clone;
  }
}

export const webNovelParser = new WebNovelParser();
