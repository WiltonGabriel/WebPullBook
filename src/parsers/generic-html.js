import {
  BaseParser,
  buildReadableSelector,
  detectHiddenChapterTab,
  detectNonLinkChapterRows,
  discoverListCandidates,
  ensureAscendingChapterOrder,
  extractRssFeedLinks,
  extractVolumeLabel,
  fetchDocumentWithOptions,
  findNextChapterCandidate,
  findSmartContentRoot,
  generateNumericUrlRange,
  inferChaptersFromNonLinkRowsAndSeed,
  inferChaptersFromSeed,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl,
  verifyNextChapterCandidate
} from '../core/parser-engine.js';

import {
  NEXT_CHAPTER_EXACT_RX,
  TAXONOMY_QUERY_KEY_RX,
  VOLUME_HEADING_RX
} from '../core/smart/url-heuristics.js';

const TAXONOMY_PATH_RX =
  /(?:^|\/)(?:genero|generos|genre|genres|tag|tags|category|categories|categoria|categorias|author|authors|autor|autores|perfil|profile|user|users|login|register|signup|signin|account|search|busca|sobre|about|contato|contact|privacy|privacidade|terms|termos)(?:\/|$)/i;
const TOC_LINK_RX =
  /^(?:[íi]ndice|sum[áa]rio|table\s+of\s+contents|toc|lista\s+de\s+cap[íi]tulos|todos\s+os\s+cap[íi]tulos|all\s+chapters|chapters?\s+list|chapter\s+index|back\s+to\s+(?:index|toc|series|novel|book)|目次|目录|目錄|목차)$/i;

function serializeCandidate(cand) {
  if (!cand) return null;
  return {
    id: cand.id,
    source: cand.source,
    label: cand.label,
    selector: cand.selector || '',
    count: cand.chapters?.length || 0,
    coherence: Number(cand.coherence || 0),
    isExplicit: Boolean(cand.isExplicit),
    sampleTitles: Array.isArray(cand.sampleTitles) ? cand.sampleTitles : [],
    chapters: (cand.chapters || []).map((c) => ({ ...c }))
  };
}

/**
 * Intelligent fallback adapter using multi-strategy candidate scoring, URL template
 * fingerprinting, seed URL anchoring, 1-hop Next verification, and conservative prose detection.
 */
export class GenericHtmlParser extends BaseParser {
  constructor() {
    super({
      id: 'generic-html',
      name: 'Universal Smart Extractor',
      maxIndexPages: 150
    });
  }

  matchScore(doc) {
    if (doc.querySelector('.chapter-list, .chapters, #chapter-list, .toc')) {
      return 35;
    }
    return 20;
  }

  _selectListCandidate(doc, targetUrl, context = {}, options = {}) {
    const discovery = discoverListCandidates(doc, targetUrl, options, context);
    const best = discovery.bestCandidate;
    if (!best) {
      return { container: doc?.body || null, links: [], score: 0, discovery };
    }
    return {
      container: best.container || doc?.body || null,
      links: (best.chapters || []).map((c) => ({
        url: c.url,
        text: c.displayTitle || c.titleText,
        dateText: c.dateText || '',
        volume: c.volume || ''
      })),
      chapters: best.chapters || [],
      score: best.score || 0,
      selector: best.selector || '',
      discovery
    };
  }

