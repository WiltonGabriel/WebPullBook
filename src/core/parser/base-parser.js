/**
 * Abstract BaseParser (Template Method) and chapter download/sanitization helper.
 */
import { extractChapterIllustrations } from '../cache-store.js';
import { HtmlSanitizer, extractHiddenClassesFromStyles, serializeChapterXhtml } from '../sanitizer/sanitizer.js';
import {
  extractChapterWithDeclarativeRule,
  extractChaptersFromSameOriginApi,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  resolveCustomContentRoot
} from './declarative-rule.js';
import {
  extractCleanHeadingText,
  extractCommonMetadata,
  extractDlMetadata,
  extractJsonLdMetadata
} from './metadata-extractor.js';
import { isLoadingPlaceholderText } from './parser-helpers.js';
import { detectPuaObfuscation, normalizeAuthorName, normalizeSpaces, normalizeUrl, resolveSafeHttpUrl } from '../text-utils.js';
import {
  canUseTabScripting,
  fetchDocumentWithOptions,
  fetchRenderedTabDocument,
  fetchWithRetry,
  isAntiBotChallengeDocument,
  isRateLimitDocument
} from '../network/net-fetcher.js';

function compileStripRegexList(rawPatterns) {
  const lines = String(rawPatterns || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const compiled = [];
  for (const line of lines) {
    const rxMatch = line.match(/^\/(.+)\/([gimsuy]*)$/);
    try {
      if (rxMatch) {
        const flags = rxMatch[2].includes('g') ? rxMatch[2] : `${rxMatch[2]}g`;
        compiled.push(new RegExp(rxMatch[1], flags));
      } else {
        const escaped = line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        compiled.push(new RegExp(escaped, 'gi'));
      }
    } catch {
      // Skip malformed user regex cleanly
    }
  }
  return compiled;
}

const SKIP_REPLACE_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE']);

/**
 * Parses newline-separated per-book Find & Replace / Glossary rules.
 * Supports `Find => Replace` (literal) and `/pattern/flags => Replace` (regex).
 */
export function parseTextReplacements(rawText) {
  const raw = String(rawText || '');
  if (!raw.trim()) return [];
  const rules = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const sepIdx = trimmed.indexOf('=>');
    if (sepIdx <= 0) continue;
    const findPart = trimmed.slice(0, sepIdx).trim();
    const replacePart = trimmed.slice(sepIdx + 2).replace(/^ /, '');
    if (!findPart) continue;
    const rxMatch = findPart.match(/^\/(.+)\/([gimsuy]*)$/);
    if (rxMatch) {
      const safeFlags = rxMatch[2].includes('g') ? rxMatch[2] : `${rxMatch[2]}g`;
      try {
        rules.push({ regex: new RegExp(rxMatch[1], safeFlags.replace(/y/g, '')), replace: replacePart });
      } catch {
        // Ignore invalid regex rules
      }
    } else {
      rules.push({ literal: findPart, replace: replacePart });
    }
  }
  return rules;
}

/**
 * Applies per-book Find & Replace / Glossary rules across sanitized text nodes
 * without touching `<script>`, `<style>`, `<code>`, or `<pre>` blocks.
 */
export function applyCustomTextReplacements(nodes, rawText) {
  if (!rawText || !Array.isArray(nodes) || nodes.length === 0) return 0;
  const rules = parseTextReplacements(rawText);
  if (rules.length === 0) return 0;
  let replacements = 0;

  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      let txt = node.nodeValue || '';
      if (!txt) return;
      let changed = false;
      for (const r of rules) {
        if (r.regex) {
          r.regex.lastIndex = 0;
          if (r.regex.test(txt)) {
            r.regex.lastIndex = 0;
            txt = txt.replace(r.regex, r.replace);
            changed = true;
            replacements++;
          }
        } else if (txt.includes(r.literal)) {
          txt = txt.split(r.literal).join(r.replace);
          changed = true;
          replacements++;
        }
      }
      if (changed) node.nodeValue = txt;
      return;
    }
    const tag = String(node.tagName || '').toUpperCase();
    if (SKIP_REPLACE_TAGS.has(tag)) return;
    if (node.childNodes) {
      for (const child of Array.from(node.childNodes)) {
        walk(child);
      }
    }
  };

  for (const n of nodes) walk(n);
  return replacements;
}

