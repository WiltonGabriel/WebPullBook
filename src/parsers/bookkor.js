import {
  BaseParser,
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  extractVolumeLabel,
  fetchDocumentWithOptions,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../core/parser-engine.js';
import { extractCleanHeadingText } from '../core/parser/metadata-extractor.js';

const EPISODE_PATH_RX = /\/[^/?#]+-ep-[a-z0-9-]+$/i;
const BOOKKOR_DECOY_RX =
  /(?:여기부터의|이어지는)\s*내용은\s*['"]?북코['"]?에서\s*무료로|['"]?북코['"]?에\s*오시면\s*이\s*소설을\s*무료로|이\s*소설은\s*['"]?북코['"]?에서\s*무료로|(?:주소창|검색창)[^.\n]{0,30}['"]?북코\s*소설['"]?[^.\n]{0,30}['"]?툰코['"]?/i;

function parseInertiaPageData(doc) {
  const script = doc?.querySelector?.('script[type="application/json"][data-page="app"]');
  if (!script?.textContent) return null;
  try {
    return JSON.parse(script.textContent);
  } catch {
    return null;
  }
}

function buildPageUrl(baseUrl, { order = '', page = 1 } = {}) {
  try {
    const u = new URL(baseUrl);
    u.searchParams.delete('order');
    u.searchParams.delete('page');
    if (order) u.searchParams.set('order', order);
    if (page) u.searchParams.set('page', String(page));
    u.hash = '';
    return u.toString();
  } catch {
    return baseUrl;
  }
}

function parsePageParam(rawHref, baseUrl) {
  const abs = resolveSafeHttpUrl(rawHref, baseUrl);
  if (!abs) return null;
  try {
    const p = Number(new URL(abs).searchParams.get('page'));
    return Number.isInteger(p) && p > 0 ? { url: abs, page: p } : null;
  } catch {
    return null;
  }
}

/**
 * Structural adapter for Bookkor (Laravel + Inertia + Vue 3 SSR) novel index and chapter pages.
 */
export class BookkorParser extends BaseParser {
  constructor() {
    super({
      id: 'bookkor',
      name: 'Bookkor',
      maxIndexPages: 100
    });
    this.minDelayMs = 3500;
  }

  getIndexWaitSelector() {
    return 'ul.ep-chunk a.ep-a, a[data-ep]';
  }

  getChapterWaitSelector() {
    return 'article.novel-reader p';
  }

  requiresTabForChapters() {
    return true;
  }

  matchScore(doc, url = '') {
    let score = 0;
    let pathname = '';
    try {
      const parsed = new URL(url);
      pathname = parsed.pathname || '';
      if (/(?:^|\.)bookkor\.com$/i.test(parsed.hostname)) {
        score += 25;
      }
    } catch {
      // Ignore invalid/empty URL
    }

    if (doc.querySelector('div.drm-protected article.novel-reader, article.novel-reader')) {
      score += 55;
    }
    if (doc.querySelector('ul.ep-chunk a.ep-a[data-ep], ul.ep-chunk a.ep-a')) {
      score += 50;
    }
    if (doc.querySelector('nav[aria-label="회차 목록"]')) {
      score += 25;
    }
    if (doc.querySelector('[data-testid="genre-row"]')) {
      score += 15;
    }

    const inertia = parseInertiaPageData(doc);
    if (inertia && (inertia.props?.comic || inertia.props?.episode || inertia.props?.episodesTotal != null)) {
      score += 20;
    }

    if (EPISODE_PATH_RX.test(pathname) && score > 0) {
      score += 15;
    }

    return Math.min(100, score);
  }

  async resolveIndexDocument(inputUrl, doc, signal, options = {}) {
    const targetUrl = normalizeUrl(inputUrl);
    let pathname = '';
    try {
      pathname = new URL(targetUrl).pathname || '';
    } catch {
      // Leave pathname empty on invalid URL
    }

    const isChapterDom = Boolean(doc.querySelector('article.novel-reader, .drm-protected'));
    if (!isChapterDom && !EPISODE_PATH_RX.test(pathname)) {
      return { targetUrl, doc };
    }

    const candidates = [];
    const addCandidate = (rawHref) => {
      const abs = resolveSafeHttpUrl(rawHref, targetUrl);
      if (!abs) return;
      try {
        const u = new URL(abs);
        if (!u.pathname || u.pathname === '/' || EPISODE_PATH_RX.test(u.pathname)) return;
        u.search = '';
        const norm = normalizeUrl(u.toString());
        if (!candidates.includes(norm)) candidates.push(norm);
      } catch {
        // Ignore malformed URL
      }
    };

    const inertia = parseInertiaPageData(doc);
    const seriesSlug = inertia?.props?.series?.slug;
    if (seriesSlug) {
      addCandidate(`/${encodeURIComponent(String(seriesSlug))}`);
    }

    for (const a of doc.querySelectorAll('a[href]')) {
      const label = normalizeSpaces(a.textContent);
      if (label === '목록') {
        addCandidate(a.getAttribute('href'));
      }
    }

    for (const a of doc.querySelectorAll('div.bg-muted a[href]')) {
      addCandidate(a.getAttribute('href'));
    }

    if (EPISODE_PATH_RX.test(pathname)) {
      addCandidate(pathname.replace(EPISODE_PATH_RX, ''));
    }

    for (const candidateUrl of candidates.slice(0, 3)) {
      if (candidateUrl === targetUrl) continue;
      try {
        const candidateDoc = await fetchDocumentWithOptions(candidateUrl, options, signal);
        if (
          candidateDoc.querySelector('ul.ep-chunk a.ep-a, nav[aria-label="회차 목록"], [data-testid="genre-row"]') ||
          parseInertiaPageData(candidateDoc)?.props?.comic
        ) {
          return { targetUrl: candidateUrl, doc: candidateDoc };
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    return { targetUrl, doc };
  }

  extractSiteMetadata(doc, targetUrl) {
    const out = {};
    const jsonLd = this.extractJsonLdMetadata(doc);
    const inertia = parseInertiaPageData(doc);
    const comic = inertia?.props?.comic || inertia?.props?.series || null;

    const isChapterView = Boolean(doc.querySelector('article.novel-reader, .drm-protected'));
    const h1Text = extractCleanHeadingText(doc.querySelector('section h1, main h1, h1'));
    if (h1Text && !isChapterView) {
      out.title = h1Text;
    } else if (jsonLd.title) {
      out.title = jsonLd.title;
    } else if (comic?.title) {
      out.title = normalizeSpaces(comic.title);
    }

    if (jsonLd.author) {
      out.author = jsonLd.author;
    } else if (comic?.author) {
      out.author = normalizeSpaces(comic.author);
    }

    const rawLang = normalizeSpaces(doc.documentElement?.getAttribute?.('lang') || 'ko').replace(/_/g, '-');
    out.language = rawLang.split('-')[0].toLowerCase() || 'ko';

    if (jsonLd.status) {
      out.status = jsonLd.status;
    } else if (comic?.metadata?.ntk_status === 'completed' || comic?.completed_at) {
      out.status = '완결';
    }

    const genres = [];
    const seenGenres = new Set();
    const pushGenre = (raw) => {
      const cleaned = normalizeSpaces(String(raw || '').replace(/^#+/, ''));
      const key = cleaned.toLowerCase();
      if (cleaned && !seenGenres.has(key)) {
        seenGenres.add(key);
        genres.push(cleaned);
      }
    };

    for (const a of doc.querySelectorAll('[data-testid="genre-row"] a, a[href*="?tag="]')) {
      pushGenre(a.textContent);
    }
    if (Array.isArray(jsonLd.genres)) {
      for (const g of jsonLd.genres) pushGenre(g);
    }
    if (genres.length > 0) {
      out.genres = genres;
    }

    const synEl = doc.querySelector('section p.line-clamp-4, p.line-clamp-4');
    const synopsis = extractCleanSynopsis(synEl) || jsonLd.synopsis || normalizeSpaces(comic?.description || '');
    if (synopsis) out.synopsis = synopsis;

    const domCover = resolveSafeHttpUrl(
      doc
        .querySelector('section div[style*="aspect-ratio"] img[src]:not([aria-hidden="true"]), section img[src]:not([aria-hidden="true"])')
        ?.getAttribute('src'),
      targetUrl
    );
    const ogCover = resolveSafeHttpUrl(
      doc.querySelector('meta[property="og:image"]')?.getAttribute('content'),
      targetUrl
    );
    const ldCover = resolveSafeHttpUrl(jsonLd.coverUrl, targetUrl);
    const primaryCover = ldCover || ogCover || domCover;
    if (primaryCover) {
      out.coverUrl = primaryCover;
      out.coverThumbUrl = domCover || primaryCover;
    }

    return out;
  }

  findNextPageUrl(doc, currentUrl) {
    const nav = doc.querySelector('nav[aria-label="회차 목록"]');
    if (nav) {
      let currentPage = Number(nav.querySelector('[aria-current="page"]')?.textContent?.trim() || '');
      let currentOrder = '';
      try {
        const curParsed = new URL(currentUrl);
        currentOrder = curParsed.searchParams.get('order') || '';
        if (!Number.isInteger(currentPage) || currentPage <= 0) {
          currentPage = Number(curParsed.searchParams.get('page')) || 1;
        }
      } catch {
        if (!Number.isInteger(currentPage) || currentPage <= 0) {
          currentPage = 1;
        }
      }
      const nextPage = currentPage + 1;
      for (const a of nav.querySelectorAll('a[href]')) {
        const parsed = parsePageParam(a.getAttribute('href'), currentUrl);
        if (parsed && parsed.page === nextPage) {
          try {
            const nextOrder = new URL(parsed.url).searchParams.get('order') || currentOrder;
            return normalizeUrl(buildPageUrl(parsed.url, { order: nextOrder, page: nextPage }));
          } catch {
            return normalizeUrl(parsed.url);
          }
        }
      }
      const lastPage = Number(parseInertiaPageData(doc)?.props?.epPages?.last) || 0;
      if (lastPage > currentPage) {
        return normalizeUrl(buildPageUrl(currentUrl, { order: currentOrder || undefined, page: nextPage }));
      }
      return null;
    }
    return super.findNextPageUrl(doc, currentUrl);
  }

  collectChapterNodes(doc, targetUrl) {
    const chapters = [];
    const seen = new Set();

    const rows = doc.querySelectorAll('ul.ep-chunk > li');
    if (rows.length > 0) {
      for (const li of rows) {
        const a = li.querySelector('a.ep-a[href], a[data-ep][href]');
        if (!a) continue;
        const absUrl = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
        if (!absUrl) continue;
        const key = normalizeUrl(absUrl);
        if (seen.has(key)) continue;
        seen.add(key);

        const titleText = normalizeSpaces(a.textContent) || absUrl;
        const dateText = normalizeSpaces(li.querySelector('span.tabular-nums')?.textContent);
        chapters.push({
          url: absUrl,
          numText: '',
          titleText,
          dateText,
          displayTitle: titleText,
          volume: extractVolumeLabel('', titleText, absUrl),
          included: true
        });
      }
      return chapters;
    }

    for (const a of doc.querySelectorAll('a.ep-a[href], a[data-ep][href]')) {
      const absUrl = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
      if (!absUrl) continue;
      const key = normalizeUrl(absUrl);
      if (seen.has(key)) continue;
      seen.add(key);

      const titleText = normalizeSpaces(a.textContent) || absUrl;
      chapters.push({
        url: absUrl,
        numText: '',
        titleText,
        dateText: '',
        displayTitle: titleText,
        volume: extractVolumeLabel('', titleText, absUrl),
        included: true
      });
    }

    if (chapters.length > 0) return chapters;

    const inertia = parseInertiaPageData(doc);
    const episodes = inertia?.props?.episodes;
    if (Array.isArray(episodes)) {
      let basePath = '';
      try {
        basePath = new URL(targetUrl).pathname.replace(/\/+$/, '');
      } catch {
        // Leave basePath empty on invalid URL
      }
      for (const ep of episodes) {
        if (!Array.isArray(ep) || !ep[2]) continue;
        const absUrl = resolveSafeHttpUrl(`${basePath}/${ep[2]}`, targetUrl);
        if (!absUrl) continue;
        const key = normalizeUrl(absUrl);
        if (seen.has(key)) continue;
        seen.add(key);
        const titleText = normalizeSpaces(ep[1] || ep[2]) || absUrl;
        chapters.push({
          url: absUrl,
          numText: '',
          titleText,
          dateText: normalizeSpaces(ep[3] || ''),
          displayTitle: titleText,
          volume: extractVolumeLabel('', titleText, absUrl),
          included: true
        });
      }
    }

    return chapters;
  }

  async collectAllChapters(indexDoc, targetUrl, options = {}, signal) {
    const customListSelector = (options.customListSelector || '').trim();
    if (customListSelector) {
      return super.collectAllChapters(indexDoc, targetUrl, options, signal);
    }

    const inertia = parseInertiaPageData(indexDoc);
    const totalEpisodes = Number(inertia?.props?.episodesTotal) || 0;
    const episodeOrder = inertia?.props?.episodeOrder || '';
    const domCount = indexDoc.querySelectorAll('ul.ep-chunk a.ep-a[href], a[data-ep][href]').length;

    let currentOrder = '';
    try {
      currentOrder = new URL(targetUrl).searchParams.get('order') || '';
    } catch {
      // Leave currentOrder empty on invalid URL
    }

    // Bare index pages render only 10 newest episodes; ?order=asc&page=1 returns 100 ascending episodes per page.
    const needsAscPaginatedFetch =
      currentOrder !== 'asc' &&
      (domCount < totalEpisodes || (!totalEpisodes && Boolean(indexDoc.querySelector('nav[aria-label="회차 목록"] a[href*="page="]'))));

    if (needsAscPaginatedFetch) {
      const ascUrl = buildPageUrl(targetUrl, { order: 'asc', page: 1 });
      try {
        const ascDoc = await fetchDocumentWithOptions(ascUrl, options, signal);
        const ascChapters = await super.collectAllChapters(ascDoc, ascUrl, options, signal);
        if (ascChapters.length > 0) {
          return ascChapters;
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    const chapters = await super.collectAllChapters(indexDoc, targetUrl, options, signal);
    if (currentOrder !== 'asc' && episodeOrder === 'desc' && chapters.length > 1) {
      ensureAscendingChapterOrder(chapters, true);
    }
    return chapters;
  }

  findChapterContentRoot(doc) {
    const root = doc.querySelector('div.drm-protected article.novel-reader, article.novel-reader');
    if (!root) return null;
    if (BOOKKOR_DECOY_RX.test(root.textContent || '')) {
      return null;
    }
    return root;
  }

  extractChapterHeading(doc, chapter) {
    const rawH1 = extractCleanHeadingText(doc.querySelector('h1'));
    let chapterTitle = rawH1;
    if (rawH1 && rawH1.includes(' · ')) {
      chapterTitle = normalizeSpaces(rawH1.split(' · ').slice(1).join(' · '));
    }
    return {
      chapterTitle: chapterTitle || chapter.displayTitle || chapter.url,
      subtitle: ''
    };
  }

  extractChapter(doc, chapter, options = {}) {
    const extracted = super.extractChapter(doc, chapter, options);
    if (!extracted.contentRoot) {
      const rawRoot = doc.querySelector('div.drm-protected article.novel-reader, article.novel-reader');
      if (
        rawRoot &&
        BOOKKOR_DECOY_RX.test(rawRoot.textContent || '') &&
        (doc?._wpbRenderedByTab || options.renderWithTab)
      ) {
        const err = new Error(
          `Texto-isca silencioso detectado em ${chapter.url} (limite de taxa do servidor, sem tela de CAPTCHA). Aguarde alguns minutos e confira o final da página antes de retomar.`
        );
        err.status = 403;
        err.isAntiBotChallenge = true;
        err.isDecoyContent = true;
        throw err;
      }
      return extracted;
    }

    const firstEl = extracted.contentRoot.firstElementChild;
    const hasDuplicateLeadTitle = Boolean(
      extracted.chapterTitle &&
        firstEl &&
        firstEl.tagName?.toLowerCase() === 'p' &&
        normalizeSpaces(firstEl.textContent) === normalizeSpaces(extracted.chapterTitle)
    );
    const hasQuoteSpans = Boolean(extracted.contentRoot.querySelector('span.nv-q'));
    if (!hasDuplicateLeadTitle && !hasQuoteSpans) {
      return extracted;
    }

    const clonedRoot = extracted.contentRoot.cloneNode(true);
    if (hasDuplicateLeadTitle) {
      clonedRoot.firstElementChild?.remove();
    }
    if (hasQuoteSpans) {
      const ownerDoc = clonedRoot.ownerDocument || doc;
      for (const span of clonedRoot.querySelectorAll('span.nv-q')) {
        span.replaceWith(ownerDoc.createTextNode(span.textContent || ''));
      }
    }
    return { ...extracted, contentRoot: clonedRoot };
  }
}

export const bookkorParser = new BookkorParser();