  _findTocIndexUrl(doc, currentUrl, baseOrigin) {
    const normCurrent = normalizeUrl(currentUrl);
    const validate = (href) => {
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return null;
      try {
        const u = new URL(href, currentUrl);
        if (u.origin !== baseOrigin || TAXONOMY_PATH_RX.test(u.pathname || '')) return null;
        u.hash = '';
        const abs = normalizeUrl(u.toString());
        if (!abs || abs === normCurrent || u.pathname === '/' || u.pathname === '') return null;
        return abs;
      } catch {
        return null;
      }
    };

    const explicitRel = doc.querySelector('a[rel="contents"], a[rel="index"], a[rel="up"]');
    const relUrl = validate(explicitRel?.getAttribute('href'));
    if (relUrl) return relUrl;

    for (const a of doc.querySelectorAll('a[href]')) {
      if (a.closest('#comments, .comments, footer, .sidebar, #sidebar')) continue;
      const label = normalizeSpaces(a.textContent);
      const aria = normalizeSpaces(a.getAttribute('aria-label') || a.getAttribute('title') || '');
      if (TOC_LINK_RX.test(label) || (aria && TOC_LINK_RX.test(aria))) {
        const abs = validate(a.getAttribute('href'));
        if (abs) return abs;
      }
    }

    const curPath = new URL(currentUrl).pathname;
    const breadcrumbLinks = Array.from(
      doc.querySelectorAll('.breadcrumb a[href], .breadcrumbs a[href], [aria-label*="breadcrumb" i] a[href]')
    ).reverse();
    for (const a of breadcrumbLinks) {
      const abs = validate(a.getAttribute('href'));
      if (!abs) continue;
      const candPath = new URL(abs).pathname;
      if (
        candPath.length < curPath.length &&
        /(?:^|\/)(?:series|novel|novels|fiction|obra|obras|book|books|story|stories|manga|webnovel|docs|guide)\//i.test(
          candPath
        )
      ) {
        return abs;
      }
    }
    return null;
  }

  /**
   * Distinguish a true Table-of-Contents page from a chapter page that happens to include
   * a small sidebar/footer list of recent chapters.
   */
  isTableOfContents(doc, targetUrl, selectedList = null, options = {}) {
    const selected = selectedList || this._selectListCandidate(doc, targetUrl, {}, options);
    const best = selected.discovery?.bestCandidate;
    if ((selected.score >= 999 || best?.isExplicit) && selected.links.length >= 2) return true;
    if (selected.score <= 0 || selected.links.length <= 1) return false;

    const proseRoot = this.findChapterContentRoot(doc);
    const proseChars = proseRoot ? normalizeSpaces(proseRoot.textContent).length : 0;
    if (proseChars >= 1200) {
      const baseOrigin = new URL(targetUrl).origin;
      const hasChapterNav = Boolean(
        this._findNextChapterUrl(doc, targetUrl, baseOrigin, options.customNextSelector) ||
          this._findTocIndexUrl(doc, targetUrl, baseOrigin)
      );
      if (hasChapterNav && selected.links.length <= 15 && selected.score < 80) {
        return false;
      }
      if (!best?.isExplicit && !best?.hasChapterSignals && selected.score < 80) {
        return false;
      }
    }
    return selected.links.length >= 2;
  }

  async resolveIndexDocument(inputUrl, doc, signal, options = {}) {
    const targetUrl = normalizeUrl(inputUrl);
    if (
      (options.customListSelector || '').trim() ||
      (options.smartFirstChapterUrl || '').trim() ||
      (options.extractionMode === 'manual' && !options.customNextSelector)
    ) {
      return { targetUrl, doc };
    }
    const initialList = this._selectListCandidate(doc, targetUrl, {}, options);
    if (this.isTableOfContents(doc, targetUrl, initialList, options)) {
      return { targetUrl, doc };
    }

    const baseOrigin = new URL(targetUrl).origin;
    const tocUrl = this._findTocIndexUrl(doc, targetUrl, baseOrigin);
    if (!tocUrl) {
      return { targetUrl, doc };
    }

    try {
      const tocDoc = await fetchDocumentWithOptions(tocUrl, options, signal);
      const tocList = this._selectListCandidate(tocDoc, tocUrl, {}, options);
      if (tocList.links.length >= 2) {
        options.onLog?.(`[PARSE] Índice resolvido automaticamente a partir do capítulo: ${tocUrl}`, 'debug');
        return { targetUrl: tocUrl, doc: tocDoc };
      }
    } catch (err) {
      if (err.name === 'AbortError') throw err;
    }

    return { targetUrl, doc };
  }

  collectChapterNodes(doc, targetUrl, options = {}, context = {}) {
    const selected = this._selectListCandidate(doc, targetUrl, context, options);
    const chapters =
      selected.chapters?.length > 0
        ? selected.chapters
        : selected.links.map((l) => ({
            url: l.url,
            numText: '',
            titleText: l.text,
            dateText: l.dateText || '',
            displayTitle: l.text,
            volume: l.volume || extractVolumeLabel('', l.text, l.url),
            included: true
          }));
    this._lastExpandedPagination = null;
    if (context?.pageIndex !== undefined && context.pageIndex > 0) {
      return chapters;
    }
    const ordered = ensureAscendingChapterOrder(chapters, false);
    const expanded = this._expandClientSidePaginatedRange(doc, targetUrl, ordered);
    if (expanded) {
      this._lastExpandedPagination = { from: ordered.length, to: expanded.length };
      options.onLog?.(
        `[SMART] Paginação SPA por botões expandida automaticamente (${ordered.length} -> ${expanded.length} capítulos).`,
        'debug'
      );
      return expanded;
    }
    return context?.pageIndex !== undefined ? chapters : ordered;
  }

  _expandClientSidePaginatedRange(doc, targetUrl, chapters) {
    if (!doc?.querySelectorAll || !targetUrl || !Array.isArray(chapters) || chapters.length < 2) return null;
    if (this.findNextPageUrl(doc, targetUrl)) return null;

    let hasClientPag = false;
    for (const box of doc.querySelectorAll(
      '.pagination, .pager, [class*="pagination" i], [class*="pager" i], nav[aria-label*="pag" i]'
    )) {
      if (box.querySelector('button')) {
        hasClientPag = true;
        break;
      }
    }
    if (!hasClientPag) {
      const bodyText = normalizeSpaces(doc.body?.textContent || '').slice(0, 6000);
      if (/\b\d{1,3}\s*[–—-]\s*\d{1,4}\s+(?:of|de)\s+\d{2,5}\b/i.test(bodyText)) {
        hasClientPag = true;
      }
    }
    if (!hasClientPag) return null;

    let baseOrigin = '';
    try {
      baseOrigin = new URL(targetUrl).origin;
    } catch {
      return null;
    }

    const firstUrl = chapters[0]?.url;
    const lastUrl = chapters[chapters.length - 1]?.url;
    if (!firstUrl) return null;

    const latestCandidates = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
      if (!abs) continue;
      let u;
      try {
        u = new URL(abs);
      } catch {
        continue;
      }
      if (u.origin !== baseOrigin) continue;
      const norm = normalizeUrl(abs);
      if (!norm || (norm === firstUrl && (!lastUrl || norm === lastUrl))) continue;
      const label = normalizeSpaces(a.textContent || '');
      const isBoundaryHint =
        /(?:latest|last|newest|final|[úu]ltim[ao]|最新|start\s+reading|read\s+first|first\s+chapter|come[çc]ar|primeiro)/i.test(
          label
        );
      latestCandidates.push({ url: norm, isBoundaryHint });
    }

    latestCandidates.sort((a, b) => Number(b.isBoundaryHint) - Number(a.isBoundaryHint));

    const existingByUrl = new Map(chapters.map((c) => [normalizeUrl(c.url), c]));
    let bestRange = null;
    for (const cand of latestCandidates) {
      const candidatesToTry = [];
      if (cand.url !== firstUrl) {
        candidatesToTry.push(generateNumericUrlRange(firstUrl, cand.url, 2000));
      }
      if (lastUrl && lastUrl !== firstUrl && cand.url !== lastUrl) {
        candidatesToTry.push(generateNumericUrlRange(cand.url, lastUrl, 2000));
      }
      for (const ranged of candidatesToTry) {
        if (!ranged.valid || ranged.chapters.length <= chapters.length) continue;
        const rangeUrls = new Set(ranged.chapters.map((c) => normalizeUrl(c.url)));
        let overlapCount = 0;
        for (const u of existingByUrl.keys()) {
          if (rangeUrls.has(u)) overlapCount++;
        }
        if (overlapCount < Math.min(2, chapters.length)) continue;
        if (!bestRange || ranged.chapters.length > bestRange.chapters.length) {
          bestRange = ranged;
        }
      }
    }
    if (!bestRange) return null;

    return bestRange.chapters.map((gen) => {
      const existing = existingByUrl.get(normalizeUrl(gen.url));
      return existing ? { ...existing } : gen;
    });
  }

  _findNextChapterUrl(doc, currentUrl, baseOrigin, customNextSelector = '') {
    return findNextChapterCandidate(doc, currentUrl, baseOrigin, customNextSelector)?.url || null;
  }

  findNextPageUrl(doc, currentUrl) {
    const baseNext = super.findNextPageUrl(doc, currentUrl);
    if (baseNext) return baseNext;
    const pagBoxes = Array.from(
      doc?.querySelectorAll?.(
        '.pagination, .nav-links, .pager, .c-pager, .paginate, [class*="pager" i], [class*="pagination" i], [class*="paginate" i], nav[aria-label*="pag" i]'
      ) || []
    );
    if (pagBoxes.length === 0 || !currentUrl) return null;
    try {
      const curU = new URL(currentUrl);
      const normCurrent = normalizeUrl(currentUrl);
      const validate = (rawHref) => {
        const abs = resolveSafeHttpUrl(rawHref, currentUrl);
        if (!abs) return null;
        const candU = new URL(abs);
        if (candU.origin !== curU.origin) return null;
        const norm = normalizeUrl(abs);
        return norm && norm !== normCurrent ? { norm, candU } : null;
      };

      // 1. Explicit next-page links inside pagination containers (including CJK Next labels)
      for (const pagBox of pagBoxes) {
        const explicitNext = pagBox.querySelector(
          'a[rel="next"], a.next, a[class*="--next" i], a[class*="pg_next" i], a[class*="next-page" i]'
        );
        if (explicitNext && !explicitNext.classList?.contains('disabled') && !explicitNext.classList?.contains('off')) {
          const hit = validate(explicitNext.getAttribute('href'));
          if (hit) return hit.norm;
        }
        for (const a of pagBox.querySelectorAll('a[href]')) {
          if (a.classList?.contains('disabled') || a.classList?.contains('off')) continue;
          const label = normalizeSpaces(a.textContent);
          const aria = normalizeSpaces(a.getAttribute('aria-label') || a.getAttribute('title') || '');
          if (NEXT_CHAPTER_EXACT_RX.test(label) || (aria && NEXT_CHAPTER_EXACT_RX.test(aria))) {
            const hit = validate(a.getAttribute('href'));
            if (hit) return hit.norm;
          }
        }
      }

      // 2. Dynamic structural numeric query-parameter pagination (supports both 1-indexed & 0-indexed params) and /page/N paths
      const pagLinks = [];
      const paramValues = new Map();
      for (const pagBox of pagBoxes) {
        for (const a of pagBox.querySelectorAll('a[href]')) {
          const hit = validate(a.getAttribute('href'));
          if (!hit) continue;
          const label = normalizeSpaces(a.textContent || '');
          pagLinks.push({ ...hit, label });
          for (const [k, v] of hit.candU.searchParams.entries()) {
            if (TAXONOMY_QUERY_KEY_RX.test(k) || !/^\d+$/.test(v)) continue;
            const n = parseInt(v, 10);
            if (!paramValues.has(k)) paramValues.set(k, new Map());
            if (!paramValues.get(k).has(n)) paramValues.get(k).set(n, { norm: hit.norm, label });
          }
        }
      }

      // If current URL already carries one of the discovered numeric pagination params, follow curVal + 1
      for (const [k, valMap] of paramValues.entries()) {
        if (!curU.searchParams.has(k)) continue;
        const curRaw = curU.searchParams.get(k) || '';
        if (!/^\d+$/.test(curRaw)) continue;
        const nextEntry = valMap.get(parseInt(curRaw, 10) + 1);
        if (nextEntry) return nextEntry.norm;
      }

      // Fallback to path-based pagination (/page/N or /p/N)
      const curPathPage = curU.pathname.match(/\/(?:page|p)\/(\d+)/i)?.[1];
      if (curPathPage) {
        const targetPage = parseInt(curPathPage, 10) + 1;
        for (const link of pagLinks) {
          const candVal = parseInt(link.candU.pathname.match(/\/(?:page|p)\/(\d+)/i)?.[1] || '0', 10);
          if (candVal === targetPage) return link.norm;
        }
      }

      // First page without query param: infer 0-indexed (next=1 when 0 exists or labeled "2") vs 1-indexed (next=2)
      for (const [, valMap] of paramValues.entries()) {
        if (valMap.has(1) && (valMap.has(0) || valMap.get(1).label === '2')) {
          return valMap.get(1).norm;
        }
        if (valMap.has(2) && !valMap.has(0)) {
          return valMap.get(2).norm;
        }
      }

      for (const link of pagLinks) {
        const candPathPage = parseInt(link.candU.pathname.match(/\/(?:page|p)\/(\d+)/i)?.[1] || '0', 10);
        if (candPathPage === 2) return link.norm;
      }
    } catch {
      return null;
    }
    return null;
  }

  _findCollapsedVolumeLinks(doc, targetUrl) {
    if (!doc?.querySelectorAll || !targetUrl) return [];
    let base;
    try {
      base = new URL(targetUrl);
    } catch {
      return [];
    }
    const normTarget = normalizeUrl(targetUrl);
    const seen = new Set([normTarget]);
    const results = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const rawHref = a.getAttribute('href') || '';
      if (!rawHref || !rawHref.includes('?')) continue;
      const abs = resolveSafeHttpUrl(rawHref, targetUrl);
      if (!abs) continue;
      let u;
      try {
        u = new URL(abs);
      } catch {
        continue;
      }
      if (u.origin !== base.origin || u.pathname !== base.pathname) continue;
      const norm = normalizeUrl(abs);
      if (!norm || seen.has(norm)) continue;
      const text = normalizeSpaces(a.textContent || '');
      if (!text || text.length > 100 || !VOLUME_HEADING_RX.test(text)) continue;

      let hasDistinctNumericParam = false;
      for (const [k, v] of u.searchParams.entries()) {
        if (TAXONOMY_QUERY_KEY_RX.test(k) || /^(?:page|p|pg)$/i.test(k)) continue;
        if (/^\d+$/.test(v) && base.searchParams.get(k) !== v) {
          hasDistinctNumericParam = true;
          break;
        }
      }
      if (!hasDistinctNumericParam) continue;
      seen.add(norm);
      results.push({ url: norm, label: extractVolumeLabel(text, '', norm) });
    }
    return results;
  }

  async crawlConfirmedNextChapters(startDoc, startUrl, options = {}, signal) {
    return this._crawlChaptersFromNextLinks(startDoc, startUrl, options, signal);
  }

  async _crawlChaptersFromNextLinks(startDoc, startUrl, options = {}, signal) {
    const maxCrawl = Math.max(1, Math.min(300, Number(options.maxCrawlChapters) || 100));
    const baseOrigin = new URL(startUrl).origin;
    const customNextSelector = options.customNextSelector || '';
    const chapters = [];
    const visited = new Set();

    let curDoc = startDoc;
    let curUrl = normalizeUrl(startUrl);

    for (let step = 0; step < maxCrawl; step++) {
      if (signal?.aborted || !curUrl || visited.has(curUrl)) break;
      visited.add(curUrl);
      if (curDoc && options.pageDomCache) {
        options.pageDomCache.set(curUrl, curDoc);
      }

      const { chapterTitle } = this.extractChapterHeading(curDoc, {
        url: curUrl,
        displayTitle: `Capítulo ${chapters.length + 1}`
      });
      chapters.push({
        url: curUrl,
        numText: '',
        titleText: chapterTitle,
        dateText: '',
        displayTitle: chapterTitle,
        volume: extractVolumeLabel('', chapterTitle, curUrl),
        included: true
      });
      options.onCrawlProgress?.({
        count: chapters.length,
        title: chapterTitle,
        url: curUrl
      });

      const nextUrl = this._findNextChapterUrl(curDoc, curUrl, baseOrigin, customNextSelector);
      if (!nextUrl || visited.has(nextUrl)) break;
      try {
        curDoc = await fetchDocumentWithOptions(nextUrl, options, signal);
        curUrl = nextUrl;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        break;
      }
    }

    return chapters;
  }

  _writeDiagnostics(options, patch) {
    if (options && typeof options._smartDiagnostics === 'object' && options._smartDiagnostics !== null) {
      Object.assign(options._smartDiagnostics, patch);
    }
  }

  async loadSeries(inputUrl, options = {}, signal, preloadedDoc = null) {
    const smartDiagnostics = {};
    const passOptions = { ...options, _smartDiagnostics: smartDiagnostics };
    const result = await super.loadSeries(inputUrl, passOptions, signal, preloadedDoc);
    return {
      ...result,
      smartDiagnostics
    };
  }

  async collectAllChapters(indexDoc, targetUrl, options = {}, signal) {
    const customListSelector = (options.customListSelector || '').trim();
    const firstSeedUrl = (options.smartFirstChapterUrl || '').trim();
    const secondSeedUrl = (options.smartSecondChapterUrl || '').trim();
    const extractionMode = options.extractionMode || 'auto';
    const customNextSelector = (options.customNextSelector || '').trim();

    if (customListSelector) {
      const superOpts = { ...options, _usedCustomListFallback: false };
      const collected = await super.collectAllChapters(indexDoc, targetUrl, superOpts, signal);
      this._writeDiagnostics(options, {
        extractionMode,
        confidence: collected.length >= 2 ? 'high' : 'none',
        reason: 'custom_selector',
        usedStrategy: 'custom-selector',
        candidates: [],
        hiddenTabHint: detectHiddenChapterTab(indexDoc),
        rssFeeds: extractRssFeedLinks(indexDoc, targetUrl)
      });
      const usedCustom = !superOpts._usedCustomListFallback;
      return usedCustom ? collected : ensureAscendingChapterOrder(collected, false);
    }

    // Seed URL path (user-provided 1st chapter reference)
    if (firstSeedUrl) {
      let seedRes = inferChaptersFromSeed(indexDoc, targetUrl, firstSeedUrl, secondSeedUrl);
      if (!seedRes.found || seedRes.chapters.length < 2) {
        const nonLinkSeedRes = inferChaptersFromNonLinkRowsAndSeed(indexDoc, firstSeedUrl);
        if (nonLinkSeedRes.found && nonLinkSeedRes.chapters.length >= 2) {
          seedRes = nonLinkSeedRes;
        }
      }
      if (seedRes.found && seedRes.chapters.length >= 2) {
        options.onLog?.(
          `[SMART] Lista inferida pela URL de referência (${seedRes.strategy}, ${seedRes.chapters.length} capítulos, confiança=${seedRes.confidence}).`,
          'info'
        );
        this._writeDiagnostics(options, {
          extractionMode,
          confidence: seedRes.confidence,
          reason: seedRes.strategy,
          usedStrategy: seedRes.strategy,
          suggestedSelector: seedRes.selector || '',
          seedUrl: firstSeedUrl,
          candidates: [
            serializeCandidate({
              id: 'seed_1',
              source: seedRes.strategy,
              label: seedRes.selector || 'Seed URL',
              selector: seedRes.selector,
              chapters: seedRes.chapters,
              sampleTitles: seedRes.sampleTitles,
              coherence: 0.9
            })
          ],
          hiddenTabHint: detectHiddenChapterTab(indexDoc),
          rssFeeds: extractRssFeedLinks(indexDoc, targetUrl)
        });
        return seedRes.chapters;
      }
      this._writeDiagnostics(options, {
        extractionMode,
        confidence: 'none',
        reason: 'seed_not_in_index',
        seedNotFoundInIndex: true,
        seedUrl: firstSeedUrl,
        candidates: [],
        hiddenTabHint: detectHiddenChapterTab(indexDoc),
        rssFeeds: extractRssFeedLinks(indexDoc, targetUrl)
      });
      if (extractionMode === 'manual') {
        return [];
      }
    }

    // Strict Manual mode: never run heuristic guessing without explicit selector / seed / next selector
    if (extractionMode === 'manual' && !customNextSelector) {
      options.onLog?.('[SMART] Modo Manual ativo sem seletor ou URL de referência — aguardando entrada do usuário.', 'info');
      this._writeDiagnostics(options, {
        extractionMode,
        confidence: 'none',
        reason: 'manual_mode_awaiting_input',
        usedStrategy: 'manual',
        candidates: [],
        hiddenTabHint: detectHiddenChapterTab(indexDoc),
        rssFeeds: extractRssFeedLinks(indexDoc, targetUrl)
      });
      return [];
    }

    const discovery = discoverListCandidates(indexDoc, targetUrl, options, {
      pageIndex: 0,
      knownPrefixes: new Set()
    });
    const best = discovery.bestCandidate;
    const isToc = this.isTableOfContents(
      indexDoc,
      targetUrl,
      {
        container: best?.container || null,
        links: best?.chapters || [],
        score: best?.score || 0,
        discovery
      },
      options
    );

    const serializedCandidates = (discovery.candidates || []).map(serializeCandidate).filter(Boolean);
    const nonLinkRows = detectNonLinkChapterRows(indexDoc);
    const nonLinkMeta = nonLinkRows.found
      ? {
          count: nonLinkRows.count,
          minNum: nonLinkRows.minNum,
          maxNum: nonLinkRows.maxNum,
          selector: nonLinkRows.selector,
          sampleTitles: nonLinkRows.sampleTitles
        }
      : null;

    const nonLinkBeatsWeakLinks =
      nonLinkRows.found &&
      (!best || (!best.isExplicit && !best.hasChapterSignals && nonLinkRows.count > (best.chapters?.length || 0)));

    if (!isToc || (best?.chapters?.length || 0) <= 1 || nonLinkBeatsWeakLinks) {
      if (nonLinkRows.found && discovery.autoSeedUrl) {
        const autoNonLink = inferChaptersFromNonLinkRowsAndSeed(indexDoc, discovery.autoSeedUrl);
        if (autoNonLink.found && autoNonLink.chapters.length >= 2) {
          options.onLog?.(
            `[SMART] Combinados ${nonLinkRows.count} capítulos JS com link "Começar a ler" (${discovery.autoSeedUrl}) -> ${autoNonLink.chapters.length} capítulos.`,
            'info'
          );
          this._writeDiagnostics(options, {
            extractionMode,
            confidence: 'high',
            reason: 'nonlink_rows_auto_seed',
            usedStrategy: 'nonlink-rows-auto-seed',
            autoSeedUrl: discovery.autoSeedUrl,
            suggestedSelector: autoNonLink.selector || '',
            nonLinkRows: nonLinkMeta,
            candidates: serializedCandidates,
            hiddenTabHint: discovery.hiddenTabHint,
            rssFeeds: discovery.rssFeeds
          });
          return autoNonLink.chapters;
        }
      }

      if (
        nonLinkRows.found ||
        discovery.autoSeedUrl ||
        (discovery.hiddenTabHint && (!best || best.chapters.length === 0))
      ) {
        options.onLog?.(
          nonLinkRows.found
            ? `[SMART] Detectados ${nonLinkRows.count} capítulos sem link direto (<a href>) — aguardando URL do 1º capítulo.`
            : '[SMART] Página de índice sem links diretos de capítulos — aguardando URL do 1º capítulo.',
          'info'
        );
        this._writeDiagnostics(options, {
          extractionMode,
          confidence: 'none',
          reason: nonLinkRows.found ? 'js_chapter_rows_need_seed' : 'series_index_needs_seed',
          usedStrategy: 'none',
          nonLinkRows: nonLinkMeta,
          candidates: serializedCandidates,
          hiddenTabHint: discovery.hiddenTabHint,
          rssFeeds: discovery.rssFeeds,
          autoSeedUrl: discovery.autoSeedUrl || ''
        });
        return [];
      }

      const proseRoot = this.findChapterContentRoot(indexDoc);
      const proseChars = proseRoot ? normalizeSpaces(proseRoot.textContent).length : 0;
      const contentImgs = proseRoot?.querySelectorAll ? proseRoot.querySelectorAll('img').length : 0;

      if (proseChars >= 120 || contentImgs >= 3) {
        if (options.crawlNextLinks !== false) {
          const baseOrigin = new URL(targetUrl).origin;
          const nextCandidate = findNextChapterCandidate(indexDoc, targetUrl, baseOrigin, customNextSelector);

          if (nextCandidate) {
            if (options.smartConfirmNext === true && !options._confirmedNextCrawl) {
              const verification = await verifyNextChapterCandidate(indexDoc, targetUrl, nextCandidate, options, signal);
              const singleTitle =
                this.extractChapterHeading(indexDoc, { url: targetUrl, displayTitle: 'Capítulo 1' }).chapterTitle ||
                'Capítulo 1';
              const { nextDoc: _unusedNextDoc, ...cleanVerif } = verification;
              options.onLog?.(
                `[SMART] Página única com candidato a "Próximo" (${cleanVerif.nextUrl}) — aguardando confirmação do usuário.`,
                'info'
              );
              this._writeDiagnostics(options, {
                extractionMode,
                confidence: 'ambiguous',
                reason: 'next_link_confirmation',
                usedStrategy: 'next-link-pending',
                nextCandidate: cleanVerif,
                candidates: serializedCandidates,
                hiddenTabHint: discovery.hiddenTabHint,
                rssFeeds: discovery.rssFeeds
              });
              return [
                {
                  url: targetUrl,
                  numText: '1',
                  titleText: singleTitle,
                  dateText: '',
                  displayTitle: singleTitle,
                  volume: extractVolumeLabel('', singleTitle, targetUrl),
                  included: true
                }
              ];
            }
            return this._crawlChaptersFromNextLinks(indexDoc, targetUrl, options, signal);
          }
        }

        if (!isToc || (best?.chapters?.length || 0) === 0) {
          const singleTitle =
            this.extractChapterHeading(indexDoc, { url: targetUrl, displayTitle: 'Capítulo 1' }).chapterTitle ||
            'Capítulo 1';
          this._writeDiagnostics(options, {
            extractionMode,
            confidence: 'none',
            reason: 'single_page_no_next',
            usedStrategy: 'single-page',
            proseChars,
            candidates: serializedCandidates,
            hiddenTabHint: discovery.hiddenTabHint,
            rssFeeds: discovery.rssFeeds
          });
          return [
            {
              url: targetUrl,
              numText: '1',
              titleText: singleTitle,
              dateText: '',
              displayTitle: singleTitle,
              volume: extractVolumeLabel('', singleTitle, targetUrl),
              included: true
            }
          ];
        }
      }
    }

    const superOpts = { ...options, _usedCustomListFallback: false };
    const collected = await super.collectAllChapters(indexDoc, targetUrl, superOpts, signal);

    // Collect collapsed same-page volume-accordion links and exclude the toggle links themselves from chapters
    const volumeLinks = this._findCollapsedVolumeLinks(indexDoc, targetUrl);
    if (volumeLinks.length > 0 && collected.length > 0) {
      const volumeUrlSet = new Set(volumeLinks.map((v) => v.url));
      const baseFiltered = collected.filter((c) => !volumeUrlSet.has(normalizeUrl(c.url)));
      collected.length = 0;
      collected.push(...baseFiltered);
      const seenUrls = new Set(collected.map((c) => normalizeUrl(c.url)));
      const maxVolFetches = Math.max(0, (this.maxIndexPages || 150) - 1);
      for (let i = 0; i < Math.min(volumeLinks.length, maxVolFetches); i++) {
        if (signal?.aborted) break;
        const volEntry = volumeLinks[i];
        try {
          const volDoc = await fetchDocumentWithOptions(volEntry.url, options, signal);
          const volChapters = this.collectChapterNodes(volDoc, volEntry.url, options, {
            pageIndex: i + 1,
            knownPrefixes: new Set()
          });
          for (const ch of volChapters) {
            const key = normalizeUrl(ch.url);
            if (seenUrls.has(key) || volumeUrlSet.has(key)) continue;
            seenUrls.add(key);
            collected.push({
              ...ch,
              volume: volEntry.label || ch.volume
            });
          }
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          options.onLog?.(
            `[PARSER] Volume ${volEntry.label} ignorado (${err.message}); preservando ${collected.length} capítulo(s).`,
            'warn'
          );
        }
      }
    }

    const ordered = ensureAscendingChapterOrder(collected, false);

    this._writeDiagnostics(options, {
      extractionMode,
      confidence: ordered.length === 0 ? 'none' : discovery.confidence,
      reason: ordered.length === 0 ? discovery.reason || 'no_list_found' : discovery.reason,
      usedStrategy: best?.source || 'none',
      suggestedSelector: best?.selector || '',
      candidates: serializedCandidates,
      hiddenTabHint: discovery.hiddenTabHint,
      rssFeeds: discovery.rssFeeds,
      autoSeedUrl: discovery.autoSeedUrl || ''
    });

    options.onLog?.(
      `[SMART] Estratégia="${best?.source || 'none'}", capítulos=${ordered.length}, confiança=${ordered.length === 0 ? 'none' : discovery.confidence} (${discovery.reason}).`,
      'debug'
    );

    return ordered;
  }

  /**
   * Readability-inspired prose container scorer with validation against link-heavy wrappers,
   * Innermost Node Wins refinement, and conservative sibling merging.
   */
  findChapterContentRoot(doc) {
    return findSmartContentRoot(doc, { allowSiblingMerge: true });
  }

  /**
   * Heuristic CSS selector scanner to prefill extraction selectors cleanly.
   */
  suggestSelectors({ indexDoc, chapterDoc = null, targetUrl = '' }) {
    const out = {
      listSelector: '',
      contentSelector: '',
      excludeSelector: '',
      listCount: 0,
      contentChars: 0,
      sampleChapterUrl: ''
    };

    if (indexDoc && targetUrl) {
      const selected = this._selectListCandidate(indexDoc, targetUrl, {});
      if (selected.links.length > 0) {
        out.sampleChapterUrl = selected.links[0].url;
        out.listSelector = selected.selector || buildReadableSelector(selected.container, indexDoc, 'a[href]');
        try {
          out.listCount = indexDoc.querySelectorAll(out.listSelector).length;
        } catch {
          out.listCount = selected.links.length;
        }
      }
    }

    if (chapterDoc) {
      const contentRoot = this.findChapterContentRoot(chapterDoc);
      if (contentRoot) {
        out.contentSelector = buildReadableSelector(contentRoot, chapterDoc);
        out.contentChars = normalizeSpaces(contentRoot.textContent).length;
        const noiseChecks = [
          '.nav-links',
          '.chapter-nav',
          '.post-navigation',
          '.sharedaddy',
          '.ads',
          '.advertisement',
          '.author-note',
          '.translator-note'
        ];
        const foundNoise = noiseChecks.filter((sel) => {
          try {
            return Boolean(contentRoot.querySelector(sel));
          } catch {
            return false;
          }
        });
        out.excludeSelector = foundNoise.join(', ');
      }
    }

    return out;
  }
}

export const genericHtmlParser = new GenericHtmlParser();