const BLOCK_STRIP_TAGS = new Set(['p', 'div', 'blockquote', 'li', 'figcaption']);

export function applyCustomTextStripPatterns(nodes, rawPatterns) {
  if (!rawPatterns || !Array.isArray(nodes) || nodes.length === 0) return;
  const lines = String(rawPatterns)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const regexes = compileStripRegexList(rawPatterns);
  if (regexes.length === 0) return;

  const isWholeBlockPattern = lines.map((line) => {
    const rxMatch = line.match(/^\/(.+)\/([gimsuy]*)$/);
    return !rxMatch || (rxMatch[1].startsWith('^') && rxMatch[1].endsWith('$'));
  });

  const stripTextNodes = (root) => {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) {
      let txt = root.nodeValue || '';
      for (const rx of regexes) {
        rx.lastIndex = 0;
        txt = txt.replace(rx, '');
      }
      root.nodeValue = txt;
      return;
    }
    if (root.childNodes) {
      for (const child of Array.from(root.childNodes)) {
        stripTextNodes(child);
      }
    }
  };

  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const tag = node?.tagName?.toLowerCase() || '';
    const hasMedia =
      tag === 'img' ||
      tag === 'svg' ||
      tag === 'hr' ||
      tag === 'br' ||
      Boolean(node.querySelector?.('img, svg, hr, br'));

    // Whole-block boilerplate check (handles formatted notes like <p><strong>Translator:</strong> Name</p>)
    if (!hasMedia && BLOCK_STRIP_TAGS.has(tag)) {
      const fullText = normalizeSpaces(node.textContent || '');
      let dropWhole = false;
      for (let r = 0; r < regexes.length; r++) {
        const rx = regexes[r];
        rx.lastIndex = 0;
        if (!rx.test(fullText)) continue;
        rx.lastIndex = 0;
        const remainder = fullText.replace(rx, '').trim();
        if (isWholeBlockPattern[r] || !/[\p{L}\p{N}]/u.test(remainder)) {
          if (!/[\p{L}\p{N}]/u.test(remainder)) {
            dropWhole = true;
            break;
          }
        }
      }
      if (dropWhole) {
        nodes.splice(i, 1);
        continue;
      }
    }

    stripTextNodes(node);
    if (!hasMedia && !normalizeSpaces(node.textContent || '')) {
      nodes.splice(i, 1);
    }
  }
}

/**
 * Abstract base class for all site-agnostic WebPullBook parser adapters.
 * Implements the Template Method pattern for series resolution, metadata extraction,
 * index pagination, chapter extraction, and sanitization.
 */
export class BaseParser {
  constructor({ id, name, maxIndexPages = 20 }) {
    this.id = id;
    this.name = name;
    this.maxIndexPages = maxIndexPages;
  }

  getIndexWaitSelector() {
    return '';
  }

  getChapterWaitSelector() {
    return '';
  }

  requiresTabForChapters() {
    return false;
  }

  /**
   * Return confidence score 0..100 for how well this parser matches the given DOM.
   */
  matchScore(_doc, _url) {
    return 0;
  }

  async resolveIndexDocument(inputUrl, doc, _signal, _options = {}) {
    return { targetUrl: normalizeUrl(inputUrl), doc };
  }

  /**
   * Extract JSON-LD schema.org Book / Article metadata if embedded in the page.
   */
  extractJsonLdMetadata(doc) {
    return extractJsonLdMetadata(doc);
  }

  _extractDlMetadata(doc) {
    return extractDlMetadata(doc);
  }

  extractCommonMetadata(doc, targetUrl) {
    return extractCommonMetadata(doc, targetUrl, {
      jsonLd: this.extractJsonLdMetadata(doc),
      dlMeta: this._extractDlMetadata(doc)
    });
  }

  /**
   * Subclasses override to add layout-specific metadata fields.
   */
  extractSiteMetadata(_doc, _targetUrl) {
    return {};
  }

