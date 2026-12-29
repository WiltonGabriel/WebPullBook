/**
 * Prose container scoring (Readability-inspired with Innermost Node Wins + conservative
 * sibling merging) and repeated chapter boilerplate detection.
 */
import { isDescendantOf } from '../parser/parser-helpers.js';
import { DIRECT_IMAGE_URL_RX } from '../sanitizer/media.js';
import { normalizeSpaces } from '../text-utils.js';
import { isNoiseRegion } from './url-heuristics.js';

const POSITIVE_PROSE_HINT_RX =
  /(?:^|[\s_-])(?:content|chapter|prose|reading|story|novel|texto|capitulo|article|entry|post-body|text-body|chapter-text|markdown-body|doc-content|reader-?area|chapter-images|manga-reader|vung-doc|正文|章节|本文)(?:$|[\s_-])/i;

const NEGATIVE_PROSE_HINT_RX =
  /(?:^|[\s_-])(?:comment|sidebar|footer|widget|recommend|related|share|social|meta|author-bio|author-note|translator-note|nav|menu|banner|promo|donate|patreon|ko-fi|ads|advert|modal|popup|cookie|newsletter|subscribe)(?:$|[\s_-])/i;

const COMIC_EXPLICIT_SELECTORS =
  '.epcontent, .chapter-content, #chapter-content, .reading-content, .entry-content, #readerarea, .reader-area, .container-chapter-reader, .chapter-images, .manga-reader, .vung-doc, .chapter-imgs, .read-content, #chapter-images, [data-chapter-images]';

function countContentImages(el) {
  if (!el?.querySelectorAll) return 0;
  let count = 0;
  for (const img of el.querySelectorAll('img')) {
    if (isNoiseRegion(img)) continue;
    const parentLink = img.closest?.('a[href]');
    if (parentLink) {
      const href = (parentLink.getAttribute('href') || '').trim();
      if (href && !href.startsWith('#') && !DIRECT_IMAGE_URL_RX.test(href)) {
        // Likely a clickable related-series / recommendation card thumbnail, not a manga page
        continue;
      }
    }
    const clsAlt = `${img.getAttribute('class') || ''} ${img.getAttribute('alt') || ''}`.toLowerCase();
    if (/\b(?:avatar|emoji|smiley|gravatar|badge|favicon)\b/i.test(clsAlt)) continue;
    count++;
  }
  return count;
}

function scoreComicImageContainer(doc) {
  const candidates = Array.from(doc.querySelectorAll('article, main, div, section'));
  const scored = [];
  for (const el of candidates) {
    if (!el || isNoiseRegion(el)) continue;
    const idAndClass = `${el.getAttribute('id') || ''} ${typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''}`;
    if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) continue;
    const imgCount = countContentImages(el);
    if (imgCount < 3) continue;
    const totalLinks = el.querySelectorAll('a[href]').length;
    const nonImgLinks = Math.max(0, totalLinks - imgCount);
    if (nonImgLinks > imgCount + 4) continue;
    const hintBonus = POSITIVE_PROSE_HINT_RX.test(idAndClass) ? 25 : 0;
    const tagBonus = el.tagName.toLowerCase() === 'main' || el.tagName.toLowerCase() === 'article' ? 10 : 0;
    scored.push({
      el,
      imgCount,
      score: imgCount * 10 + hintBonus + tagBonus - nonImgLinks * 2
    });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score || b.imgCount - a.imgCount);
  let best = scored[0];
  for (let i = 1; i < scored.length; i++) {
    const challenger = scored[i];
    if (!isDescendantOf(challenger.el, best.el)) continue;
    if (challenger.imgCount >= best.imgCount * 0.85) {
      best = challenger;
    }
  }
  return best;
}

const CHAPTER_HEADING_BOILERPLATE_RX =
  /^(?:cap[íi]tulo|chapter|ch\.?|cap\.?|ep\.?|parte|part|prol[oó]go|prologue|ep[íi]logo|epilogue)\s*\d*[\s:.\-–—]*$/i;

