/**
 * Sequential Next/Previous chapter link discovery and 1-hop lookahead verification
 * for Universal Smart Extractor chapter crawling.
 */
import { fetchDocumentWithOptions } from '../network/net-fetcher.js';
import { buildReadableSelector } from '../parser/selector-utils.js';
import { normalizeSpaces, normalizeUrl, resolveSafeHttpUrl } from '../text-utils.js';
import {
  NEXT_CHAPTER_EXACT_RX,
  NEXT_CHAPTER_PREFIX_RX,
  PREV_CHAPTER_RX,
  TAXONOMY_PATH_RX,
  computeUrlTemplate
} from './url-heuristics.js';
import { findSmartContentRoot } from './content.js';

function createSameOriginNavValidator(currentUrl, baseOrigin) {
  const normCurrent = normalizeUrl(currentUrl);
  return (href) => {
    const abs = resolveSafeHttpUrl(href, currentUrl);
    if (!abs) return null;
    try {
      const u = new URL(abs);
      if (u.origin !== baseOrigin || TAXONOMY_PATH_RX.test(u.pathname || '')) return null;
      const norm = normalizeUrl(abs);
      return norm && norm !== normCurrent ? norm : null;
    } catch {
      return null;
    }
  };
}

/**
 * Locates a candidate Next Chapter link using custom selector, <link rel="next">,
 * explicit nav classes, or safe textual patterns.
 */
export function findNextChapterCandidate(doc, currentUrl, baseOrigin, customNextSelector = '') {
  if (!doc || !currentUrl || !baseOrigin) return null;
  const validateHref = createSameOriginNavValidator(currentUrl, baseOrigin);

  // 1. User-specified custom Next selector
  if (customNextSelector && customNextSelector.trim()) {
    try {
      const customEl = doc.querySelector(customNextSelector.trim());
      const anchor = customEl?.tagName?.toLowerCase() === 'a' ? customEl : customEl?.querySelector?.('a[href]');
      const customUrl = validateHref(anchor?.getAttribute?.('href'));
      if (customUrl) {
        return {
          url: customUrl,
          label: normalizeSpaces(anchor.textContent || anchor.getAttribute('aria-label') || 'Next'),
          selector: customNextSelector.trim(),
          viaExplicit: true
        };
      }
    } catch {
      // Ignore invalid custom next selector
    }
  }

  // 2. Explicit <link rel="next"> or standard chapter navigation selectors
  const headNext = doc.querySelector?.('link[rel="next"][href]');
  const headUrl = validateHref(headNext?.getAttribute?.('href'));
  if (headUrl) {
    return { url: headUrl, label: 'rel="next"', selector: 'link[rel="next"]', viaExplicit: true };
  }

  const explicit = doc.querySelector?.(
    'a[rel="next"], .chapter-nav a.next, .nav-links a.next, .post-navigation .nav-next a, a[data-next-chapter]'
  );
  const explicitUrl = validateHref(explicit?.getAttribute?.('href'));
  if (explicitUrl) {
    return {
      url: explicitUrl,
      label: normalizeSpaces(explicit.textContent || explicit.getAttribute('aria-label') || 'Next'),
      selector: buildReadableSelector(explicit, doc),
      viaExplicit: true
    };
  }

  // 3. Textual / aria-label / title match outside noisy areas
  for (const a of doc.querySelectorAll?.('a[href]') || []) {
    if (a.closest('#comments, .comments, footer, .sidebar, #sidebar')) continue;
    const label = normalizeSpaces(a.textContent);
    const aria = normalizeSpaces(a.getAttribute('aria-label') || a.getAttribute('title') || '');
    const isExact = NEXT_CHAPTER_EXACT_RX.test(label) || (aria && NEXT_CHAPTER_EXACT_RX.test(aria));
    const isPrefixed = !isExact && (NEXT_CHAPTER_PREFIX_RX.test(label) || (aria && NEXT_CHAPTER_PREFIX_RX.test(aria)));
    if (isExact || isPrefixed) {
      const abs = validateHref(a.getAttribute('href'));
      if (abs) {
        return {
          url: abs,
          label: label || aria || 'Next',
          selector: buildReadableSelector(a, doc),
          viaExplicit: isExact && !/^[»›→]+$/.test(label)
        };
      }
    }
  }

  return null;
}

