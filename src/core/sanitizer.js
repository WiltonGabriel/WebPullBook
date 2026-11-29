/**
 * Object-oriented DOM sanitizer that converts untrusted chapter HTML into strict,
 * e-reader-friendly XHTML while preserving semantic typography and inline spacing.
 */

import { EPUB_NS, XHTML_NS, escapeXml, serializeChapterXhtml, stripInvalidXmlChars } from './xhtml-serializer.js';

export { EPUB_NS, XHTML_NS, escapeXml, serializeChapterXhtml, stripInvalidXmlChars };

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'br', 'hr',
  'b', 'strong', 'i', 'em', 'del', 'sup', 'sub', 'small',
  'blockquote', 'pre', 'code',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'a', 'img', 'figure', 'figcaption'
]);

const UNWRAP_TAGS = new Set(['center', 'article', 'section', 'main', 'header', 'footer']);

const INLINE_TAGS = new Set([
  'span', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'sup', 'sub', 'small', 'code', 'a'
]);

const BLOCK_TAGS = new Set([
  'p', 'div', 'blockquote', 'pre', 'ul', 'ol', 'dl', 'table',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'figure'
]);

function isWhitespaceTextNode(node) {
  return node?.nodeType === Node.TEXT_NODE && !(node.nodeValue || '').trim();
}

function isBrElement(node) {
  return node?.nodeType === Node.ELEMENT_NODE && node.tagName?.toLowerCase() === 'br';
}

function isBlockElement(node) {
  return node?.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(node.tagName?.toLowerCase());
}

function trimEdgeWhitespaceNodes(nodes) {
  const list = [...nodes];
  while (list.length > 0 && (isWhitespaceTextNode(list[0]) || isBrElement(list[0]))) {
    list.shift();
  }
  while (list.length > 0 && (isWhitespaceTextNode(list[list.length - 1]) || isBrElement(list[list.length - 1]))) {
    list.pop();
  }
  return list;
}

function segmentHasMeaningfulContent(nodes) {
  return nodes.some((n) => {
    if (!n) return false;
    if (n.nodeType === Node.TEXT_NODE) return Boolean((n.nodeValue || '').trim());
    if (n.nodeType === Node.ELEMENT_NODE) return !isBrElement(n);
    return false;
  });
}

function analyzeBrRuns(nodes) {
  let brCount = 0;
  let hasDoubleBr = false;
  let textLen = 0;
  let consecutiveBr = 0;

  for (const n of nodes) {
    if (!n) continue;
    if (isBrElement(n)) {
      brCount++;
      consecutiveBr++;
      if (consecutiveBr >= 2) hasDoubleBr = true;
      continue;
    }
    if (isWhitespaceTextNode(n)) {
      continue;
    }
    consecutiveBr = 0;
    if (n.nodeType === Node.TEXT_NODE) {
      textLen += (n.nodeValue || '').trim().length;
    } else if (n.nodeType === Node.ELEMENT_NODE && !isBlockElement(n)) {
      textLen += (n.textContent || '').trim().length;
    }
  }
  return { brCount, hasDoubleBr, textLen };
}

function splitInlineRunIntoParagraphs(xmlDoc, inlineNodes, { splitOnSingleBr = false, className = '', firstId = '' } = {}) {
  const segments = [];
  let current = [];
  let i = 0;

  while (i < inlineNodes.length) {
    const node = inlineNodes[i];
    if (isBrElement(node)) {
      if (splitOnSingleBr) {
        if (segmentHasMeaningfulContent(current)) {
          segments.push(current);
        }
        current = [];
        i++;
        continue;
      }
      // Look ahead across whitespace-only text nodes to detect double <br />
      let j = i + 1;
      while (j < inlineNodes.length && isWhitespaceTextNode(inlineNodes[j])) {
        j++;
      }
      if (j < inlineNodes.length && isBrElement(inlineNodes[j])) {
        if (segmentHasMeaningfulContent(current)) {
          segments.push(current);
        }
        current = [];
        // Consume all consecutive <br /> and whitespace in this break
        i = j + 1;
        while (i < inlineNodes.length && (isWhitespaceTextNode(inlineNodes[i]) || isBrElement(inlineNodes[i]))) {
          i++;
        }
        continue;
      }
    }
    current.push(node);
    i++;
  }
  if (segmentHasMeaningfulContent(current)) {
    segments.push(current);
  }

  const out = [];
  segments.forEach((seg, idx) => {
    const cleanSeg = trimEdgeWhitespaceNodes(seg);
    if (!segmentHasMeaningfulContent(cleanSeg)) return;
    const p = xmlDoc.createElementNS(XHTML_NS, 'p');
    if (className) p.setAttribute('class', className);
    if (idx === 0 && firstId) p.setAttribute('id', firstId);
    for (const child of cleanSeg) {
      p.appendChild(child);
    }
    out.push(p);
  });
  return out;
}