function scoreProseElement(el) {
  if (!el || isNoiseRegion(el)) return null;
  const blocks = Array.from(el.querySelectorAll('p, blockquote, li')).filter((b) => !isNoiseRegion(b));
  const brCount = el.querySelectorAll('br').length;
  let directTextLen = 0;
  for (const child of el.childNodes) {
    if (child.nodeType === 3) {
      directTextLen += normalizeSpaces(child.nodeValue).length;
    }
  }

  let leafDivs = [];
  if (blocks.length < 3) {
    leafDivs = Array.from(el.querySelectorAll('div')).filter((d) => {
      if (isNoiseRegion(d)) return false;
      if (d.querySelector('p, div, ul, ol, table, form, nav, header, footer, aside')) return false;
      return normalizeSpaces(d.textContent).length >= 15;
    });
  }

  if (blocks.length === 0 && brCount < 3 && directTextLen < 70 && leafDivs.length < 4) return null;

  let pTextLen = 0;
  let commaCount = 0;
  let divParagraphCount = 0;
  if (blocks.length >= 3) {
    for (const blk of blocks) {
      const txt = normalizeSpaces(blk.textContent);
      pTextLen += txt.length;
      commaCount += (txt.match(/[,.;!?—。，、！？]/g) || []).length;
    }
  } else {
    // Support readers that wrap each paragraph in a leaf <div> (e.g. <div id="paragraph-N" role="button"><span>...</span></div>)
    if (leafDivs.length >= 4) {
      let leafLen = 0;
      let leafPunct = 0;
      for (const d of leafDivs) {
        const txt = normalizeSpaces(d.textContent);
        leafLen += txt.length;
        leafPunct += (txt.match(/[,.;!?—。，、！？]/g) || []).length;
      }
      if (leafLen >= 200 && leafPunct >= 4) {
        pTextLen = leafLen;
        commaCount = leafPunct;
        divParagraphCount = leafDivs.length;
      }
    }
    if (divParagraphCount === 0) {
      if (blocks.length > 0) {
        for (const blk of blocks) {
          const txt = normalizeSpaces(blk.textContent);
          pTextLen += txt.length;
          commaCount += (txt.match(/[,.;!?—。，、！？]/g) || []).length;
        }
      } else {
        const txt = normalizeSpaces(el.textContent);
        pTextLen = txt.length;
        commaCount = (txt.match(/[,.;!?—。，、！？]/g) || []).length;
        if (brCount < 3 && commaCount < 2) return null;
      }
    }
  }
  if (pTextLen < 40) return null;

  const totalLen = normalizeSpaces(el.textContent).length || 1;
  const linkLen = Array.from(el.querySelectorAll('a')).reduce(
    (sum, a) => sum + normalizeSpaces(a.textContent).length,
    0
  );
  const linkDensity = linkLen / totalLen;
  if (linkDensity > 0.35) return null;

  const nonProseOverhead = Math.max(0, totalLen - pTextLen);
  const brBonus = blocks.length === 0 ? Math.min(40, brCount * 4) : 0;
  const nlCount = blocks.length === 0 && brCount === 0 && divParagraphCount === 0 && directTextLen >= 280
    ? ((el.textContent || '').match(/\r?\n/g) || []).length
    : 0;
  const nlBonus = nlCount >= 3 ? Math.min(40, nlCount * 3) : 0;
  const proseScore =
    pTextLen * 0.1 + commaCount * 2 + brBonus + nlBonus - linkDensity * 200 - nonProseOverhead * 0.05;
  let score = proseScore;
  const tag = el.tagName.toLowerCase();
  if (tag === 'article') score += 40;
  if (tag === 'main') score += 25;

  const idAndClass = `${el.getAttribute('id') || ''} ${typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''}`;
  if (POSITIVE_PROSE_HINT_RX.test(idAndClass)) score += 35;
  if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) score -= 50;

  return { el, score, proseScore, pTextLen, linkDensity };
}

function isCleanProseSibling(sib, refTag) {
  if (!sib || sib.nodeType !== 1) return false;
  if (sib.tagName.toLowerCase() !== refTag) return false;
  if (isNoiseRegion(sib)) return false;
  const idAndClass = `${sib.getAttribute('id') || ''} ${typeof sib.className === 'string' ? sib.className : sib.getAttribute('class') || ''}`;
  if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) return false;
  if (sib.querySelector('form, input, button, nav, aside, iframe')) return false;

  const txt = normalizeSpaces(sib.textContent);
  if (txt.length < 80) return false;
  const linkLen = Array.from(sib.querySelectorAll('a')).reduce(
    (sum, a) => sum + normalizeSpaces(a.textContent).length,
    0
  );
  if (linkLen / txt.length > 0.15) return false;
  const punct = (txt.match(/[,.;!?—。，、！？]/g) || []).length;
  return punct >= 2;
}

