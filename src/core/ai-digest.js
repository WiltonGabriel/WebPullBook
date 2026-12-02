/**
 * Privacy-safe DOM structural digest generation for optional AI page analysis.
 */
import { buildReadableSelector } from './selector-utils.js';
import {
  detectNonLinkChapterRows,
  findSmartContentRoot,
  isRelatedOrRecommendedContainer
} from './smart-extractor.js';
import { normalizeSpaces, resolveSafeHttpUrl } from './text-utils.js';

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
    const links = Array.from(el.querySelectorAll('a[href]')).filter((a) => {
      const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
      if (!abs) return false;
      try {
        return new URL(abs).origin === baseOrigin;
      } catch {
        return false;
      }
    });
    if (links.length < 3 || links.length > 600) continue;

    // Skip bloated wrapper nodes covering too many links when a tighter descendant exists
    const hasTighter = Array.from(el.children).some((child) => child.querySelectorAll('a[href]').length >= links.length * 0.8);
    if (hasTighter && el.children.length <= 4) continue;

    const selector = buildReadableSelector(el, doc, 'a[href]') || el.tagName.toLowerCase();
    if (seenSelectors.has(selector)) continue;
    seenSelectors.add(selector);

    const heading = el.querySelector('h1, h2, h3, h4')?.textContent || '';
    const samples = links.slice(0, 3).map((a) => ({
      text: normalizeSpaces(a.textContent).slice(0, 70),
      href: (a.getAttribute('href') || '').slice(0, 120)
    }));

    results.push({
      selector,
      count: links.length,
      ariaLabel: normalizeSpaces(el.getAttribute?.('aria-label') || '').slice(0, 60),
      heading: normalizeSpaces(heading).slice(0, 60),
      isRelatedRegion: isRelatedOrRecommendedContainer(el),
      hasImages: Boolean(el.querySelector('img')),
      samples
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
    .slice(0, 8);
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
      excerpt: text.slice(0, 110)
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
export function buildAiDomDigest({ indexDoc, indexUrl, chapterDoc = null, chapterUrl = '', userHint = '' }) {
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

  return {
    index: {
      url: safeIndexUrl,
      title: normalizeSpaces(indexDoc?.title || '').slice(0, 120),
      h1: normalizeSpaces(indexDoc?.querySelector?.('h1')?.textContent || '').slice(0, 120),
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
    userHint: normalizeSpaces(userHint || '').slice(0, 300)
  };
}
