/**
 * Privacy-safe DOM structural digest generation for optional AI page analysis.
 */
import { extractCommonMetadata } from '../parser/metadata-extractor.js';
import {
  NON_CHAPTER_ACTION_PATH_RX,
  NON_CHAPTER_FILE_EXT_RX,
  isSecondaryActionUrl,
  serializeSurgicalHtmlSnippet
} from '../parser/declarative-rule.js';
import { buildReadableSelector } from '../parser/selector-utils.js';
import {
  computeUrlTemplate,
  detectNonLinkChapterRows,
  findSmartContentRoot,
  isRelatedOrRecommendedContainer
} from '../smart/smart-extractor.js';
import { normalizeSpaces, resolveSafeHttpUrl } from '../text-utils.js';

export { NON_CHAPTER_ACTION_PATH_RX, NON_CHAPTER_FILE_EXT_RX };

function summarizeLinkClusters(doc, indexUrl) {
  if (!doc?.querySelectorAll) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(indexUrl).origin;
  } catch {
    return [];
  }

  const results = [];
  const root = doc.querySelector('main, article') || doc.body;
  if (!root) return [];

  const containers = Array.from(root.querySelectorAll('ul, ol, table, section, nav, aside, div'));
  const seenSelectors = new Set();

  for (const el of containers) {
    if (el.closest('header, footer, #comments, .comments, script, style, form')) continue;
    const links = Array.from(el.querySelectorAll('a[href]'))
      .map((a) => {
        const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
        if (!abs) return null;
        try {
          if (new URL(abs).origin !== baseOrigin) return null;
        } catch {
          return null;
        }
        const text = normalizeSpaces(a.textContent || '');
        const rawCls = typeof a.className === 'string' ? a.className : a.getAttribute?.('class') || '';
        const classes = rawCls
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 3)
          .join('.');
        return {
          el: a,
          abs,
          text,
          href: (a.getAttribute('href') || '').slice(0, 120),
          classes,
          isEmptyText: text.length === 0,
          isActionUrl: isSecondaryActionUrl(abs)
        };
      })
      .filter(Boolean);
    if (links.length < 3 || links.length > 5000) continue;

    // Skip bloated wrapper nodes covering too many links when a tighter descendant exists
    const hasTighter = Array.from(el.children).some((child) => child.querySelectorAll('a[href]').length >= links.length * 0.8);
    if (hasTighter && el.children.length <= 4) continue;

    const selector = buildReadableSelector(el, doc, 'a[href]') || el.tagName.toLowerCase();
    if (seenSelectors.has(selector)) continue;
    seenSelectors.add(selector);

    const emptyTextCount = links.filter((l) => l.isEmptyText).length;
    const actionLinkCount = links.filter((l) => l.isActionUrl).length;

    const rowCounts = new Map();
    for (const item of links) {
      const row = item.el.closest('li, tr, .chapter-item, .eph-num, .wp-manga-chapter');
      if (row && el.contains(row)) {
        rowCounts.set(row, (rowCounts.get(row) || 0) + 1);
      }
    }
    const multiLinkRowCount = Array.from(rowCounts.values()).filter((c) => c > 1).length;
    const multiLinkRows = rowCounts.size >= 2 && multiLinkRowCount / rowCounts.size >= 0.25;

    const templateCounts = new Map();
    for (const item of links) {
      const tpl = computeUrlTemplate(item.abs)?.template || '';
      if (tpl) templateCounts.set(tpl, (templateCounts.get(tpl) || 0) + 1);
    }
    const distinctTemplates = Array.from(templateCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([template, count]) => ({ template, count }));

    let primaryLinkSelectorHint = '';
    const containerSelector = selector.replace(/\s+a\[href\]$/i, '').trim();
    if ((multiLinkRows || actionLinkCount > 0 || emptyTextCount > 0) && containerSelector) {
      if (rowCounts.size >= 2 && el.querySelector('li')) {
        primaryLinkSelectorHint = `${containerSelector} li > a:first-of-type`;
      } else if (actionLinkCount > 0) {
        primaryLinkSelectorHint = `${selector}:not([href*="/pdf"])`;
      }
    }

    const heading = el.querySelector('h1, h2, h3, h4')?.textContent || '';
    const toSample = (l) => ({
      text: l.text.slice(0, 70),
      href: l.href,
      ...(l.classes ? { classes: l.classes } : {})
    });
    const rowForLink = (item) =>
      item?.el?.closest?.('li, tr, .chapter-item, .eph-num, .wp-manga-chapter') || item?.el?.parentElement || item?.el;
    const samples = links.slice(0, 2).map(toSample);
    const sampleLast = links.length > 3 ? links.slice(-2).map(toSample) : [];

    results.push({
      selector,
      count: links.length,
      emptyTextCount,
      actionLinkCount,
      multiLinkRows,
      distinctTemplates,
      ...(primaryLinkSelectorHint ? { primaryLinkSelectorHint } : {}),
      ariaLabel: normalizeSpaces(el.getAttribute?.('aria-label') || '').slice(0, 60),
      heading: normalizeSpaces(heading).slice(0, 60),
      isRelatedRegion: isRelatedOrRecommendedContainer(el),
      hasImages: Boolean(el.querySelector('img')),
      samples,
      ...(sampleLast.length > 0 ? { sampleLast } : {}),
      _firstRowEl: rowForLink(links[0]),
      _lastRowEl: links.length > 3 ? rowForLink(links[links.length - 1]) : null
    });
    if (results.length >= 16) break;
  }

  return results
    .sort((a, b) => {
      const aDiff = a.isRelatedRegion ? -1 : 1;
      const bDiff = b.isRelatedRegion ? -1 : 1;
      if (aDiff !== bDiff) return bDiff - aDiff;
      return b.count - a.count;
    })
    .slice(0, 8)
    .map((cluster, idx) => {
      const { _firstRowEl, _lastRowEl, ...clean } = cluster;
      if (idx < 4 && !clean.isRelatedRegion && _firstRowEl) {
        const firstHtml = serializeSurgicalHtmlSnippet(_firstRowEl, {
          maxDepth: 3,
          maxChildren: 6,
          maxTextLen: 60,
          maxChars: 550
        });
        if (firstHtml) clean.sampleFirstHtml = firstHtml;
        if (_lastRowEl && _lastRowEl !== _firstRowEl) {
          const lastHtml = serializeSurgicalHtmlSnippet(_lastRowEl, {
            maxDepth: 3,
            maxChildren: 6,
            maxTextLen: 60,
            maxChars: 450
          });
          if (lastHtml) clean.sampleLastHtml = lastHtml;
        }
      }
      return clean;
    });
}