function normalizeBrParagraphNodeList(xmlDoc, nodes) {
  const expanded = [];
  for (const node of nodes) {
    if (!node) continue;
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName?.toLowerCase() === 'div') {
      const divChildren = Array.from(node.childNodes);
      const normalizedChildren = normalizeBrParagraphNodeList(xmlDoc, divChildren);
      const { brCount, hasDoubleBr, textLen } = analyzeBrRuns(divChildren);
      const hadLooseProseSplit = hasDoubleBr || (brCount >= 3 && textLen >= 280);
      const hasOnlyBlocks = normalizedChildren.every((c) => isBlockElement(c) || isWhitespaceTextNode(c));

      if (hadLooseProseSplit && hasOnlyBlocks && normalizedChildren.some(isBlockElement)) {
        const divId = (node.getAttribute('id') || '').trim();
        const divClass = (node.getAttribute('class') || '').trim();
        let assignedId = false;
        for (const child of normalizedChildren) {
          if (isWhitespaceTextNode(child)) continue;
          if (divClass && child.tagName?.toLowerCase() === 'p') {
            const existingCls = (child.getAttribute('class') || '').trim();
            const merged = existingCls ? `${divClass} ${existingCls}` : divClass;
            child.setAttribute('class', merged);
          }
          if (divId && !assignedId && !child.getAttribute?.('id')) {
            child.setAttribute('id', divId);
            assignedId = true;
          }
          expanded.push(child);
        }
        continue;
      }

      while (node.firstChild) node.removeChild(node.firstChild);
      for (const child of normalizedChildren) node.appendChild(child);
      expanded.push(node);
      continue;
    }

    if (node.nodeType === Node.ELEMENT_NODE && node.tagName?.toLowerCase() === 'p') {
      const pChildren = Array.from(node.childNodes);
      const { brCount, hasDoubleBr, textLen } = analyzeBrRuns(pChildren);
      if (hasDoubleBr || (brCount >= 4 && textLen >= 450)) {
        const splitPs = splitInlineRunIntoParagraphs(xmlDoc, pChildren, {
          splitOnSingleBr: !hasDoubleBr && brCount >= 4 && textLen >= 450,
          className: (node.getAttribute('class') || '').trim(),
          firstId: (node.getAttribute('id') || '').trim()
        });
        if (splitPs.length > 0) {
          expanded.push(...splitPs);
          continue;
        }
      }
      expanded.push(node);
      continue;
    }

    expanded.push(node);
  }

  // Split loose top-level / container inline runs separated by <br /> into <p> elements
  const { brCount, hasDoubleBr, textLen } = analyzeBrRuns(expanded);
  const splitSingle = !hasDoubleBr && brCount >= 3 && textLen >= 280;
  if (!hasDoubleBr && !splitSingle) {
    return expanded;
  }

  const result = [];
  let inlineBuf = [];
  const flushInline = () => {
    if (inlineBuf.length === 0) return;
    const { brCount: runBr, hasDoubleBr: runDouble, textLen: runText } = analyzeBrRuns(inlineBuf);
    if (runDouble || (runBr >= 3 && runText >= 280) || (splitSingle && runBr >= 1 && runText > 0)) {
      const ps = splitInlineRunIntoParagraphs(xmlDoc, inlineBuf, {
        splitOnSingleBr: !runDouble && (splitSingle || (runBr >= 3 && runText >= 280))
      });
      result.push(...ps);
    } else {
      result.push(...inlineBuf);
    }
    inlineBuf = [];
  };

  for (const n of expanded) {
    if (isBlockElement(n)) {
      flushInline();
      result.push(n);
    } else {
      inlineBuf.push(n);
    }
  }
  flushInline();
  return result;
}

