/**
 * Object-oriented DOM sanitizer that converts untrusted chapter HTML into strict,
 * e-reader-friendly XHTML while preserving semantic typography and inline spacing.
 */

import { EPUB_NS, XHTML_NS, escapeXml, serializeChapterXhtml, stripInvalidXmlChars } from './xhtml-serializer.js';
import { BLOCK_TAGS, normalizeBrParagraphNodeList } from './br-normalizer.js';
import {
  DIRECT_IMAGE_URL_RX,
  decodeCloudflareEmail,
  extractHiddenClassesFromStyles,
  parseSrcsetBestUrl,
  resolveImageUrl
} from './media.js';

export {
  EPUB_NS,
  XHTML_NS,
  decodeCloudflareEmail,
  escapeXml,
  extractHiddenClassesFromStyles,
  serializeChapterXhtml,
  stripInvalidXmlChars
};

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'br', 'hr',
  'b', 'strong', 'i', 'em', 'del', 'sup', 'sub', 'small',
  'ruby', 'rt', 'rp', 'rb',
  'blockquote', 'pre', 'code',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'a', 'img', 'figure', 'figcaption'
]);

const UNWRAP_TAGS = new Set(['center', 'article', 'section', 'main', 'header', 'footer']);

const INLINE_TAGS = new Set([
  'span', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'sup', 'sub', 'small', 'code', 'a',
  'ruby', 'rt', 'rp', 'rb'
]);

function normalizeHrefForCompare(rawUrl, baseUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim(), baseUrl);
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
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
  /[íi]ndice|sum[áa]rio|table\s+of\s+contents|lista\s+de\s+cap[íi]tulos/i,
  /^(?:次へ|前へ|次の話|前の話|下一章|上一章|目次|目录|目錄|목차)$/
];

const NAV_PROSE_BLOCK_TAGS = new Set([
  'p', 'li', 'td', 'th', 'dt', 'dd', 'blockquote', 'figcaption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'
]);

const NAV_CONTAINER_BLOCK_TAGS = new Set([
  'div', 'section', 'article', 'main', 'aside', 'nav', 'header', 'footer'
]);