function summarizeProseCandidates(doc) {
  if (!doc?.querySelectorAll) return [];
  const root = doc.body;
  if (!root) return [];

  const smartRoot = findSmartContentRoot(doc, { allowSiblingMerge: false });
  const list = [];
  const seen = new Set();

  const pushCandidate = (el, isHeuristicWinner = false) => {
    if (!el || el.nodeType !== 1 || el.closest('header, footer, nav, aside, #comments, .comments')) return;
    const selector = buildReadableSelector(el, doc) || el.tagName.toLowerCase();
    if (seen.has(selector)) return;
    const text = normalizeSpaces(el.textContent || '');
    if (text.length < 80) return;
    const linkChars = Array.from(el.querySelectorAll('a')).reduce((s, a) => s + normalizeSpaces(a.textContent).length, 0);
    seen.add(selector);
    list.push({
      selector,
      chars: text.length,
      paragraphs: el.querySelectorAll('p').length,
      images: el.querySelectorAll('img').length,
      linkDensity: Number((linkChars / Math.max(1, text.length)).toFixed(2)),
      heuristicWinner: isHeuristicWinner,
      excerpt: text.slice(0, 110),
      ...(list.length < 2
        ? {
            sampleHtml: serializeSurgicalHtmlSnippet(el, {
              maxDepth: 3,
              maxChildren: 8,
              maxTextLen: 70,
              maxChars: 600
            })
          }
        : {})
    });
  };

  if (smartRoot) pushCandidate(smartRoot, true);
  for (const el of root.querySelectorAll(
    'article, main, .chapter-content, .reading-content, .entry-content, section, div'
  )) {
    if (list.length >= 12) break;
    const pCount = el.querySelectorAll('p').length;
    const imgCount = el.querySelectorAll('img').length;
    const hasDivProse =
      pCount < 2 &&
      el.querySelectorAll('div').length >= 4 &&
      Array.from(el.querySelectorAll('div')).filter(
        (d) => !d.querySelector('p, div, ul, ol, table') && normalizeSpaces(d.textContent).length >= 15
      ).length >= 4;
    const rawTxt = el.textContent || '';
    const hasNewlineProse =
      pCount < 2 && (rawTxt.match(/\r?\n/g) || []).length >= 3 && normalizeSpaces(rawTxt).length >= 280;
    if (pCount >= 2 || imgCount >= 2 || hasDivProse || hasNewlineProse) {
      pushCandidate(el, false);
    }
  }
  return list.slice(0, 5);
}

