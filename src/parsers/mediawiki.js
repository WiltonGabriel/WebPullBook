import {
  BaseParser,
  extractUniqueTexts,
  extractVolumeLabel,
  isTaxonomyUrl,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl,
  toHighResCoverUrl
} from '../core/parser-engine.js';

const WIKIMEDIA_WIKI_URL_RX =
  /^https?:\/\/(?:[a-z0-9-]+\.)?(?:wikipedia|wikibooks|wikisource|wiktionary|wikimedia)\.org\/wiki\//i;

const MEDIAWIKI_NOISE_SELECTOR =
  '.mw-editsection, .mw-editsection-bracket, .mw-jump-link, .mw-indicators, .mw-empty-elt, .navbox, .navbox-styles, .vertical-navbox, .sistersitebox, .side-box, .portalbox, .noprint, .ambox, .tmbox, .ombox, .cmbox, .fmbox, .mbox-small, .metadata, .hatnote, .dablink, #toc, .toc, #coordinates, .printfooter, #catlinks, .catlinks, .authority-control, .mw-authority-control, .mw-cite-backlink, .spoken-wikipedia, .audiolink, .shortdescription, .nomobile, style, link[rel="mw-deduplicated-inline-style"], script, noscript';

const SKIP_SYNOPSIS_ANCESTOR_SELECTOR =
  '.infobox, .hatnote, .dablink, .ambox, .tmbox, .ombox, .cmbox, .fmbox, .mbox-small, .navbox, .vertical-navbox, .sistersitebox, .metadata, .toc, #toc, #coordinates, table, figure, .thumb, .mw-empty-elt, .references, .reflist';

const SKIP_SUBPAGE_ANCESTOR_SELECTOR =
  '.navbox, .vertical-navbox, .sistersitebox, .toc, #toc, .hatnote, .dablink, .ambox, .tmbox, .ombox, .cmbox, .fmbox, .catlinks, #catlinks, .infobox, .mw-editsection, .references, .reflist, .noprint';

const ICON_IMAGE_RX =
  /(?:\.svg(?:$|\?)|(?:question_book|edit-clear|disambig|ambox|wikibooks-logo|wikipedia-wordmark|wikimedia-button|padlock|crystal_clear|nuvola_|gnome-|folder_hexagonal|merge-arrows))/i;

const SKIP_COVER_ANCESTOR_SELECTOR =
  '.ambox, .tmbox, .ombox, .cmbox, .fmbox, .mbox-small, .hatnote, .navbox, .metadata, .noviewer, .sistersitebox';

const PRINTABLE_SUBPAGE_RX = /\/(?:print_version|printable_version|vers[ãa]o_para_impress[ãa]o)(?:\/|$)/i;

function findMediaWikiOutputRoot(doc) {
  if (!doc?.querySelector) return null;
  const inContent =
    doc.querySelector('#mw-content-text .mw-parser-output') ||
    doc.querySelector('#bodyContent .mw-parser-output');
  if (inContent) return inContent;
  for (const candidate of doc.querySelectorAll?.('.mw-parser-output') || []) {
    if (!candidate.closest?.('.mw-indicator, .mw-indicators')) return candidate;
  }
  return doc.querySelector('.mw-parser-output');
}

function cleanHeadingElement(el) {
  if (!el) return '';
  const clone = el.cloneNode(true);
  for (const noise of clone.querySelectorAll('.mw-editsection, .mw-editsection-bracket, .mw-headline-number, .sr-only, .visually-hidden')) {
    noise.remove();
  }
  return normalizeSpaces(clone.textContent);
}

function isUsableCoverImage(url, imgEl = null) {
  if (!url || ICON_IMAGE_RX.test(url)) return false;
  if (imgEl) {
    if (imgEl.closest?.(SKIP_COVER_ANCESTOR_SELECTOR)) return false;
    const rawWidth = (imgEl.getAttribute('width') || '').trim();
    if (/^\d+$/.test(rawWidth) && Number(rawWidth) < 80) return false;
  }
  return true;
}