  /**
   * Subclasses override to return normalized chapter entries from one index page.
   */
  collectChapterNodes(_doc, _targetUrl, _options) {
    return [];
  }

  /**
   * Shared custom CSS list-selector extraction (with Declarative Rule v2 filters & title cleanup)
   * so manual and AI overrides work consistently across every adapter.
   */
  collectChaptersByCustomSelector(doc, targetUrl, selector, options = {}) {
    return extractChaptersWithDeclarativeRule(doc, targetUrl, {
      listSelector: selector,
      urlIncludeRegex: options.customUrlIncludeRegex,
      urlExcludeRegex: options.customUrlExcludeRegex,
      titleSelector: options.customTitleSelector,
      titleExcludeSelector: options.customTitleExcludeSelector,
      titleStripRegex: options.customTitleStripRegex,
      chapterOrder: options.customChapterOrder || 'auto'
    }).chapters;
  }

  findNextPageUrl(doc, currentUrl) {
    const nextEl = doc.querySelector(
      'a[rel="next"], .pagination a.next, .nav-links a.next, a.next.page-numbers'
    );
    const href = (nextEl?.getAttribute('href') || '').trim();
    const nextAbs = resolveSafeHttpUrl(href, currentUrl);
    if (!nextAbs) return null;
    try {
      const curParsed = new URL(currentUrl);
      const nextParsed = new URL(nextAbs);
      if (nextParsed.origin !== curParsed.origin) return null;
      const normNext = normalizeUrl(nextAbs);
      return normNext !== normalizeUrl(currentUrl) ? normNext : null;
    } catch {
      return null;
    }
  }

  async collectAllChapters(indexDoc, targetUrl, options = {}, signal) {
    let activeListSelector = (options.customListSelector || '').trim();
    const onLog = typeof options.onLog === 'function' ? options.onLog : null;

    if (options.customSameOriginApi) {
      const apiRes = await extractChaptersFromSameOriginApi(options.customSameOriginApi, targetUrl, { signal });
      if (apiRes.chapters.length > 0) {
        onLog?.(
          `[PARSER] API same-origin retornou ${apiRes.chapters.length} capítulo(s) em ${apiRes.pagesFetched} página(s).`,
          'debug'
        );
        return apiRes.chapters;
      }
      if (apiRes.error) {
        onLog?.(`[PARSER] Aviso API same-origin: ${apiRes.error}`, 'warn');
      }
    }
    const allChapters = [];
    const seenUrls = new Set();
    const visitedPages = new Set([normalizeUrl(targetUrl)]);
    const maxPages = this.maxIndexPages || 20;

    let pageDoc = indexDoc;
    let pageUrl = normalizeUrl(targetUrl);
    const knownPrefixes = new Set();

    for (let pageCount = 0; pageCount < maxPages; pageCount++) {
      let pageItems = [];
      if (activeListSelector) {
        if (pageCount === 0) {
          onLog?.(`[PARSER] Usando seletor CSS customizado de lista: "${activeListSelector}"`, 'debug');
        }
        pageItems = this.collectChaptersByCustomSelector(pageDoc, pageUrl, activeListSelector, options);
        if (pageItems.length === 0 && pageCount === 0) {
          const nativeItems = this.collectChapterNodes(pageDoc, pageUrl, options, {
            pageIndex: pageCount,
            knownPrefixes
          });
          if (nativeItems.length > 0) {
            onLog?.(
              `[PARSER] Seletor customizado "${activeListSelector}" retornou 0 capítulos — usando extração automática do adaptador (${nativeItems.length} encontrados).`,
              'warn'
            );
            pageItems = nativeItems;
            activeListSelector = '';
            if (options && typeof options === 'object') {
              options._usedCustomListFallback = true;
            }
          }
        }
      } else {
        pageItems = this.collectChapterNodes(pageDoc, pageUrl, options, { pageIndex: pageCount, knownPrefixes });
      }

      let addedThisPage = 0;
      for (const ch of pageItems) {
        const key = normalizeUrl(ch.url);
        if (seenUrls.has(key)) continue;
        seenUrls.add(key);
        allChapters.push(ch);
        addedThisPage += 1;
        try {
          const parts = new URL(key).pathname.split('/').filter(Boolean);
          if (parts.length > 1) knownPrefixes.add(`/${parts[0]}/`);
        } catch {
          // ignore
        }
      }

      // Stop paginating immediately if this page contributed 0 new chapters or reached maxPages
      // (avoids fetching maxPages + 1 only to discard it)
      if (pageItems.length === 0 || addedThisPage === 0 || pageCount + 1 >= maxPages) break;

      const nextUrl = this.findNextPageUrl(pageDoc, pageUrl);
      const normNext = nextUrl ? normalizeUrl(nextUrl) : '';
      if (!normNext || visitedPages.has(normNext)) break;
      visitedPages.add(normNext);
      pageUrl = normNext;
      try {
        pageDoc = await fetchDocumentWithOptions(normNext, options, signal);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        onLog?.(
          `[PARSER] Paginação interrompida em ${normNext} (${err.message}); preservando ${allChapters.length} capítulo(s) coletados.`,
          'warn'
        );
        break;
      }
    }

    return allChapters;
  }