/**
 * Generates a compact, privacy-safe structural digest (~2-5 KB) of the index page
 * and optionally a chapter page without cookies, credentials, scripts, or full prose.
 */
export function buildAiDomDigest({
  indexDoc,
  indexUrl,
  chapterDoc = null,
  chapterUrl = '',
  userHint = '',
  existingExtraction = null,
  depthMode = 'eco'
}) {
  const safeIndexUrl = resolveSafeHttpUrl(indexUrl) || '';
  const nonLink = indexDoc ? detectNonLinkChapterRows(indexDoc) : { found: false };
  const ctaLinks = [];
  const selectMenus = [];
  const paginationButtons = [];

  if (indexDoc?.querySelectorAll) {
    for (const a of indexDoc.querySelectorAll('a[href]')) {
      const t = normalizeSpaces(a.textContent || '');
      if (
        t &&
        /(?:ler|read|start|come[çc]ar|cap[íi]tulo\s*1|chapter\s*1|latest|last\s+chapter|[úu]ltim[ao]\s+cap|newest|最新)/i.test(t) &&
        t.length <= 80
      ) {
        ctaLinks.push({
          text: t,
          href: (a.getAttribute('href') || '').slice(0, 120),
          selector: buildReadableSelector(a, indexDoc)
        });
        if (ctaLinks.length >= 6) break;
      }
    }

    for (const sel of indexDoc.querySelectorAll('select')) {
      const opts = Array.from(sel.querySelectorAll('option[value]')).filter((o) => (o.getAttribute('value') || '').trim());
      if (opts.length < 2) continue;
      selectMenus.push({
        selector: buildReadableSelector(sel, indexDoc),
        count: opts.length,
        samples: opts.slice(0, 3).map((o) => ({
          text: normalizeSpaces(o.textContent).slice(0, 60),
          value: (o.getAttribute('value') || '').slice(0, 100)
        }))
      });
      if (selectMenus.length >= 3) break;
    }

    for (const btn of indexDoc.querySelectorAll(
      'button, .pagination a, .c-pager a, .paginate a, nav[aria-label*="pag" i] a, a.next, a[href*="tab="]'
    )) {
      const t = normalizeSpaces(btn.textContent || '');
      if (!t || t.length > 50) continue;
      if (/(?:mostrar|carregar|more|next|pr[óo]xim|p[áa]gina|page|次へ|下一页|다음|table\s+of\s+contents|\d+)/i.test(t)) {
        paginationButtons.push({
          tag: btn.tagName.toLowerCase(),
          text: t,
          selector: buildReadableSelector(btn, indexDoc)
        });
        if (paginationButtons.length >= 6) break;
      }
    }
  }

  const h1El = indexDoc?.querySelector?.('h1') || null;
  const embeddedJsonSources = [];
  if (indexDoc?.querySelectorAll) {
    const pushJsonInventory = (sourceName, rawText) => {
      if (embeddedJsonSources.length >= 6) return;
      const trimmed = String(rawText || '').trim();
      if (!trimmed) return;
      try {
        const data = JSON.parse(trimmed);
        if (Array.isArray(data)) {
          embeddedJsonSources.push({
            source: sourceName,
            type: 'array',
            length: data.length,
            sampleKeys: data[0] && typeof data[0] === 'object' ? Object.keys(data[0]).slice(0, 12) : []
          });
        } else if (data && typeof data === 'object') {
          embeddedJsonSources.push({
            source: sourceName,
            type: 'object',
            keys: Object.keys(data).slice(0, 12)
          });
        }
      } catch {
        // Ignore malformed embedded JSON blocks
      }
    };
    const nextEl = indexDoc.querySelector('script#__NEXT_DATA__');
    if (nextEl) pushJsonInventory('__NEXT_DATA__', nextEl.textContent);
    let ldIdx = 0;
    for (const el of indexDoc.querySelectorAll('script[type="application/ld+json"]')) {
      pushJsonInventory(`ld+json[${ldIdx++}]`, el.textContent);
      if (ldIdx >= 2 || embeddedJsonSources.length >= 6) break;
    }
    let appIdx = 0;
    for (const el of indexDoc.querySelectorAll('script[type="application/json"]:not(#__NEXT_DATA__)')) {
      pushJsonInventory(`json[${appIdx++}]`, el.textContent);
      if (appIdx >= 3 || embeddedJsonSources.length >= 6) break;
    }
    const dataPageEl = indexDoc.querySelector('[data-page]');
    if (dataPageEl) pushJsonInventory('data-page', dataPageEl.getAttribute('data-page'));
  }
  const defaultMeta = indexDoc && safeIndexUrl ? extractCommonMetadata(indexDoc, safeIndexUrl) : {};
  const currentMetadata = {
    title: defaultMeta.title || '',
    author: defaultMeta.author || '<unknown>',
    synopsisChars: (defaultMeta.synopsis || '').length
  };
  const authorCandidates = [];
  const synopsisCandidates = [];
  if (indexDoc?.querySelectorAll) {
    const seenAuthorSel = new Set();
    for (const el of indexDoc.querySelectorAll(
      '[rel="author"], [class*="author" i], [itemprop="author"], [data-testid*="author" i], a[href*="/author/"], a[href*="/authors/"], a[href*="/autor/"], a[href*="/writer/"]'
    )) {
      if (el.closest('header, footer, nav, aside, #comments, .comments, [class*="related" i]')) continue;
      const text = normalizeSpaces(el.textContent || '');
      if (!text || text.length > 80) continue;
      const selector = buildReadableSelector(el, indexDoc);
      if (!selector || seenAuthorSel.has(selector)) continue;
      seenAuthorSel.add(selector);
      authorCandidates.push({ selector, text });
      if (authorCandidates.length >= 4) break;
    }

    const seenSynSel = new Set();
    for (const el of indexDoc.querySelectorAll(
      '[itemprop="description"], [class*="synopsis" i], [class*="description" i], [class*="summary" i], [class*="abstract" i]'
    )) {
      if (el.closest('header, footer, nav, aside, #comments, .comments')) continue;
      const text = normalizeSpaces(el.textContent || '');
      if (text.length < 40) continue;
      const selector = buildReadableSelector(el, indexDoc);
      if (!selector || seenSynSel.has(selector)) continue;
      seenSynSel.add(selector);
      synopsisCandidates.push({ selector, excerpt: text.slice(0, 100) });
      if (synopsisCandidates.length >= 2) break;
    }
  }
  let headerHtml = '';
  if (
    h1El &&
    (currentMetadata.author === '<unknown>' || currentMetadata.synopsisChars < 40)
  ) {
    let headerContainer = h1El.parentElement || h1El.closest?.('header, section, article, main, div');
    if (
      headerContainer &&
      normalizeSpaces(headerContainer.textContent || '').length < 200 &&
      headerContainer.parentElement &&
      !/^(?:BODY|HTML)$/i.test(headerContainer.parentElement.tagName || '')
    ) {
      headerContainer = headerContainer.parentElement;
    }
    if (headerContainer) {
      headerHtml = serializeSurgicalHtmlSnippet(headerContainer, {
        maxDepth: depthMode === 'deep' ? 4 : 3,
        maxChildren: depthMode === 'deep' ? 12 : 10,
        maxTextLen: 80,
        maxChars: depthMode === 'deep' ? 1400 : 1000
      });
    }
  }

  const nextPagEl = indexDoc?.querySelector?.(
    'a[rel="next"], .pagination a.next, .nav-links a.next, [class*="pager" i] a[class*="next" i], [class*="paginate" i] a[class*="next" i]'
  );
  let hasClientSidePagination = false;
  let latestChapterUrl = '';
  let totalChapterCountHint = 0;
  if (indexDoc?.querySelectorAll) {
    for (const box of indexDoc.querySelectorAll(
      '.pagination, .pager, [class*="pagination" i], [class*="pager" i], nav[aria-label*="pag" i]'
    )) {
      if (box.querySelector('button')) {
        hasClientSidePagination = true;
        break;
      }
    }
    for (const cta of ctaLinks) {
      if (/(?:latest|last\s+chapter|[úu]ltim[ao]\s+cap|newest|最新)/i.test(cta.text) && cta.href) {
        latestChapterUrl = resolveSafeHttpUrl(cta.href, safeIndexUrl) || '';
        if (latestChapterUrl) break;
      }
    }
    const bodyText = normalizeSpaces(indexDoc.body?.textContent || '').slice(0, 6000);
    const ofMatch = bodyText.match(/\d{1,3}\s*[–—-]\s*\d{1,4}\s+(?:of|de)\s+(\d{2,5})\b/i);
    if (ofMatch) {
      totalChapterCountHint = parseInt(ofMatch[1], 10) || 0;
    }
  }
  const paginationHints = {
    nextPageUrl: nextPagEl?.getAttribute?.('href') ? resolveSafeHttpUrl(nextPagEl.getAttribute('href'), safeIndexUrl) || '' : '',
    hasLoadMoreButton: paginationButtons.some((b) => /(?:load|more|carregar|mostrar)/i.test(b.text)),
    hasClientSidePagination,
    latestChapterUrl,
    totalChapterCountHint,
    volumeAccordionCount: indexDoc
      ? Array.from(indexDoc.querySelectorAll('a[href*="?"]')).filter((a) => {
          const t = normalizeSpaces(a.textContent || '');
          return t.length <= 80 && /\b(?:vol(?:ume)?\.?\s*\d+|book\s*\d+|livro\s*\d+)/i.test(t);
        }).length
      : 0
  };

  const chapterH1El = chapterDoc?.querySelector?.('h1') || null;
  const chapterH1InHeader = Boolean(chapterH1El?.closest?.('header, nav'));
  const chapterH2El =
    !chapterH1El || chapterH1InHeader
      ? chapterDoc?.querySelector?.('h2[class*="episode" i], h2[class*="chapter" i], main h2, article h2') || null
      : null;

  return {
    index: {
      url: safeIndexUrl,
      title: normalizeSpaces(indexDoc?.title || '').slice(0, 120),
      h1: normalizeSpaces(h1El?.textContent || '').slice(0, 120),
      metadataHints: {
        h1Selector: h1El ? buildReadableSelector(h1El, indexDoc) : '',
        currentMetadata,
        ...(authorCandidates.length > 0 ? { authorCandidates } : {}),
        ...(synopsisCandidates.length > 0 ? { synopsisCandidates } : {}),
        ...(headerHtml ? { headerHtml } : {})
      },
      paginationHints,
      hasMain: Boolean(indexDoc?.querySelector?.('main')),
      hasArticle: Boolean(indexDoc?.querySelector?.('article')),
      linkClusters: indexDoc && safeIndexUrl ? summarizeLinkClusters(indexDoc, safeIndexUrl) : [],
      nonLinkChapterRows: nonLink.found
        ? {
            count: nonLink.count,
            minNum: nonLink.minNum,
            maxNum: nonLink.maxNum,
            selector: nonLink.selector,
            sampleTitles: nonLink.sampleTitles.slice(0, 3)
          }
        : null,
      ctaLinks,
      selectMenus,
      paginationButtons,
      ...(embeddedJsonSources.length > 0 ? { embeddedJsonSources } : {})
    },
    chapter: chapterDoc
      ? {
          url: resolveSafeHttpUrl(chapterUrl) || '',
          ...(chapterDoc._wpbRenderedByTab ? { renderedByTab: true } : {}),
          title: normalizeSpaces(chapterDoc.title || '').slice(0, 120),
          h1: normalizeSpaces(chapterH1El?.textContent || '').slice(0, 120),
          ...(chapterH2El
            ? {
                h2: normalizeSpaces(chapterH2El.textContent || '').slice(0, 120),
                h2Selector: buildReadableSelector(chapterH2El, chapterDoc)
              }
            : {}),
          proseCandidates: summarizeProseCandidates(chapterDoc),
          nextCandidates: Array.from(chapterDoc.querySelectorAll?.('a[href], button') || [])
            .filter((el) => {
              const t = normalizeSpaces(el.textContent || el.getAttribute?.('aria-label') || '');
              return Boolean(t && t.length <= 40 && /(?:next|pr[óo]xim|seguinte|avan[çc]|»|›|→)/i.test(t));
            })
            .slice(0, 4)
            .map((el) => ({
              tag: el.tagName.toLowerCase(),
              text: normalizeSpaces(el.textContent || el.getAttribute?.('aria-label') || ''),
              href: (el.getAttribute?.('href') || '').slice(0, 120),
              selector: buildReadableSelector(el, chapterDoc)
            }))
        }
      : null,
    existingExtraction:
      existingExtraction && typeof existingExtraction === 'object'
        ? {
            parserId: String(existingExtraction.parserId || ''),
            parserName: normalizeSpaces(existingExtraction.parserName || ''),
            isDedicatedParser: Boolean(existingExtraction.isDedicatedParser),
            chapterCount: Number(existingExtraction.chapterCount) || 0
          }
        : null,
    userHint: normalizeSpaces(userHint || '').slice(0, 300)
  };
}

/**
 * Serializes a privacy-safe AI DOM digest into compact JSON for clipboard copy
 * (enabling manual workflows with external CLIs or chats without nativeMessaging).
 */
export function formatAiDigestForClipboard(digest) {
  if (!digest || typeof digest !== 'object') return '';
  try {
    return JSON.stringify(digest, null, 2);
  } catch {
    return '';
  }
}