function isStandaloneNavLink(anchorEl) {
  let cur = anchorEl?.parentElement || null;
  while (
    cur &&
    !NAV_PROSE_BLOCK_TAGS.has(cur.tagName?.toLowerCase()) &&
    !NAV_CONTAINER_BLOCK_TAGS.has(cur.tagName?.toLowerCase())
  ) {
    cur = cur.parentElement;
  }
  if (!cur) return true;
  const tag = cur.tagName?.toLowerCase();
  if (tag === 'nav') return true;

  const hasBlockChildren =
    NAV_CONTAINER_BLOCK_TAGS.has(tag) &&
    Array.from(cur.children || []).some((ch) => {
      const chTag = ch.tagName?.toLowerCase();
      return NAV_PROSE_BLOCK_TAGS.has(chTag) || NAV_CONTAINER_BLOCK_TAGS.has(chTag);
    });

  let nonLinkText = '';
  if (hasBlockChildren) {
    for (const child of cur.childNodes || []) {
      if (child.nodeType === 3) {
        nonLinkText += child.nodeValue || '';
      } else if (child.nodeType === 1) {
        const cTag = child.tagName?.toLowerCase();
        if (cTag === 'a' || NAV_PROSE_BLOCK_TAGS.has(cTag) || NAV_CONTAINER_BLOCK_TAGS.has(cTag)) continue;
        const clone = child.cloneNode(true);
        for (const a of clone.querySelectorAll('a')) a.remove();
        nonLinkText += clone.textContent || '';
      }
    }
  } else {
    const clone = cur.cloneNode(true);
    for (const a of clone.querySelectorAll('a')) a.remove();
    nonLinkText = clone.textContent || '';
  }

  return !/[\p{L}\p{N}]/u.test(nonLinkText);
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
        el.hasAttribute('data-image-src') ||
        el.hasAttribute('data-img') ||
        el.hasAttribute('data-echo') ||
        el.hasAttribute('data-pagespeed-lazy-src') ||
        el.hasAttribute('data-webp') ||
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
    const ariaLabel = (el.getAttribute('aria-label') || '').trim().toLowerCase();
    if (ariaLabel === 'advertisement' && !el.querySelector?.('p')) {
      return true;
    }
    const cls = rawCls.toLowerCase();
    if (/(^|\s)(sr-only|visually-hidden)(\s|$)/.test(cls) && !el.querySelector?.('img') && !isLazyImg) {
      return true;
    }
    if (
      /(^|\s)(code-block|ads|ad-slot|ad-container|ad-wrapper|advertisement|ad-banner|adsby|share-?buttons|naveg|nextprev|wp-block-buttons)(\s|$)/.test(
        cls
      )
    ) {
      return true;
    }
    const role = (el.getAttribute('role') || '').trim().toLowerCase();
    const rawId = (el.getAttribute('id') || '').toLowerCase();
    if (
      (role === 'dialog' || role === 'alertdialog' || /toaster|toast-container/.test(rawId) || /(?:^|[\s_-])(?:toaster|toast-container|toast-msg)(?:$|[\s_-])/i.test(cls)) &&
      !el.querySelector?.('img') &&
      (el.textContent || '').trim().length <= 400
    ) {
      return true;
    }
    if (
      (el.hasAttribute('data-nosnippet') || /(?:^|[\s_-])watermark(?:$|[\s_-])/i.test(cls)) &&
      !el.querySelector?.('img') &&
      (el.textContent || '').trim().length <= 160
    ) {
      return true;
    }
    return false;
  }

  isNavContainer(el) {
    if (!this.removeNavLinks) return false;
    const links = el.querySelectorAll('a');
    if (links.length === 0) return false;
    const text = (el.textContent || '').trim();
    if (text.length > 140) return false;
    const hasNavLink = Array.from(links).some((a) =>
      NAV_LINK_PATTERNS.some((rx) => rx.test((a.textContent || '').trim()))
    );
    if (!hasNavLink) return false;
    // Only treat the container as pure navigation chrome if stripping its links leaves no prose words
    const clone = el.cloneNode(true);
    for (const a of clone.querySelectorAll('a')) a.remove();
    return !/[\p{L}\p{N}]/u.test(clone.textContent || '');
  }

  parseSrcsetBestUrl(rawSrcset) {
    return parseSrcsetBestUrl(rawSrcset);
  }

  resolveImageUrl(imgEl, baseUrl) {
    return resolveImageUrl(imgEl, baseUrl);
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

    const cloneClean = (node, inPreformatted = false) => {
      if (node.nodeType === Node.TEXT_NODE) {
        let cleanText = stripInvalidXmlChars(node.nodeValue || '').replace(/[\u007f\u200b-\u200d\ufeff]/g, '');
        if (!inPreformatted && cleanText) {
          cleanText = cleanText.replace(/\u00a0/g, ' ').replace(/[ \t]{2,}/g, ' ');
        }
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
        const rawW = Number.parseInt(node.getAttribute('width') || '', 10);
        const rawH = Number.parseInt(node.getAttribute('height') || '', 10);
        const width = Number.isFinite(rawW) && rawW > 0 ? rawW : 0;
        const height = Number.isFinite(rawH) && rawH > 0 ? rawH : 0;
        images.push({
          originalUrl: resolvedUrl,
          fallbackUrl,
          ...(width > 0 ? { width } : {}),
          ...(height > 0 ? { height } : {}),
          element: cleanImg
        });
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
        const standaloneNav = this.removeNavLinks && isStandaloneNavLink(node);
        if (standaloneNav && NAV_LINK_PATTERNS.some((rx) => rx.test(linkText))) {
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
        if (standaloneNav && safeHref && this.nextPrevUrls.size > 0 && !node.querySelector('img')) {
          const normSafe = normalizeHrefForCompare(safeHref, baseUrl);
          if (normSafe && this.nextPrevUrls.has(normSafe)) {
            return null;
          }
        }
        if (!safeHref && !safeId) {
          const frag = xmlDoc.createDocumentFragment();
          for (const child of node.childNodes) {
            const cloned = cloneClean(child, inPreformatted);
            if (cloned) frag.appendChild(cloned);
          }
          return frag;
        }
        const cleanA = xmlDoc.createElementNS(XHTML_NS, 'a');
        if (safeHref) {
          cleanA.setAttribute('href', safeHref);
        }
        for (const child of node.childNodes) {
          const cloned = cloneClean(child, inPreformatted);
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

      const nextPre = inPreformatted || targetTag === 'pre' || targetTag === 'code';
      if (UNWRAP_TAGS.has(targetTag) || !ALLOWED_TAGS.has(targetTag)) {
        const frag = xmlDoc.createDocumentFragment();
        for (const child of node.childNodes) {
          const cloned = cloneClean(child, nextPre);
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
        const cloned = cloneClean(child, nextPre);
        if (cloned) cleanEl.appendChild(cloned);
      }

      if (targetTag !== 'br' && targetTag !== 'hr' && targetTag !== 'td' && targetTag !== 'th') {
        const hasContent =
          cleanEl.textContent.trim().length > 0 ||
          (candidateId && activeFragments.has(candidateId)) ||
          (activeFragments.size > 0 &&
            Array.from(cleanEl.querySelectorAll('[id]')).some((el) =>
              activeFragments.has(el.getAttribute('id'))
            )) ||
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

    // Remove duplicate leading chapter title headings when serializeChapterXhtml will already emit it
    if (this.chapterTitle && outNodes.length > 0) {
      const normalizeHeadingKey = (text) =>
        String(text || '')
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim();
      const targetHeadingKey = normalizeHeadingKey(this.chapterTitle);
      const PURE_CHAPTER_LABEL_PREFIX_RX =
        /^(?:chapter|cap[íi]tulo|cap|episode|epis[óo]dio|ep|ch)\s*\d+(?:\.\d+)?$/i;
      const isDuplicateTitleText = (candidateText) => {
        const raw = String(candidateText || '').trim();
        if (!raw || !targetHeadingKey) return false;
        if (raw.length > Math.max(180, targetHeadingKey.length + 24)) return false;
        const headingKey = normalizeHeadingKey(raw);
        if (!headingKey) return false;
        if (headingKey === targetHeadingKey) return true;
        return (
          targetHeadingKey.startsWith(`${headingKey} `) &&
          PURE_CHAPTER_LABEL_PREFIX_RX.test(headingKey)
        );
      };
      const isDuplicateHeadingEl = (el) => {
        if (el?.nodeType !== Node.ELEMENT_NODE) return false;
        const tag = el.tagName?.toLowerCase() || '';
        if (!/^(?:h[1-6]|p|div|header|span|strong|b)$/.test(tag)) return false;
        if (el.querySelector('img, svg, table, ul, ol, blockquote')) return false;
        if (
          (tag === 'div' || tag === 'header') &&
          el.querySelector('p, div, h1, h2, h3, h4, h5, h6, ul, ol, table') &&
          (el.textContent || '').trim().length > 180
        ) {
          return false;
        }
        return isDuplicateTitleText(el.textContent || '');
      };

      let removed = 0;
      while (removed < 4) {
        const firstEl = outNodes.find(
          (n) => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim())
        );
        if (!firstEl) break;
        if (isDuplicateHeadingEl(firstEl)) {
          const idx = outNodes.indexOf(firstEl);
          if (idx !== -1) outNodes.splice(idx, 1);
          removed++;
          continue;
        }
        if (
          firstEl.nodeType === Node.ELEMENT_NODE &&
          /^(?:div|header|section)$/i.test(firstEl.tagName)
        ) {
          const firstChildEl = Array.from(firstEl.childNodes).find(
            (n) => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim())
          );
          if (isDuplicateHeadingEl(firstChildEl)) {
            firstChildEl.remove();
            removed++;
            if (!firstEl.querySelector('img, br, hr, [id]') && !firstEl.textContent.trim()) {
              const idx = outNodes.indexOf(firstEl);
              if (idx !== -1) outNodes.splice(idx, 1);
            }
            continue;
          }
        }
        break;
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