function pickInnermostScored(scored) {
  if (!Array.isArray(scored) || scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  let best = scored[0];
  for (let i = 1; i < scored.length; i++) {
    const challenger = scored[i];
    if (!isDescendantOf(challenger.el, best.el)) continue;
    const isCleanerDescendant =
      challenger.pTextLen >= best.pTextLen * 0.9 && challenger.linkDensity < best.linkDensity;
    if (
      isCleanerDescendant ||
      (challenger.pTextLen >= best.pTextLen * 0.85 &&
        challenger.linkDensity <= best.linkDensity + 0.05 &&
        challenger.proseScore >= best.proseScore * 0.85)
    ) {
      best = challenger;
    }
  }
  return best;
}

function getDirectBodyProseMetrics(doc) {
  const body = doc?.body;
  if (!body) return null;
  const bodyScore = scoreProseElement(body);
  if (!bodyScore || bodyScore.linkDensity > 0.25) return null;
  let directPTextLen = 0;
  for (const child of body.children || []) {
    if (/^(?:p|blockquote)$/i.test(child.tagName || '') && !isNoiseRegion(child)) {
      directPTextLen += normalizeSpaces(child.textContent).length;
    }
  }
  return { body, bodyScore, directPTextLen };
}

function cloneBodyWithoutBoilerplate(doc) {
  const clone = doc.body.cloneNode(true);
  for (const noise of clone.querySelectorAll('header, footer, nav, aside, .pg-boilerplate')) {
    noise.remove();
  }
  return normalizeSpaces(clone.textContent).length >= 100 ? clone : doc.body;
}

/**
 * Safer prose container scorer: validates explicit containers against deceptive link-heavy
 * wrappers, runs Readability-inspired scoring with Innermost Node Wins, and conservatively
 * merges clean adjacent prose siblings when a chapter body is split across sibling divs.
 */
export function findSmartContentRoot(doc, { allowSiblingMerge = true } = {}) {
  if (!doc?.querySelector) return null;

  const explicitCandidates = Array.from(doc.querySelectorAll(COMIC_EXPLICIT_SELECTORS));
  let bestExplicit = null;
  let bestShortExplicit = null;
  for (const el of explicitCandidates) {
    if (isNoiseRegion(el)) continue;
    const totalLen = normalizeSpaces(el.textContent).length;
    const imgCount = countContentImages(el);
    const hasImg = imgCount > 0 || Boolean(el.querySelector('img'));
    const linkLen = Array.from(el.querySelectorAll('a')).reduce(
      (sum, a) => sum + normalizeSpaces(a.textContent).length,
      0
    );
    const linkDensity = totalLen > 0 ? linkLen / totalLen : 0;
    // Reject deceptive .entry-content containers that are actually link lists/TOCs
    if (linkDensity > 0.45 && imgCount === 0 && !hasImg) continue;
    if (totalLen < 40 && imgCount === 0 && !hasImg) {
      if (totalLen > 0 && (!bestShortExplicit || totalLen > bestShortExplicit.totalLen)) {
        bestShortExplicit = { el, totalLen, imgCount, linkDensity };
      }
      continue;
    }
    const candidateScore = totalLen + imgCount * 120;
    if (!bestExplicit || candidateScore > bestExplicit.candidateScore) {
      bestExplicit = { el, totalLen, imgCount, candidateScore, linkDensity };
    }
  }

  const candidates = Array.from(doc.querySelectorAll('article, main, div, section'));
  const scored = [];
  for (const el of candidates) {
    const res = scoreProseElement(el);
    if (res) scored.push(res);
  }

  if (bestExplicit) {
    const topScored = scored.length > 0 ? scored.reduce((a, b) => (b.pTextLen > a.pTextLen ? b : a)) : null;
    if (
      !topScored ||
      bestExplicit.totalLen >= 180 ||
      bestExplicit.totalLen >= topScored.pTextLen * 0.4 ||
      (bestExplicit.imgCount >= 3 && topScored.pTextLen < 600)
    ) {
      return bestExplicit.el;
    }
  }

  const comicContainer = scoreComicImageContainer(doc);
  const bodyProse = getDirectBodyProseMetrics(doc);

  if (scored.length === 0) {
    if (comicContainer && comicContainer.imgCount >= 3) {
      return comicContainer.el;
    }
    if (bestShortExplicit) {
      return bestShortExplicit.el;
    }
    const fallbackLandmark = doc.querySelector('article, main');
    if (
      fallbackLandmark &&
      (normalizeSpaces(fallbackLandmark.textContent).length > 0 || Boolean(fallbackLandmark.querySelector('img')))
    ) {
      return fallbackLandmark;
    }

    // Legacy table-based essay/article layouts (e.g. <table><tr><td>...<br><br>...</td></tr></table>)
    const tdScored = Array.from(doc.querySelectorAll('td'))
      .map((td) => scoreProseElement(td))
      .filter((res) => res && res.pTextLen >= 200);
    const tdBest = pickInnermostScored(tdScored);
    if (tdBest) {
      return tdBest.el;
    }

    if (bodyProse && bodyProse.directPTextLen >= 200) {
      return cloneBodyWithoutBoilerplate(doc);
    }

    const shortScored = [];
    for (const el of candidates) {
      if (!el || isNoiseRegion(el)) continue;
      const idAndClass = `${el.getAttribute('id') || ''} ${typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''}`;
      if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) continue;
      const blocks = Array.from(el.querySelectorAll('p, blockquote')).filter((b) => !isNoiseRegion(b));
      if (blocks.length === 0) continue;
      let pTextLen = 0;
      for (const blk of blocks) {
        pTextLen += normalizeSpaces(blk.textContent).length;
      }
      if (pTextLen < 1) continue;
      const totalLen = normalizeSpaces(el.textContent).length || 1;
      const linkLen = Array.from(el.querySelectorAll('a')).reduce(
        (sum, a) => sum + normalizeSpaces(a.textContent).length,
        0
      );
      if (linkLen / totalLen > 0.35) continue;
      shortScored.push({
        el,
        pTextLen,
        hasHint: POSITIVE_PROSE_HINT_RX.test(idAndClass) ? 1 : 0
      });
    }
    if (shortScored.length > 0) {
      shortScored.sort((a, b) => b.hasHint - a.hasHint || b.pTextLen - a.pTextLen);
      let shortBest = shortScored[0];
      for (let i = 1; i < shortScored.length; i++) {
        const challenger = shortScored[i];
        if (!isDescendantOf(challenger.el, shortBest.el)) continue;
        if (challenger.pTextLen >= shortBest.pTextLen * 0.85) {
          shortBest = challenger;
        }
      }
      return shortBest.el;
    }

    return fallbackLandmark;
  }

  const best = pickInnermostScored(scored);

  if (comicContainer && comicContainer.imgCount >= 3 && best.pTextLen < 300) {
    return comicContainer.el;
  }

  // If most prose lives directly under <body> (e.g. Project Gutenberg) and only a small quote <div> matched, use <body>
  if (
    bodyProse &&
    bodyProse.directPTextLen > best.pTextLen * 1.5 &&
    bodyProse.bodyScore.pTextLen > best.pTextLen * 2.5
  ) {
    return cloneBodyWithoutBoilerplate(doc);
  }

  if (allowSiblingMerge && best.el.tagName.toLowerCase() === 'div' && best.el.parentElement) {
    const siblingsToMerge = [best.el];
    let prev = best.el.previousElementSibling;
    while (prev && isCleanProseSibling(prev, 'div')) {
      siblingsToMerge.unshift(prev);
      prev = prev.previousElementSibling;
    }
    let next = best.el.nextElementSibling;
    while (next && isCleanProseSibling(next, 'div')) {
      siblingsToMerge.push(next);
      next = next.nextElementSibling;
    }
    if (siblingsToMerge.length > 1) {
      const wrapper = doc.createElement('div');
      wrapper.className = 'wpb-merged-prose';
      for (const node of siblingsToMerge) {
        wrapper.appendChild(node.cloneNode(true));
      }
      return wrapper;
    }
  }

  return best.el;
}