/**
 * Structural adapter for MediaWiki sites (encyclopedias, Wikibooks, Wikisource, and wikis).
 * Strips editorial/navigation chrome while preserving citations for EPUB 3 pop-up footnotes,
 * and supports both single articles and multi-page subpage book indexes.
 */
export class MediaWikiParser extends BaseParser {
  constructor() {
    super({
      id: 'mediawiki',
      name: 'MediaWiki / Wikipedia (Auto)'
    });
  }

  matchScore(doc, url = '') {
    let score = 0;
    const genContent = doc?.querySelector?.('meta[name="generator"]')?.getAttribute('content') || '';
    if (/mediawiki/i.test(genContent)) score += 60;

    if (doc?.querySelector?.('#mw-content-text .mw-parser-output, #bodyContent .mw-parser-output')) {
      score += 35;
    } else if (doc?.querySelector?.('.mw-parser-output')) {
      score += 25;
    }

    if (doc?.querySelector?.('body.mediawiki, #firstHeading.mw-first-heading, link[rel="EditURI"][href*="api.php"], #mw-normal-catlinks')) {
      score += 20;
    }

    // URL-affinity tie-breaker when called with an empty document stub (e.g., Merge Tabs)
    if (url && WIKIMEDIA_WIKI_URL_RX.test(url)) {
      try {
        const parsed = new URL(url);
        if (!isTaxonomyUrl(parsed)) {
          score = Math.max(score, 35);
        }
      } catch {
        // Ignore malformed URLs
      }
    }

    return score >= 30 ? Math.min(100, score) : 0;
  }

  findNextPageUrl() {
    return null;
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = {};
    const title = cleanHeadingElement(doc.querySelector('#firstHeading, h1.firstHeading, h1.mw-first-heading'));
    if (title) out.title = title;

    const rawLang =
      doc.documentElement?.getAttribute?.('lang') ||
      doc.querySelector('meta[http-equiv="content-language"]')?.getAttribute('content') ||
      '';
    const primaryLang = rawLang.trim().split(/[-_]/)[0].toLowerCase();
    if (primaryLang) out.language = primaryLang;

    const jsonLd = this.extractJsonLdMetadata(doc);
    const metaAuthor = normalizeSpaces(doc.querySelector('meta[name="author"]')?.getAttribute('content') || '');
    const relAuthor = normalizeSpaces(doc.querySelector('[rel="author"]')?.textContent || '');
    const ogSiteName = normalizeSpaces(doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || '');
    out.author = metaAuthor || relAuthor || jsonLd.author || ogSiteName || 'MediaWiki';

    const genres = extractUniqueTexts(doc, '#mw-normal-catlinks ul li a').slice(0, 8);
    if (genres.length > 0) out.genres = genres;

    const parserRoot = findMediaWikiOutputRoot(doc);
    if (parserRoot) {
      let fallbackSynopsis = '';
      for (const p of parserRoot.querySelectorAll('p')) {
        if (p.closest(SKIP_SYNOPSIS_ANCESTOR_SELECTOR)) continue;
        const pClone = p.cloneNode(true);
        for (const noise of pClone.querySelectorAll('sup.reference, .reference, style, script, .mw-editsection')) {
          noise.remove();
        }
        const txt = normalizeSpaces(pClone.textContent);
        if (!txt) continue;
        if (txt.length >= 40) {
          out.synopsis = txt;
          break;
        }
        if (!fallbackSynopsis) fallbackSynopsis = txt;
      }
      if (!out.synopsis && fallbackSynopsis) {
        out.synopsis = fallbackSynopsis;
      }
    }

    let chosenCover = '';
    const ogImageRaw = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    if (ogImageRaw) {
      const ogImageAbs = resolveSafeHttpUrl(ogImageRaw, targetUrl);
      if (isUsableCoverImage(ogImageAbs)) {
        chosenCover = ogImageAbs;
      }
    }
    if (!chosenCover) {
      for (const img of doc.querySelectorAll('.mw-parser-output .infobox img, .mw-parser-output figure img, .mw-parser-output .thumb img')) {
        const rawSrc = img.getAttribute('data-src') || img.getAttribute('src') || '';
        const abs = resolveSafeHttpUrl(rawSrc, targetUrl);
        if (isUsableCoverImage(abs, img)) {
          chosenCover = abs;
          break;
        }
      }
    }
    if (chosenCover) {
      out.coverThumbUrl = chosenCover;
      out.coverUrl = toHighResCoverUrl(chosenCover) || chosenCover;
    }

    return out;
  }