  async loadSeries(inputUrl, options = {}, signal, preloadedDoc = null) {
    const initialUrl = normalizeUrl(inputUrl);
    const loadFetchOpts =
      Array.isArray(options.customDomSteps) && options.customDomSteps.length > 0
        ? { ...options, domSteps: options.customDomSteps }
        : options;
    const initialDoc = preloadedDoc || (await fetchDocumentWithOptions(initialUrl, loadFetchOpts, signal));
    let { targetUrl, doc: indexDoc } = await this.resolveIndexDocument(initialUrl, initialDoc, signal, options);
    let usedTabFallback = Boolean(
      options.renderWithTab ||
        options._usedTabFallback ||
        initialDoc?._wpbRenderedByTab ||
        indexDoc?._wpbRenderedByTab
    );
    let attemptedTabFallback = usedTabFallback;

    let allChapters = await this.collectAllChapters(indexDoc, targetUrl, options, signal);

    // If live DOM captured from the source tab yielded 0 chapters (e.g. still hydrating or mutated),
    // try a clean static HTTP fetch before falling back to SPA tab rendering.
    if (allChapters.length === 0 && indexDoc?._wpbFromSourceTab && !options.renderWithTab) {
      try {
        options.onLog?.(
          `[TAB] 0 capítulos no DOM da aba de origem -> tentando busca HTTP direta em ${targetUrl}`,
          'debug'
        );
        const fetchedDoc = await fetchWithRetry(targetUrl, {
          retries: options.maxRetries ?? 2,
          signal,
          onLog: options.onLog
        });
        const fetchedChapters = await this.collectAllChapters(fetchedDoc, targetUrl, options, signal);
        if (fetchedChapters.length > 0) {
          indexDoc = fetchedDoc;
          allChapters = fetchedChapters;
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    // Automatic SPA / dynamic DOM fallback if static HTML yielded 0 chapters (at most once)
    const deferFallback = Boolean(options._deferTabFallbackToRegistry);
    if (
      !deferFallback &&
      allChapters.length === 0 &&
      !usedTabFallback &&
      options.autoFallbackTab !== false &&
      canUseTabScripting()
    ) {
      attemptedTabFallback = true;
      try {
        const renderedDoc = await fetchRenderedTabDocument(targetUrl, {
          waitMs: options.renderWaitMs ?? 1100,
          preferOpenTab: options.preferOpenTabDom !== false,
          waitForSelector: this.getIndexWaitSelector(),
          onLog: options.onLog,
          signal
        });
        const retryChapters = await this.collectAllChapters(
          renderedDoc,
          targetUrl,
          { ...options, renderWithTab: true },
          signal
        );
        if (retryChapters.length > 0) {
          indexDoc = renderedDoc;
          allChapters = retryChapters;
          usedTabFallback = true;
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        // Keep empty list if fallback tab rendering fails
      }
    }

    const baseMeta = this.extractCommonMetadata(indexDoc, targetUrl);
    const siteMeta = this.extractSiteMetadata(indexDoc, targetUrl);
    const declarativeMeta = extractMetadataWithDeclarativeRule(indexDoc, targetUrl, {
      bookTitleSelector: options.customBookTitleSelector,
      authorSelector: options.customAuthorSelector,
      coverSelector: options.customCoverSelector,
      synopsisSelector: options.customSynopsisSelector
    });
    const metadata = { ...baseMeta, ...siteMeta, ...declarativeMeta };
    if (metadata.author && metadata.author !== '<unknown>') {
      metadata.author = normalizeAuthorName(metadata.author) || metadata.author;
    }

    const chapters = allChapters.map((ch, idx) => ({
      ...ch,
      id: `ch_${idx + 1}`,
      index: idx + 1,
      included: ch.included !== false,
      status: ch.status || 'pending',
      errorMsg: ''
    }));

    return {
      ...metadata,
      requiresTabRender: usedTabFallback || Boolean(this.requiresTabForChapters()),
      _usedTabFallback: usedTabFallback,
      _attemptedTabFallback: attemptedTabFallback,
      chapters
    };
  }

  findChapterContentRoot(doc) {
    for (const sel of ['.epcontent', '.chapter-content', '#chapter-content', '.reading-content', '.entry-content', 'article', 'main']) {
      const match = doc.querySelector(sel);
      if (match) return match;
    }
    return null;
  }

  extractChapterHeading(doc, chapter) {
    const semanticHeading =
      doc.querySelector('h1.entry-title, h1.post-title') ||
      doc.querySelector(
        'h2[class*="episode-title" i], h2[class*="chapter-title" i], h2[class*="chapter-heading" i], main [class*="episode-title" i], main [class*="chapter-title" i], main [class*="chapter-heading" i], article [class*="episode-title" i], article [class*="chapter-title" i], article [class*="chapter-heading" i]'
      );
    const semanticText = extractCleanHeadingText(semanticHeading);
    const h1El =
      doc.querySelector('article h1, main h1') ||
      Array.from(doc.querySelectorAll('h1')).find((el) => !el.closest('header, nav'));
    const h1Text = extractCleanHeadingText(h1El);
    const chosenTitle = semanticText || h1Text || chapter.displayTitle || chapter.url;
    const sub = normalizeSpaces(doc.querySelector('.cat-series')?.textContent);
    return {
      chapterTitle: chosenTitle,
      subtitle: sub || chapter.titleText || ''
    };
  }

  extractChapter(doc, chapter, options = {}) {
    const customSelector = (options.customContentSelector || '').trim();
    const contentRoot = (customSelector ? resolveCustomContentRoot(doc, customSelector) : null) ||
      this.findChapterContentRoot(doc);

    const heading = this.extractChapterHeading(doc, chapter);
    const declarativeChapter = extractChapterWithDeclarativeRule(doc, chapter, {
      chapterTitleSelector: options.customChapterTitleSelector
    });
    const chapterTitle =
      options.customChapterTitleSelector && declarativeChapter.chapterTitle
        ? declarativeChapter.chapterTitle
        : heading.chapterTitle;
    return { contentRoot, chapterTitle, subtitle: heading.subtitle };
  }

  async downloadChapter(chapter, options = {}, signal) {
    const onLog = typeof options.onLog === 'function' ? options.onLog : null;
    const preferOpenTab = options.preferOpenTabDom !== false;
    const useTabFirst = Boolean(options.renderWithTab || (chapter.tabId && preferOpenTab));
    let doc = options.pageDomCache?.get(chapter.url) || null;
    let docFromCache = false;
    let usedSpaFallback = false;
    const chapterWaitSelector = this.getChapterWaitSelector();
    if (doc) {
      docFromCache = true;
      onLog?.(`[NET] Reaproveitado DOM em memória: ${chapter.url}`, 'debug');
    } else if (useTabFirst) {
      onLog?.(`[SPA] Capturando capítulo via aba: ${chapter.url}`, 'debug');
      doc = await fetchRenderedTabDocument(chapter.url, {
        waitMs: options.renderWaitMs ?? 950,
        tabId: chapter.tabId ?? null,
        preferOpenTab,
        tabPool: options.tabPool || null,
        waitForSelector: chapterWaitSelector,
        scrollLazyImages: Boolean(options.scrollLazyImages),
        expectChapterContent: true,
        onLog,
        signal
      });
    } else {
      const maxRetries = Number.isFinite(Number(options.maxRetries))
        ? Math.max(0, Math.min(5, Number(options.maxRetries)))
        : 2;
      try {
        doc = await fetchWithRetry(chapter.url, { retries: maxRetries, signal, onLog });
      } catch (err) {
        if (
          options.autoFallbackTab !== false &&
          canUseTabScripting() &&
          !err.isRateLimit &&
          (err.status === 403 || err.status === 503)
        ) {
          onLog?.(`[SPA] HTTP ${err.status} em capítulo -> tentando via aba: ${chapter.url}`, 'debug');
          doc = await fetchRenderedTabDocument(chapter.url, {
            waitMs: options.renderWaitMs ?? 1100,
            tabId: chapter.tabId ?? null,
            preferOpenTab,
            tabPool: options.tabPool || null,
            waitForSelector: chapterWaitSelector,
            scrollLazyImages: Boolean(options.scrollLazyImages),
            expectChapterContent: true,
            onLog,
            signal
          });
          usedSpaFallback = true;
        } else {
          throw err;
        }
      }
    }

    const detectGenericWithDom = (targetDoc) => {
      if (
        this.id === 'generic-html' &&
        typeof options.detectChapterParser === 'function' &&
        (!options.parserId || options.parserId === 'auto') &&
        !String(options.customContentSelector || '').trim()
      ) {
        const detected = options.detectChapterParser(targetDoc, chapter.url);
        if (detected && detected.id && detected.id !== 'generic-html') {
          onLog?.(`[PARSER] Página detectada como "${detected.name}": ${chapter.url}`, 'debug');
          return detected;
        }
      }
      return this;
    };

    let activeParser = detectGenericWithDom(doc);
    let extracted = activeParser.extractChapter(doc, chapter, options);

    // Automatic SPA / dynamic DOM fallback if static fetch found no readable contentRoot (only once)
    const rawExtractedText = extracted?.contentRoot ? normalizeSpaces(extracted.contentRoot.textContent) : '';
    const rawExtractedImgs = extracted?.contentRoot ? extracted.contentRoot.querySelectorAll('img').length : 0;
    const isRawLoading = isLoadingPlaceholderText(rawExtractedText, rawExtractedImgs);
    const hasReadableTextOrMedia =
      Boolean(extracted?.contentRoot) &&
      !isRawLoading &&
      (rawExtractedText.length >= 25 || rawExtractedImgs > 0);
    if (
      !hasReadableTextOrMedia &&
      !useTabFirst &&
      !doc?._wpbRenderedByTab &&
      options.autoFallbackTab !== false &&
      canUseTabScripting()
    ) {
      onLog?.(`[SPA] Conteúdo curto/ausente no HTML estático -> re-tentando via aba: ${chapter.url}`, 'debug');
      try {
        const renderedDoc = await fetchRenderedTabDocument(chapter.url, {
          waitMs: options.renderWaitMs ?? 1100,
          tabId: chapter.tabId ?? null,
          preferOpenTab,
          tabPool: options.tabPool || null,
          waitForSelector: chapterWaitSelector,
          scrollLazyImages: Boolean(options.scrollLazyImages),
          expectChapterContent: true,
          onLog,
          signal
        });
        const retryParser = detectGenericWithDom(renderedDoc);
        const retryExtracted = retryParser.extractChapter(renderedDoc, chapter, options);
        if (retryExtracted?.contentRoot) {
          doc = renderedDoc;
          activeParser = retryParser;
          extracted = retryExtracted;
          usedSpaFallback = true;
        }
      } catch (err) {
        if (err?.name === 'AbortError' || err?.isAntiBotChallenge || err?.isRateLimit) {
          throw err;
        }
        // Proceed to error check below
      }
    }

    if (!extracted?.contentRoot) {
      if (isAntiBotChallengeDocument(doc)) {
        const err = new Error(
          `Verificação anti-bot (Cloudflare) detectada em ${chapter.url}. Abra a página em uma aba normal e tente novamente.`
        );
        err.status = 403;
        err.isAntiBotChallenge = true;
        throw err;
      }
      if (isRateLimitDocument(doc)) {
        const err = new Error(`Limite de requisições (rate limit) detectado em ${chapter.url}`);
        err.status = 429;
        err.isRateLimit = true;
        throw err;
      }
      const err = new Error(`Conteúdo do capítulo não encontrado em ${chapter.url}`);
      err.isNoContent = true;
      throw err;
    }

    const hiddenClasses = extractHiddenClassesFromStyles(doc);
    if (hiddenClasses.size > 0) {
      onLog?.(
        `[PARSE] ${hiddenClasses.size} classe(s) CSS oculta(s) filtrada(s) em "${chapter.displayTitle || chapter.url}"`,
        'debug'
      );
    }
    const sanitizer = new HtmlSanitizer({
      skipImages: Boolean(options.skipImages),
      removeNavLinks: options.removeNavLinks !== false,
      excludeSelector: options.customExcludeSelector || '',
      hiddenClasses,
      nextPrevUrls: options.nextPrevUrls || chapter.nextPrevUrls || null,
      chapterTitle: extracted.chapterTitle || ''
    });
    const sanitized = sanitizer.sanitize(extracted.contentRoot, chapter.url);
    applyCustomTextStripPatterns(sanitized.nodes, options.customStripPatterns);
    applyCustomTextReplacements(sanitized.nodes, options.customTextReplacements);

    const sanitizedText = sanitized.nodes.map((n) => n?.textContent || '').join(' ');
    if (isLoadingPlaceholderText(sanitizedText, sanitized.images.length)) {
      const err = new Error(
        `Conteúdo do capítulo ainda estava carregando (placeholder de carregamento detectado) em ${chapter.url}. Tente novamente ou ative o Modo Seguro.`
      );
      err.isNoContent = true;
      err.isLoadingPlaceholder = true;
      throw err;
    }

    if (doc && !docFromCache && options.pageDomCache) {
      options.pageDomCache.set(chapter.url, doc);
    }

    const puaInfo = detectPuaObfuscation(sanitizedText);
    if (puaInfo.isObfuscated) {
      onLog?.(
        `[PARSE] Aviso: possível ofuscação por fonte customizada (PUA/DRM) detectada em "${chapter.displayTitle || chapter.url}" (${puaInfo.puaCount}/${puaInfo.totalChars} caracteres).`,
        'warn'
      );
    }

    const pageMetadata = options.extractPageMetadata
      ? {
          ...activeParser.extractCommonMetadata(doc, chapter.url),
          ...activeParser.extractSiteMetadata(doc, chapter.url)
        }
      : null;

    const illustrations = extractChapterIllustrations(sanitized.nodes, {
      images: sanitized.images,
      chapterIndex: chapter?.index || 0,
      chapterTitle: extracted.chapterTitle || chapter?.displayTitle || '',
      chapterUrl: chapter?.url || ''
    });

    return {
      chapter,
      chapterTitle: extracted.chapterTitle,
      subtitle: extracted.subtitle,
      detectedParser: activeParser,
      ...(usedSpaFallback ? { usedTabFallback: true } : {}),
      ...(puaInfo.isObfuscated ? { hasFontObfuscation: true } : {}),
      ...(pageMetadata ? { pageMetadata } : {}),
      ...sanitized,
      illustrations,
      serialize(stylesheetHref, epub3, { popupFootnotes = false } = {}) {
        return serializeChapterXhtml({
          title: extracted.chapterTitle,
          subtitle: extracted.subtitle,
          xmlDoc: sanitized.xmlDoc,
          nodes: sanitized.nodes,
          stylesheetHref,
          epub3,
          popupFootnotes
        });
      }
    };
  }
}

export async function downloadAndParseChapter(chapter, parser, options = {}, signal) {
  return parser.downloadChapter(chapter, options, signal);
}