/**
 * Compares leading and trailing text blocks across >=2 sampled chapters to detect
 * identical repeated headers, footers, or translator notices suitable for text filtering.
 */
export function detectRepeatedChapterBoilerplate(chapterNodeArrays, { existingPatterns = '' } = {}) {
  if (!Array.isArray(chapterNodeArrays) || chapterNodeArrays.length < 2) return [];
  const existingSet = new Set(
    String(existingPatterns || '')
      .split(/\r?\n/)
      .map((s) => normalizeSpaces(s).toLowerCase())
      .filter(Boolean)
  );

  const edgeCounts = {
    start: new Map(),
    end: new Map()
  };

  for (const rawNodes of chapterNodeArrays) {
    if (!Array.isArray(rawNodes) || rawNodes.length === 0) continue;
    const blocks = rawNodes
      .map((node) => normalizeSpaces(typeof node === 'string' ? node : node?.textContent || ''))
      .filter((txt) => txt.length >= 16 && txt.length <= 240 && !/^[\d\s\W]+$/.test(txt));
    if (blocks.length < 3) continue;

    const extractEdge = (slice, targetMap) => {
      const seenInChap = new Set();
      for (const text of slice) {
        if (CHAPTER_HEADING_BOILERPLATE_RX.test(text)) continue;
        const key = text.toLowerCase();
        if (existingSet.has(key) || seenInChap.has(key)) continue;
        seenInChap.add(key);
        const cur = targetMap.get(key);
        if (cur) {
          cur.count += 1;
        } else {
          targetMap.set(key, { text, count: 1 });
        }
      }
    };

    extractEdge(blocks.slice(0, 3), edgeCounts.start);
    extractEdge(blocks.slice(-3), edgeCounts.end);
  }

  const hits = [];
  const seenOutput = new Set();
  for (const position of ['start', 'end']) {
    for (const [key, entry] of edgeCounts[position].entries()) {
      if (entry.count >= 2 && !seenOutput.has(key)) {
        seenOutput.add(key);
        hits.push({ text: entry.text, position, count: entry.count });
      }
    }
  }
  return hits.slice(0, 4);
}