const DIRECT_IMAGE_URL_RX = /\.(?:jpe?g|png|gif|webp|avif)(?:[?#].*)?$/i;

function normalizeHrefForCompare(rawUrl, baseUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim(), baseUrl);
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function decodeCloudflareEmail(hex) {
  const clean = String(hex || '').trim();
  if (!/^[0-9a-f]{4,}$/i.test(clean) || clean.length % 2 !== 0) return '';
  const key = parseInt(clean.slice(0, 2), 16);
  const bytes = new Uint8Array((clean.length - 2) / 2);
  for (let i = 2, idx = 0; i < clean.length; i += 2, idx++) {
    bytes[idx] = parseInt(clean.slice(i, i + 2), 16) ^ key;
  }
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return stripInvalidXmlChars(decoded);
}

function hasBlockChild(el) {
  for (const child of el.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(child.tagName.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function unwrapInlineWithBlocks(inlineEl, xmlDoc) {
  const frag = xmlDoc.createDocumentFragment();
  while (inlineEl.firstChild) {
    frag.appendChild(inlineEl.firstChild);
  }
  return frag;
}

const DROP_TAGS = new Set([
  'script', 'style', 'noscript', 'iframe', 'object', 'embed',
  'svg', 'canvas', 'form', 'input', 'button', 'select', 'textarea',
  'ins', 'template', 'audio', 'video'
]);

const NAV_LINK_PATTERNS = [
  /pr[oó]ximo\s+cap[íi]tulo/i,
  /cap[íi]tulo\s+anterior/i,
  /next\s+chapter/i,
  /previous\s+chapter/i,
  /prev\s+chapter/i,
  /^pr[oó]ximo$/i,
  /^anterior$/i,
  /^next$/i,
  /^prev(?:ious)?$/i,
  /[íi]ndice|sum[áa]rio|table\s+of\s+contents|lista\s+de\s+cap[íi]tulos/i
];

/**
 * Parse top-level `<style>` rules in a document to detect CSS classes that hide elements
 * unconditionally (e.g., anti-scraping decoy elements with `display: none`).
 */
export function extractHiddenClassesFromStyles(doc) {
  const hidden = new Set();
  if (!doc?.querySelectorAll) return hidden;

  for (const styleEl of doc.querySelectorAll('style')) {
    const rawCss = String(styleEl.textContent || '').replace(/\/\*[\s\S]*?\*\//g, '');
    // Skip @-rule blocks (@media, @supports, @keyframes) so responsive rules aren't treated as always-hidden
    let stripped = '';
    let i = 0;
    while (i < rawCss.length) {
      if (rawCss[i] === '@') {
        const braceIdx = rawCss.indexOf('{', i);
        const semiIdx = rawCss.indexOf(';', i);
        if (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) {
          i = semiIdx + 1;
          continue;
        }
        if (braceIdx !== -1) {
          let depth = 1;
          let j = braceIdx + 1;
          while (j < rawCss.length && depth > 0) {
            if (rawCss[j] === '{') depth++;
            else if (rawCss[j] === '}') depth--;
            j++;
          }
          i = j;
          continue;
        }
      }
      stripped += rawCss[i++];
    }

    for (const m of stripped.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const decls = m[2];
      if (!/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(decls)) {
        continue;
      }
      for (const part of m[1].split(',')) {
        const clsMatch = part.trim().match(/^\.([A-Za-z0-9_-]+)$/);
        if (clsMatch) hidden.add(clsMatch[1]);
      }
    }
  }

  return hidden;
}

export class HtmlSanitizer {
  constructor(options = {}) {
    this.skipImages = Boolean(options.skipImages);
    this.removeNavLinks = options.removeNavLinks !== false;
    this.excludeSelector = (options.excludeSelector || '').trim();
    this.hiddenClasses = options.hiddenClasses instanceof Set
      ? options.hiddenClasses
      : new Set(options.hiddenClasses || []);
    this.nextPrevUrls = new Set();
    if (options.nextPrevUrls) {
      for (const u of options.nextPrevUrls) {
        const norm = normalizeHrefForCompare(u);
        if (norm) this.nextPrevUrls.add(norm);
      }
    }
    this.chapterTitle = String(options.chapterTitle || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  isHiddenElement(el) {
    const isLazyImg =
      el.tagName?.toLowerCase() === 'img' &&
      (el.hasAttribute('data-src') ||
        el.hasAttribute('data-lazy-src') ||
        el.hasAttribute('data-original') ||
        el.hasAttribute('data-orig-file') ||
        el.hasAttribute('data-cfsrc') ||
        el.hasAttribute('data-full-url') ||
        el.hasAttribute('data-url') ||
        el.hasAttribute('data-image') ||
        el.hasAttribute('data-srcset') ||
        el.hasAttribute('data-lazy'));
    const style = (el.getAttribute('style') || '').toLowerCase();
    if (el.hasAttribute('hidden')) return true;
    if (el.getAttribute('aria-hidden') === 'true' && !el.querySelector?.('img') && !isLazyImg) return true;
    if (!isLazyImg && (/display\s*:\s*none/i.test(style) || /visibility\s*:\s*hidden/i.test(style))) {
      return true;
    }
    const rawCls = el.getAttribute('class') || '';
    if (!isLazyImg && this.hiddenClasses.size > 0 && rawCls) {
      for (const token of rawCls.trim().split(/\s+/)) {
        if (token && this.hiddenClasses.has(token)) return true;
      }
    }
    const cls = rawCls.toLowerCase();
    if (/(^|\s)(sr-only|visually-hidden)(\s|$)/.test(cls) && !el.querySelector?.('img') && !isLazyImg) {
      return true;
    }
    return /(^|\s)(code-block|ads|ad-slot|adsby|share-?buttons|naveg|nextprev|wp-block-buttons)(\s|$)/.test(cls);
  }

  isNavContainer(el) {
    if (!this.removeNavLinks) return false;
    const links = el.querySelectorAll('a');
    if (links.length === 0) return false;
    const text = (el.textContent || '').trim();
    if (text.length > 140) return false;
    return Array.from(links).some((a) => NAV_LINK_PATTERNS.some((rx) => rx.test((a.textContent || '').trim())));
  }

  parseSrcsetBestUrl(rawSrcset) {
    const raw = String(rawSrcset || '').trim();
    if (!raw || /^data:/i.test(raw)) return null;
    let bestUrl = null;
    let bestScore = -1;
    let pos = 0;
    const len = raw.length;

    while (pos < len) {
      while (pos < len && (raw[pos] === ',' || /\s/.test(raw[pos]))) pos++;
      if (pos >= len) break;

      const urlStart = pos;
      while (pos < len && !/\s/.test(raw[pos])) pos++;
      let url = raw.slice(urlStart, pos);
      let hasDesc = true;
      if (url.endsWith(',')) {
        url = url.replace(/,+$/, '');
        hasDesc = false;
      }

      let desc = '';
      if (hasDesc) {
        while (pos < len && /\s/.test(raw[pos])) pos++;
        const descStart = pos;
        while (pos < len && raw[pos] !== ',') pos++;
        desc = raw.slice(descStart, pos).trim();
        if (pos < len && raw[pos] === ',') pos++;
      }

      if (!url || /^data:/i.test(url)) continue;
      const firstDescToken = desc.split(/\s+/)[0] || '';
      const numMatch = firstDescToken.match(/^(\d+(?:\.\d+)?)(w|x)$/i);
      const score = numMatch
        ? Number(numMatch[1]) * (numMatch[2].toLowerCase() === 'x' ? 1000 : 1)
        : 0;
      if (score >= bestScore) {
        bestScore = score;
        bestUrl = url;
      }
    }
    return bestUrl;
  }

  resolveImageUrl(imgEl, baseUrl) {
    const pictureSources = [];
    if (imgEl.parentElement?.tagName?.toLowerCase() === 'picture') {
      for (const source of imgEl.parentElement.querySelectorAll('source')) {
        pictureSources.push(
          this.parseSrcsetBestUrl(source.getAttribute('data-srcset')),
          this.parseSrcsetBestUrl(source.getAttribute('srcset'))
        );
      }
    }

    const candidates = [
      imgEl.getAttribute('data-orig-file'),
      imgEl.getAttribute('data-lazy-src'),
      imgEl.getAttribute('data-src'),
      imgEl.getAttribute('data-original'),
      imgEl.getAttribute('data-cfsrc'),
      imgEl.getAttribute('data-full-url'),
      imgEl.getAttribute('data-url'),
      imgEl.getAttribute('data-lazy'),
      imgEl.getAttribute('data-image'),
      this.parseSrcsetBestUrl(imgEl.getAttribute('data-srcset')),
      this.parseSrcsetBestUrl(imgEl.getAttribute('srcset')),
      ...pictureSources,
      imgEl.getAttribute('src')
    ];

    let fallbackDataUrl = null;
    let fallbackPlaceholderHttp = null;
    for (const cand of candidates) {
      if (!cand) continue;
      const trimmed = cand.trim();
      if (!trimmed || /^data:image\/svg\+xml/i.test(trimmed)) continue;
      if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(trimmed)) {
        if (!fallbackDataUrl) fallbackDataUrl = trimmed;
        continue;
      }
      try {
        const u = new URL(trimmed, baseUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          const resolved = u.toString();
          if (/(?:^|\/)(?:blank|spacer|transparent|pixel|1x1|loading|placeholder)\.(?:gif|png|svg)(?:$|\?)/i.test(u.pathname)) {
            if (!fallbackPlaceholderHttp) fallbackPlaceholderHttp = resolved;
            continue;
          }
          return resolved;
        }
      } catch {
        // Ignore malformed URLs
      }
    }
    return fallbackDataUrl || fallbackPlaceholderHttp || null;
  }

  /**
   * Map safe typographic inline styles (alignment, bold, italic, underline, strike, relative scale)
   * into normalized EPUB utility classes without leaking raw fixed colors or pixel font sizes.
   */
  extractSemanticClasses(node, tag) {
    const classes = [];
    const style = (node.getAttribute('style') || '').toLowerCase();

    if (tag === 'center') {
      classes.push('wpb-center');
    }

    if (style) {
      const alignMatch = style.match(/text-align\s*:\s*(center|right)/i);
      if (alignMatch) classes.push(`wpb-${alignMatch[1].toLowerCase()}`);

      if (/font-weight\s*:\s*(bold|bolder|[6-9]00)/i.test(style)) classes.push('wpb-bold');
      if (/font-style\s*:\s*(italic|oblique)/i.test(style)) classes.push('wpb-italic');
      if (/text-decoration(?:-line)?\s*:[^;]*underline/i.test(style)) classes.push('wpb-underline');
      if (/text-decoration(?:-line)?\s*:[^;]*line-through/i.test(style)) classes.push('wpb-strike');
      if (/font-family\s*:[^;]*mono/i.test(style)) classes.push('wpb-mono');

      if (/font-size\s*:\s*(x?-?small|smaller)/i.test(style)) {
        classes.push('wpb-sm');
      } else if (/font-size\s*:\s*(x?-?large|larger)/i.test(style)) {
        classes.push('wpb-lg');
      } else {
        const emMatch = style.match(/font-size\s*:\s*(\d+(?:\.\d+)?)\s*em/i);
        if (emMatch) {
          const val = parseFloat(emMatch[1]);
          if (val <= 0.85) classes.push('wpb-sm');
          else if (val >= 1.2) classes.push('wpb-lg');
        }
      }
    }

    if (tag === 'font') {
      const sizeAttr = parseInt(node.getAttribute('size') || '', 10);
      if (!Number.isNaN(sizeAttr)) {
        if (sizeAttr <= 2) classes.push('wpb-sm');
        else if (sizeAttr >= 4) classes.push('wpb-lg');
      }
    }

    return [...new Set(classes)];
  }

  sanitize(contentRoot, baseUrl) {
    const xmlDoc = document.implementation.createDocument(XHTML_NS, 'html', null);
    const images = [];

    const workRoot = contentRoot.cloneNode(true);
    if (this.excludeSelector) {
      try {
        for (const el of workRoot.querySelectorAll(this.excludeSelector)) {
          el.remove();
        }
      } catch {
        // Ignore invalid user CSS selector
      }
    }

    const validIdRx = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
    const existingIds = new Set();
    for (const el of workRoot.querySelectorAll('[id]')) {
      const id = (el.getAttribute('id') || '').trim();
      if (validIdRx.test(id)) existingIds.add(id);
    }
    const activeFragments = new Set();
    for (const a of workRoot.querySelectorAll('a[href^="#"]')) {
      const frag = (a.getAttribute('href') || '').trim().slice(1);
      if (validIdRx.test(frag) && existingIds.has(frag)) {
        activeFragments.add(frag);
      }
    }
    const emittedIds = new Set();

    const cloneClean = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        // eslint-disable-next-line no-control-regex
        const cleanText = stripInvalidXmlChars(node.nodeValue || '').replace(/[\u007f\u200b-\u200d\ufeff]/g, '');
        return cleanText ? xmlDoc.createTextNode(cleanText) : null;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return null;

      const rawTag = node.tagName.toLowerCase();
      if (rawTag === 'o:p' || rawTag.startsWith('o:')) {
        return null;
      }
      if (DROP_TAGS.has(rawTag) || this.isHiddenElement(node) || this.isNavContainer(node)) {
        return null;
      }

      // Decode Cloudflare obfuscated email addresses (__cf_email__ / data-cfemail)
      const cfHex = node.getAttribute('data-cfemail');
      if (cfHex) {
        const decodedEmail = decodeCloudflareEmail(cfHex);
        if (decodedEmail) {
          return xmlDoc.createTextNode(decodedEmail);
        }
      }

      // Convert WordPress Gutenberg spacer blocks into semantic scene breaks (<hr />)
      if (rawTag === 'div' && /\bwp-block-spacer\b/i.test(node.getAttribute('class') || '')) {
        return xmlDoc.createElementNS(XHTML_NS, 'hr');
      }

      if (rawTag === 'img') {
        if (this.skipImages) return null;
        let resolvedUrl = this.resolveImageUrl(node, baseUrl);
        if (!resolvedUrl) return null;
        let fallbackUrl = null;
        // If a thumbnail <img> is wrapped in <a href="high-res.jpg">, prefer the high-res image with fallback to thumb
        const parentA = node.parentElement?.tagName?.toLowerCase() === 'a' ? node.parentElement : null;
        const parentHref = (parentA?.getAttribute('href') || '').trim();
        if (parentHref && DIRECT_IMAGE_URL_RX.test(parentHref)) {
          try {
            const absParent = new URL(parentHref, baseUrl).toString();
            if (/^https?:\/\//i.test(absParent) && absParent !== resolvedUrl) {
              fallbackUrl = resolvedUrl;
              resolvedUrl = absParent;
            }
          } catch {
            // keep resolvedUrl
          }
        }
        const cleanImg = xmlDoc.createElementNS(XHTML_NS, 'img');
        cleanImg.setAttribute('src', resolvedUrl);
        const alt = stripInvalidXmlChars(node.getAttribute('alt') || '').trim();
        cleanImg.setAttribute('alt', alt || 'Illustration');
        images.push({ originalUrl: resolvedUrl, fallbackUrl, element: cleanImg });
        return cleanImg;
      }

      if (rawTag === 'a') {
        const linkText = (node.textContent || '').trim();
        const cls = (node.getAttribute('class') || '').toLowerCase();
        const isHeadingAnchorClass =
          /(^|\s)(headerlink|header-anchor|anchor-link|anchorjs-link|hash-link|permalink)(\s|$)/.test(cls);
        const isHeadingPermalinkGlyph =
          Boolean(node.closest?.('h1, h2, h3, h4, h5, h6')) &&
          /^[¶§#]+$/.test(linkText) &&
          (node.getAttribute('href') || '').trim().startsWith('#');
        if (isHeadingAnchorClass || isHeadingPermalinkGlyph) {
          return null;
        }
        if (this.removeNavLinks && NAV_LINK_PATTERNS.some((rx) => rx.test(linkText))) {
          return null;
        }
        const rawId = (node.getAttribute('id') || '').trim();
        const hrefRaw = (node.getAttribute('href') || '').trim();
        const safeId =
          validIdRx.test(rawId) &&
          !emittedIds.has(rawId) &&
          (activeFragments.has(rawId) || (!/^_?Toc\d/i.test(rawId) && (Boolean(hrefRaw) || linkText.length > 0)))
            ? rawId
            : '';
        let safeHref = '';
        if (hrefRaw.startsWith('#')) {
          const frag = hrefRaw.slice(1);
          if (activeFragments.has(frag)) {
            safeHref = `#${frag}`;
          }
        } else if (hrefRaw) {
          try {
            const u = new URL(hrefRaw, baseUrl);
            if (u.protocol === 'http:' || u.protocol === 'https:') {
              safeHref = u.toString();
            }
          } catch {
            safeHref = '';
          }
        }
        // Remove adjacent Next/Previous chapter links by exact URL match regardless of link text
        if (this.removeNavLinks && safeHref && this.nextPrevUrls.size > 0 && !node.querySelector('img')) {
          const normSafe = normalizeHrefForCompare(safeHref, baseUrl);
          if (normSafe && this.nextPrevUrls.has(normSafe)) {
            return null;
          }
        }
        if (!safeHref && !safeId) {
          const frag = xmlDoc.createDocumentFragment();
          for (const child of node.childNodes) {
            const cloned = cloneClean(child);
            if (cloned) frag.appendChild(cloned);
          }
          return frag;
        }
        const cleanA = xmlDoc.createElementNS(XHTML_NS, 'a');
        if (safeHref) {
          cleanA.setAttribute('href', safeHref);
        }
        for (const child of node.childNodes) {
          const cloned = cloneClean(child);
          if (cloned) cleanA.appendChild(cloned);
        }
        if (INLINE_TAGS.has('a') && hasBlockChild(cleanA)) {
          return unwrapInlineWithBlocks(cleanA, xmlDoc);
        }
        if (safeId && !emittedIds.has(safeId)) {
          cleanA.setAttribute('id', safeId);
          emittedIds.add(safeId);
        }
        return cleanA;
      }

      // Map legacy formatting tags (<big>, <center>, <font>, <u>, <s>) cleanly to semantic XHTML
      let targetTag = rawTag;
      const semanticClasses = this.extractSemanticClasses(node, rawTag);
      if (rawTag === 'big') {
        targetTag = 'span';
        semanticClasses.push('wpb-lg');
      } else if (rawTag === 'font') {
        targetTag = 'span';
      } else if (rawTag === 'u') {
        targetTag = 'span';
        semanticClasses.push('wpb-underline');
      } else if (rawTag === 's') {
        targetTag = 'span';
        semanticClasses.push('wpb-strike');
      } else if (rawTag === 'center') {
        targetTag = 'div';
      }

      if (UNWRAP_TAGS.has(targetTag) || !ALLOWED_TAGS.has(targetTag)) {
        const frag = xmlDoc.createDocumentFragment();
        for (const child of node.childNodes) {
          const cloned = cloneClean(child);
          if (cloned) frag.appendChild(cloned);
        }
        return frag;
      }

      const cleanEl = xmlDoc.createElementNS(XHTML_NS, targetTag);
      const rawId = (node.getAttribute('id') || '').trim();
      const candidateId =
        validIdRx.test(rawId) && !/^_?Toc\d/i.test(rawId) && !emittedIds.has(rawId) ? rawId : '';
      if (semanticClasses.length > 0) {
        cleanEl.setAttribute('class', [...new Set(semanticClasses)].join(' '));
      }

      if (targetTag === 'td' || targetTag === 'th') {
        const colspan = node.getAttribute('colspan');
        const rowspan = node.getAttribute('rowspan');
        if (colspan && /^[1-9]\d*$/.test(colspan)) {
          cleanEl.setAttribute('colspan', String(Math.min(1000, Number(colspan))));
        }
        if (rowspan && /^[1-9]\d*$/.test(rowspan)) {
          cleanEl.setAttribute('rowspan', String(Math.min(1000, Number(rowspan))));
        }
      }

      for (const child of node.childNodes) {
        const cloned = cloneClean(child);
        if (cloned) cleanEl.appendChild(cloned);
      }

      if (targetTag !== 'br' && targetTag !== 'hr' && targetTag !== 'td' && targetTag !== 'th') {
        const hasActiveChildId = Array.from(cleanEl.querySelectorAll('[id]')).some((el) =>
          activeFragments.has(el.getAttribute('id'))
        );
        const hasContent =
          cleanEl.textContent.trim().length > 0 ||
          (candidateId && activeFragments.has(candidateId)) ||
          hasActiveChildId ||
          Boolean(cleanEl.querySelector('img, br, hr'));
        if (!hasContent) {
          if (INLINE_TAGS.has(targetTag) && cleanEl.textContent.length > 0) {
            return xmlDoc.createTextNode(' ');
          }
          return null;
        }
      }

      if (INLINE_TAGS.has(targetTag) && hasBlockChild(cleanEl)) {
        return unwrapInlineWithBlocks(cleanEl, xmlDoc);
      }

      if (candidateId && !emittedIds.has(candidateId)) {
        cleanEl.setAttribute('id', candidateId);
        emittedIds.add(candidateId);
      }

      return cleanEl;
    };

    const outNodesRaw = [];
    for (const child of workRoot.childNodes) {
      const cleaned = cloneClean(child);
      if (!cleaned) continue;
      if (cleaned.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
        for (const fragChild of Array.from(cleaned.childNodes)) {
          outNodesRaw.push(fragChild);
        }
      } else {
        outNodesRaw.push(cleaned);
      }
    }

    const outNodes = normalizeBrParagraphNodeList(xmlDoc, outNodesRaw);

    // Remove duplicate leading chapter title heading when serializeChapterXhtml will already emit it
    if (this.chapterTitle && outNodes.length > 0) {
      const normalizeHeadingKey = (text) =>
        String(text || '')
          .toLowerCase()
          .replace(/[\s\-–—:|]+/g, ' ')
          .trim();
      const targetHeadingKey = normalizeHeadingKey(this.chapterTitle);
      const isDuplicateHeadingEl = (el) => {
        if (el?.nodeType !== Node.ELEMENT_NODE || !/^h[1-3]$/i.test(el.tagName) || el.querySelector('img')) {
          return false;
        }
        const headingKey = normalizeHeadingKey(el.textContent || '');
        return Boolean(headingKey && targetHeadingKey && headingKey === targetHeadingKey);
      };

      const firstEl = outNodes.find(
        (n) => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim())
      );
      if (isDuplicateHeadingEl(firstEl)) {
        const idx = outNodes.indexOf(firstEl);
        if (idx !== -1) outNodes.splice(idx, 1);
      } else if (
        firstEl?.nodeType === Node.ELEMENT_NODE &&
        firstEl.tagName.toLowerCase() === 'div' &&
        !firstEl.getAttribute('id') &&
        !firstEl.getAttribute('class')
      ) {
        const firstChildEl = Array.from(firstEl.childNodes).find(
          (n) => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim())
        );
        if (isDuplicateHeadingEl(firstChildEl)) {
          firstChildEl.remove();
          if (!firstEl.querySelector('img, br, hr, [id]') && !firstEl.textContent.trim()) {
            const idx = outNodes.indexOf(firstEl);
            if (idx !== -1) outNodes.splice(idx, 1);
          }
        }
      }
    }

    // Prune intra-chapter #fragment links whose target element was dropped/unwrapped during sanitization
    const survivingIds = new Set();
    for (const n of outNodes) {
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const ownId = n.getAttribute?.('id');
      if (ownId) survivingIds.add(ownId);
      for (const el of n.querySelectorAll?.('[id]') || []) {
        const id = el.getAttribute('id');
        if (id) survivingIds.add(id);
      }
    }
    for (let i = outNodes.length - 1; i >= 0; i--) {
      const root = outNodes[i];
      if (root.nodeType !== Node.ELEMENT_NODE) continue;
      const anchors =
        root.tagName?.toLowerCase() === 'a'
          ? [root, ...Array.from(root.querySelectorAll('a[href^="#"]'))]
          : Array.from(root.querySelectorAll('a[href^="#"]'));
      for (const a of anchors) {
        const href = (a.getAttribute('href') || '').trim();
        if (!href.startsWith('#')) continue;
        const frag = href.slice(1);
        if (survivingIds.has(frag)) continue;
        a.removeAttribute('href');
        if (!a.getAttribute('id')) {
          if (a === root) {
            const children = Array.from(a.childNodes);
            outNodes.splice(i, 1, ...children);
          } else if (a.parentNode) {
            a.replaceWith(...Array.from(a.childNodes));
          }
        }
      }
    }

    return { xmlDoc, nodes: outNodes, images };
  }
}

export function sanitizeChapterContent(contentRoot, baseUrl, options = {}) {
  return new HtmlSanitizer(options).sanitize(contentRoot, baseUrl);
}