export function findPrevChapterUrl(doc, currentUrl, baseOrigin) {
  if (!doc || !currentUrl || !baseOrigin) return null;
  const validateHref = createSameOriginNavValidator(currentUrl, baseOrigin);

  const headPrev = doc.querySelector?.('link[rel="prev"][href]');
  const headUrl = validateHref(headPrev?.getAttribute?.('href'));
  if (headUrl) return headUrl;

  const explicit = doc.querySelector?.(
    'a[rel="prev"], .chapter-nav a.prev, .nav-links a.prev, .post-navigation .nav-previous a, a[data-prev-chapter]'
  );
  const explicitUrl = validateHref(explicit?.getAttribute?.('href'));
  if (explicitUrl) return explicitUrl;

  for (const a of doc.querySelectorAll?.('a[href]') || []) {
    if (a.closest('#comments, .comments, footer, .sidebar, #sidebar')) continue;
    const label = normalizeSpaces(a.textContent);
    const aria = normalizeSpaces(a.getAttribute('aria-label') || a.getAttribute('title') || '');
    if (PREV_CHAPTER_RX.test(label) || (aria && PREV_CHAPTER_RX.test(aria))) {
      const abs = validateHref(a.getAttribute('href'));
      if (abs) return abs;
    }
  }
  return null;
}

/**
 * Performs a 1-hop lookahead on a candidate Next Chapter URL (caching the fetched DOM in pageDomCache):
 * verifies readable prose, reciprocal Previous link back to startUrl or a matching Next link on the
 * target page, and extracts real title + excerpt so the user can see what is about to be crawled.
 */
export async function verifyNextChapterCandidate(startDoc, startUrl, candidate, options = {}, signal) {
  if (!candidate?.url || !startUrl) {
    return { verified: false, reason: 'no_candidate' };
  }
  const baseOrigin = new URL(startUrl).origin;
  const normStart = normalizeUrl(startUrl);

  let nextDoc;
  try {
    nextDoc = await fetchDocumentWithOptions(candidate.url, options, signal);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      verified: false,
      reason: 'fetch_failed',
      error: err.message,
      nextUrl: candidate.url,
      label: candidate.label
    };
  }

  if (nextDoc && options.pageDomCache) {
    options.pageDomCache.set(candidate.url, nextDoc);
  }

  const contentRoot = findSmartContentRoot(nextDoc);
  const proseText = contentRoot ? normalizeSpaces(contentRoot.textContent) : '';
  const proseChars = proseText.length;
  const excerpt = proseText.length > 150 ? `${proseText.slice(0, 147).trimEnd()}...` : proseText;

  const h1 =
    nextDoc.querySelector?.('h1.entry-title, article h1, main h1, h1') ||
    nextDoc.querySelector?.('title');
  const nextTitle = normalizeSpaces(h1?.textContent || '') || candidate.label || candidate.url;

  const prevOnNext = findPrevChapterUrl(nextDoc, candidate.url, baseOrigin);
  const hasReciprocalPrev = Boolean(prevOnNext && normalizeUrl(prevOnNext) === normStart);

  const nextOnNext = findNextChapterCandidate(nextDoc, candidate.url, baseOrigin, options.customNextSelector || '');
  const hasNextNext = Boolean(nextOnNext && normalizeUrl(nextOnNext.url) !== normStart);

  const tplStart = computeUrlTemplate(normStart);
  const tplNext = computeUrlTemplate(candidate.url);
  const sameUrlStructure =
    Boolean(tplStart.template && tplStart.template === tplNext.template) ||
    (tplStart.dirPrefix !== '/' && tplStart.dirPrefix === tplNext.dirPrefix);

  const verified =
    proseChars >= 120 && (hasReciprocalPrev || hasNextNext || (candidate.viaExplicit && sameUrlStructure));

  return {
    verified,
    nextUrl: candidate.url,
    label: candidate.label,
    selector: candidate.selector,
    viaExplicit: Boolean(candidate.viaExplicit),
    nextTitle,
    excerpt,
    proseChars,
    hasReciprocalPrev,
    hasNextNext,
    nextNextUrl: nextOnNext?.url || '',
    sameUrlStructure,
    nextDoc
  };
}