  collectChapterNodes(doc, targetUrl) {
    const normTarget = normalizeUrl(targetUrl);
    const root = findMediaWikiOutputRoot(doc);

    let parsedTarget = null;
    try {
      parsedTarget = new URL(normTarget);
    } catch {
      parsedTarget = null;
    }

    if (root && parsedTarget) {
      const baseOrigin = parsedTarget.origin;
      const currentPath = parsedTarget.pathname.replace(/\/+$/, '');
      if (currentPath && currentPath !== '/') {
        const seen = new Set();
        const subpageEntries = [];

        for (const a of root.querySelectorAll('a[href]')) {
          if (a.closest(SKIP_SUBPAGE_ANCESTOR_SELECTOR)) continue;
          const absUrl = resolveSafeHttpUrl(a.getAttribute('href'), normTarget);
          if (!absUrl) continue;

          let parsedLink = null;
          try {
            parsedLink = new URL(absUrl);
          } catch {
            continue;
          }
          if (parsedLink.origin !== baseOrigin || parsedLink.search || isTaxonomyUrl(parsedLink)) {
            continue;
          }

          const linkPath = parsedLink.pathname.replace(/\/+$/, '');
          if (!linkPath.startsWith(`${currentPath}/`) || linkPath.length <= currentPath.length + 1) {
            continue;
          }
          if (PRINTABLE_SUBPAGE_RX.test(linkPath)) {
            continue;
          }

          const normLink = normalizeUrl(absUrl);
          if (!normLink || normLink === normTarget || seen.has(normLink)) continue;
          seen.add(normLink);

          let fallbackTitle = linkPath.slice(currentPath.length + 1);
          try {
            fallbackTitle = decodeURIComponent(fallbackTitle);
          } catch {
            // keep raw tail
          }
          const title = normalizeSpaces(a.textContent) || normalizeSpaces(fallbackTitle.replace(/_/g, ' '));
          if (!title) continue;

          subpageEntries.push({ url: normLink, title });
        }

        if (subpageEntries.length >= 2) {
          return subpageEntries.map((entry, idx) => ({
            url: entry.url,
            numText: String(idx + 1),
            titleText: entry.title,
            dateText: '',
            displayTitle: entry.title,
            volume: extractVolumeLabel('', entry.title, entry.url),
            included: true
          }));
        }
      }
    }

    const title =
      cleanHeadingElement(doc.querySelector('#firstHeading, h1.firstHeading, h1.mw-first-heading')) ||
      normalizeSpaces(doc.title) ||
      'Artigo';
    return [
      {
        url: normTarget,
        numText: '1',
        titleText: title,
        dateText: '',
        displayTitle: title,
        volume: 'Volume 01',
        included: true
      }
    ];
  }

  findChapterContentRoot(doc) {
    const root =
      findMediaWikiOutputRoot(doc) ||
      doc.querySelector('#mw-content-text') ||
      doc.querySelector('#bodyContent') ||
      doc.querySelector('article') ||
      doc.querySelector('main');
    if (!root) return null;

    const clone = root.cloneNode(true);
    for (const noise of clone.querySelectorAll(MEDIAWIKI_NOISE_SELECTOR)) {
      noise.remove();
    }
    return clone;
  }

  extractChapterHeading(doc, chapter) {
    const heading = cleanHeadingElement(doc.querySelector('#firstHeading, h1.firstHeading, h1.mw-first-heading'));
    if (heading) {
      return { chapterTitle: heading, subtitle: '' };
    }
    return super.extractChapterHeading(doc, chapter);
  }
}

export const mediaWikiParser = new MediaWikiParser();
