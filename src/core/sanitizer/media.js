/**
 * Media URL resolution (`srcset`, `<picture>`, lazy-loading attributes),
 * Cloudflare email deobfuscation, and hidden CSS class extraction for HtmlSanitizer.
 */
import { stripInvalidXmlChars } from './xhtml-serializer.js';

export const DIRECT_IMAGE_URL_RX = /\.(?:jpe?g|png|gif|webp|avif)(?:[?#].*)?$/i;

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

export function parseSrcsetBestUrl(rawSrcset) {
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

export function resolveImageUrl(imgEl, baseUrl) {
  const pictureSources = [];
  if (imgEl.parentElement?.tagName?.toLowerCase() === 'picture') {
    for (const source of imgEl.parentElement.querySelectorAll('source')) {
      pictureSources.push(
        parseSrcsetBestUrl(source.getAttribute('data-srcset')),
        parseSrcsetBestUrl(source.getAttribute('srcset'))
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
    imgEl.getAttribute('data-image-src'),
    imgEl.getAttribute('data-img'),
    imgEl.getAttribute('data-echo'),
    imgEl.getAttribute('data-pagespeed-lazy-src'),
    imgEl.getAttribute('data-webp'),
    parseSrcsetBestUrl(imgEl.getAttribute('data-srcset')),
    parseSrcsetBestUrl(imgEl.getAttribute('srcset')),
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
        if (/(?:^|\/)(?:blank|spacer|transparent|bg_transparency|transparency|pixel|1x1|loading|placeholder)\.(?:gif|png|svg)(?:$|\?)/i.test(u.pathname)) {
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
