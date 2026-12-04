/**
 * Privacy-safe DOM structural digest generation for optional AI page analysis.
 */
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
    if (links.length < 3 || links.length > 600) continue;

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
  for (const el of root.querySelectorAll('article, main, .chapter-content, .reading-content, .entry-content, section, div')) {
    if (list.length >= 12) break;
    if (el.querySelectorAll('p').length >= 2 || el.querySelectorAll('img').length >= 2) {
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
  existingExtraction = null
}) {
  const safeIndexUrl = resolveSafeHttpUrl(indexUrl) || '';
  const nonLink = indexDoc ? detectNonLinkChapterRows(indexDoc) : { found: false };
  const ctaLinks = [];
  const selectMenus = [];
  const paginationButtons = [];

  if (indexDoc?.querySelectorAll) {
    for (const a of indexDoc.querySelectorAll('a[href]')) {
      const t = normalizeSpaces(a.textContent || '');
      if (t && /(?:ler|read|start|come[çc]ar|cap[íi]tulo\s*1|chapter\s*1)/i.test(t) && t.length <= 80) {
        ctaLinks.push({
          text: t,
          href: (a.getAttribute('href') || '').slice(0, 120),
          selector: buildReadableSelector(a, indexDoc)
        });
        if (ctaLinks.length >= 4) break;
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

    for (const btn of indexDoc.querySelectorAll('button, .pagination a, a.next')) {
      const t = normalizeSpaces(btn.textContent || '');
      if (!t || t.length > 50) continue;
      if (/(?:mostrar|carregar|more|next|pr[óo]xim|p[áa]gina|page|\d+)/i.test(t)) {
        paginationButtons.push({
          tag: btn.tagName.toLowerCase(),
          text: t,
          selector: buildReadableSelector(btn, indexDoc)
        });
        if (paginationButtons.length >= 4) break;
      }
    }
  }

  const h1El = indexDoc?.querySelector?.('h1') || null;
  const coverHintEl =
    indexDoc?.querySelector?.('.thumb img, .cover img, .book-cover img, img[class*="cover"], img[itemprop="image"]') ||
    null;

  return {
    index: {
      url: safeIndexUrl,
      title: normalizeSpaces(indexDoc?.title || '').slice(0, 120),
      h1: normalizeSpaces(h1El?.textContent || '').slice(0, 120),
      metadataHints: {
        h1Selector: h1El ? buildReadableSelector(h1El, indexDoc) : '',
        coverSelector: coverHintEl ? buildReadableSelector(coverHintEl, indexDoc) : ''
      },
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
      paginationButtons
    },
    chapter: chapterDoc
      ? {
          url: resolveSafeHttpUrl(chapterUrl) || '',
          title: normalizeSpaces(chapterDoc.title || '').slice(0, 120),
          h1: normalizeSpaces(chapterDoc.querySelector?.('h1')?.textContent || '').slice(0, 120),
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
