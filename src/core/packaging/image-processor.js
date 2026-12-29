/**
 * Image pipeline for EPUB packaging: magic-byte MIME sniffing, resilient fetching
 * (credentialed + anonymous retry + DNR Referer fallback), and safe canvas optimization.
 */
import { applyImageRefererRule, clearImageRefererRules } from '../network/dnr-rules.js';
import { assertSafeHttpUrl } from '../network/net-fetcher.js';

const ALLOWED_RASTER_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp'
]);

function normalizeDeclaredImageMime(rawMime) {
  const clean = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpg') return 'image/jpeg';
  return clean;
}

function stripLeadingXmlComments(str) {
  let s = str.trimStart();
  while (s.startsWith('<!--')) {
    const endIdx = s.indexOf('-->', 4);
    if (endIdx === -1) break;
    s = s.slice(endIdx + 3).trimStart();
  }
  return s;
}

export function sniffImageMime(bytes) {
  if (!bytes || bytes.length < 4) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // AVIF: ....ftyp(avif|avis|mif1)
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // Detect mislabeled HTML error pages or SVG XML payloads (skipping optional UTF-8 BOM and leading comments)
  const startOffset =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  let head = '';
  const limit = Math.min(bytes.length, startOffset + 512);
  for (let i = startOffset; i < limit; i++) {
    head += String.fromCharCode(bytes[i]);
  }
  const withoutComments = stripLeadingXmlComments(head);
  if (/^(?:<!doctype\s+html|<html\b|<head\b|<body\b|<script\b|<iframe\b)/i.test(withoutComments)) {
    return 'text/html';
  }
  let svgCheck = withoutComments;
  if (/^<\?xml\b/i.test(svgCheck)) {
    const endPi = svgCheck.indexOf('?>');
    if (endPi !== -1) svgCheck = stripLeadingXmlComments(svgCheck.slice(endPi + 2));
  }
  if (/^<!doctype\s+svg\b/i.test(svgCheck)) {
    const endDt = svgCheck.indexOf('>');
    if (endDt !== -1) svgCheck = stripLeadingXmlComments(svgCheck.slice(endDt + 1));
  }
  if (/^<svg\b/i.test(svgCheck)) {
    return 'image/svg+xml';
  }
  return null;
}

export function decodeDataUrlToBlob(dataUrl) {
  const match = String(dataUrl).match(/^data:([^;,]+)?(?:;charset=[^;,]+)?(;base64)?,(.*)$/is);
  if (!match) throw new Error('Invalid data URL for image');
  const declaredMime = normalizeDeclaredImageMime(match[1] || 'image/png');
  if (declaredMime === 'image/svg+xml' || declaredMime === 'text/html') {
    throw new Error(`Unsafe image data URL MIME (${declaredMime})`);
  }
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';
  let bytes;
  if (isBase64) {
    const bin = atob(payload);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(payload));
  }
  if (bytes.length === 0) {
    throw new Error('Empty image data URL payload');
  }
  const sniffed = sniffImageMime(bytes);
  if (sniffed === 'text/html' || sniffed === 'image/svg+xml') {
    throw new Error(`Unsafe image data URL payload (${sniffed})`);
  }
  const mime = sniffed || (ALLOWED_RASTER_MIMES.has(declaredMime) ? declaredMime : null);
  if (!mime) {
    throw new Error(`Unsupported image data URL MIME (${declaredMime})`);
  }
  return { blob: new Blob([bytes], { type: mime }), bytes, mime };
}

function isNonLoopbackHttpUrl(rawUrl) {
  return /^http:\/\/(?!localhost(?::|\/|$)|127\.0\.0\.1(?::|\/|$)|\[::1\](?::|\/|$))/i.test(String(rawUrl || ''));
}

async function tryFetchImageResponse(targetUrl, signal, { refererUrl = '', canTryReferer = false } = {}) {
  let resp = null;
  let firstErr = null;
  try {
    resp = await fetch(targetUrl, { credentials: 'include', signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    firstErr = err;
  }

  // Some CDNs / S3 buckets reject credentialed requests or Referer headers with 400/401/403/404/406 or CORS errors
  if (!resp || !resp.ok) {
    try {
      const anonResp = await fetch(targetUrl, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal
      });
      if (anonResp.ok || !resp) {
        resp = anonResp;
      }
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (!resp && !canTryReferer) {
        return { resp: null, firstErr: firstErr || err };
      }
      if (!resp && !firstErr) firstErr = err;
    }
  }

  // Some hotlink-protected CDNs reject fetches lacking a same-site/source Referer header
  if ((!resp || !resp.ok) && canTryReferer) {
    const installed = await applyImageRefererRule(targetUrl, refererUrl);
    if (installed) {
      try {
        const refResp = await fetch(targetUrl, { credentials: 'include', signal });
        if (refResp.ok || !resp) {
          resp = refResp;
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        if (!resp) return { resp: null, firstErr: firstErr || err };
      } finally {
        await clearImageRefererRules(targetUrl, refererUrl);
      }
    }
  }

  return { resp, firstErr };
}

export async function fetchImageBytes(url, signal, { refererUrl = '' } = {}) {
  if (/^data:/i.test(String(url || '').trim())) {
    return decodeDataUrlToBlob(url);
  }
  const safeUrl = assertSafeHttpUrl(url);
  const canTryReferer = Boolean(refererUrl && /^https?:\/\//i.test(refererUrl));

  let activeUrl = safeUrl;
  let { resp, firstErr } = await tryFetchImageResponse(activeUrl, signal, { refererUrl, canTryReferer });

  if ((!resp || !resp.ok) && isNonLoopbackHttpUrl(safeUrl)) {
    const httpsUrl = `https://${safeUrl.slice(7)}`;
    const httpsAttempt = await tryFetchImageResponse(httpsUrl, signal, { refererUrl, canTryReferer });
    if (httpsAttempt.resp?.ok || (!resp && httpsAttempt.resp)) {
      activeUrl = httpsUrl;
      resp = httpsAttempt.resp;
      firstErr = httpsAttempt.firstErr;
    } else if (!resp && !firstErr && httpsAttempt.firstErr) {
      firstErr = httpsAttempt.firstErr;
    }
  }

  if (!resp) {
    throw firstErr || new Error(`Failed to fetch image ${activeUrl}`);
  }
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} while fetching image ${activeUrl}`);
  }
  const rawBlob = await resp.blob();
  const bytes = new Uint8Array(await rawBlob.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error(`Empty image payload while fetching ${safeUrl}`);
  }
  const declaredMime = normalizeDeclaredImageMime(rawBlob.type);
  if (
    declaredMime &&
    (declaredMime === 'image/svg+xml' ||
      /^text\//i.test(declaredMime) ||
      /^application\/(?:json|xml|xhtml\+xml)/i.test(declaredMime))
  ) {
    throw new Error(`Invalid image MIME (${declaredMime}) while fetching ${safeUrl}`);
  }
  const sniffed = sniffImageMime(bytes);
  if (sniffed === 'text/html' || sniffed === 'image/svg+xml') {
    throw new Error(`Invalid image payload (${sniffed}) while fetching ${safeUrl}`);
  }
  const mime = sniffed || (ALLOWED_RASTER_MIMES.has(declaredMime) ? declaredMime : null);
  if (!mime) {
    throw new Error(`Unrecognized image payload (${declaredMime || 'unknown'}) while fetching ${safeUrl}`);
  }
  const blob = rawBlob.type === mime ? rawBlob : new Blob([bytes], { type: mime });
  return { blob, bytes, mime };
}

/**
 * Shared image fetch + optional canvas conversion + binary dimension inspection helper
 * for EPUB and CBZ packaging.
 */
export async function fetchAndPrepareImage({
  candidates = [],
  refererUrl = '',
  convert = false,
  convertOpts = {},
  signal,
  onLog,
  label = ''
}) {
  const errs = [];
  let fetched = null;
  let usedUrl = candidates[0] || '';
  for (const candidateUrl of candidates) {
    if (!candidateUrl) continue;
    try {
      fetched = await fetchImageBytes(candidateUrl, signal, { refererUrl });
      usedUrl = candidateUrl;
      break;
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      errs.push(err?.message || String(err));
    }
  }
  if (!fetched) {
    throw new Error(errs.join(' | ') || 'Failed to fetch image');
  }

  let { bytes, mime } = fetched;
  let converted = false;
  if (convert) {
    const conv = await tryConvertImage(fetched.blob, fetched.bytes, mime, convertOpts, {
      onLog,
      label: label ? `${label} (${usedUrl})` : usedUrl
    });
    bytes = conv.bytes;
    mime = conv.mime;
    converted = conv.converted;
  }

  const dims = readImageDimensions(bytes, mime);
  return {
    bytes,
    mime,
    ext: extFromMime(mime),
    dims,
    converted,
    usedUrl,
    originalMime: fetched.mime
  };
}

export async function convertImageViaCanvas(
  blob,
  { maxDim = 1080, forceJpeg = false, outputMime = '', quality = 0.88, grayscale = false }
) {
  const bitmap = await createImageBitmap(blob);
  try {
    let { width, height } = bitmap;
    if (maxDim > 0 && (width > maxDim || height > maxDim)) {
      const scale = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const reqMime = normalizeDeclaredImageMime(outputMime);
    const outMime = forceJpeg
      ? 'image/jpeg'
      : reqMime === 'image/png' || reqMime === 'image/jpeg'
        ? reqMime
        : (blob.type === 'image/png' ? 'image/png' : 'image/jpeg');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (outMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }
    if (grayscale) {
      ctx.filter = 'grayscale(100%)';
    }
    ctx.drawImage(bitmap, 0, 0, width, height);

    const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, outMime, quality));
    if (!outBlob) {
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || 'image/jpeg' };
    }
    return { bytes: new Uint8Array(await outBlob.arrayBuffer()), mime: outMime };
  } finally {
    bitmap.close();
  }
}

export async function tryConvertImage(blob, rawBytes, rawMime, convertOpts, { onLog, label }) {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    onLog?.(`[IMG] Canvas indisponível para ${label}; mantendo original (${rawMime})`, 'debug');
    return { bytes: rawBytes, mime: rawMime, converted: false };
  }
  try {
    const conv = await convertImageViaCanvas(blob, convertOpts);
    return { bytes: conv.bytes, mime: conv.mime, converted: true };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    onLog?.(
      `[IMG] Conversão via canvas falhou em ${label} (${err?.message || err}); mantendo imagem original (${rawMime}, ${(rawBytes.length / 1024).toFixed(1)} KB)`,
      'warn'
    );
    return { bytes: rawBytes, mime: rawMime, converted: false };
  }
}

export function extFromMime(mime) {
  if (/png/i.test(mime)) return 'png';
  if (/gif/i.test(mime)) return 'gif';
  if (/webp/i.test(mime)) return 'webp';
  if (/avif/i.test(mime)) return 'avif';
  if (/bmp/i.test(mime)) return 'bmp';
  return 'jpg';
}

function normalizeImageDimensions(width, height) {
  const w = Math.trunc(Number(width));
  const h = Math.trunc(Number(height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w > 32768 || h > 32768) {
    return null;
  }
  return { width: w, height: h };
}

/**
 * Parse natural pixel dimensions directly from PNG, GIF, JPEG, WebP, or BMP headers
 * without requiring Canvas / ImageDecoder.
 */
export function readImageDimensions(bytes, mime = '') {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (arr.length < 10) return null;
  const resolvedMime = String(mime || sniffImageMime(arr) || '').toLowerCase();

  // PNG: IHDR chunk at fixed bytes 12..23
  if (
    resolvedMime === 'image/png' &&
    arr.length >= 24 &&
    arr[0] === 0x89 &&
    arr[1] === 0x50 &&
    arr[12] === 0x49 &&
    arr[13] === 0x48 &&
    arr[14] === 0x44 &&
    arr[15] === 0x52
  ) {
    const w = ((arr[16] << 24) | (arr[17] << 16) | (arr[18] << 8) | arr[19]) >>> 0;
    const h = ((arr[20] << 24) | (arr[21] << 16) | (arr[22] << 8) | arr[23]) >>> 0;
    return normalizeImageDimensions(w, h);
  }

  // GIF: Logical Screen Descriptor at bytes 6..9
  if (resolvedMime === 'image/gif' && arr.length >= 10 && arr[0] === 0x47 && arr[1] === 0x49) {
    const w = arr[6] | (arr[7] << 8);
    const h = arr[8] | (arr[9] << 8);
    return normalizeImageDimensions(w, h);
  }

  // BMP: BITMAPCOREHEADER (12B) or BITMAPINFOHEADER (>=40B)
  if (resolvedMime === 'image/bmp' && arr.length >= 22 && arr[0] === 0x42 && arr[1] === 0x4d) {
    const dibSize = arr[14] | (arr[15] << 8) | (arr[16] << 16) | (arr[17] << 24);
    if (dibSize === 12) {
      return normalizeImageDimensions(arr[18] | (arr[19] << 8), arr[20] | (arr[21] << 8));
    }
    if (arr.length >= 26) {
      const w = arr[18] | (arr[19] << 8) | (arr[20] << 16) | (arr[21] << 24);
      const rawH = arr[22] | (arr[23] << 8) | (arr[24] << 16) | (arr[25] << 24);
      return normalizeImageDimensions(w, Math.abs(rawH));
    }
    return null;
  }

  // WebP: VP8 (lossy), VP8L (lossless), VP8X (extended)
  if (
    resolvedMime === 'image/webp' &&
    arr.length >= 26 &&
    arr[0] === 0x52 &&
    arr[1] === 0x49 &&
    arr[8] === 0x57 &&
    arr[9] === 0x45
  ) {
    const chunk = String.fromCharCode(arr[12], arr[13], arr[14], arr[15]);
    if (chunk === 'VP8X' && arr.length >= 30) {
      const w = 1 + (arr[24] | (arr[25] << 8) | (arr[26] << 16));
      const h = 1 + (arr[27] | (arr[28] << 8) | (arr[29] << 16));
      return normalizeImageDimensions(w, h);
    }
    if (chunk === 'VP8L' && arr.length >= 25 && arr[20] === 0x2f) {
      const bits = (arr[21] | (arr[22] << 8) | (arr[23] << 16) | (arr[24] << 24)) >>> 0;
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >>> 14) & 0x3fff) + 1;
      return normalizeImageDimensions(w, h);
    }
    if (chunk === 'VP8 ' && arr.length >= 30 && arr[23] === 0x9d && arr[24] === 0x01 && arr[25] === 0x2a) {
      const w = (arr[26] | (arr[27] << 8)) & 0x3fff;
      const h = (arr[28] | (arr[29] << 8)) & 0x3fff;
      return normalizeImageDimensions(w, h);
    }
    return null;
  }

  // JPEG: scan SOF segments cleanly
  if (resolvedMime === 'image/jpeg' && arr.length >= 4 && arr[0] === 0xff && arr[1] === 0xd8) {
    let i = 2;
    while (i + 3 < arr.length) {
      if (arr[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < arr.length && arr[i] === 0xff) i++;
      if (i >= arr.length) break;
      const marker = arr[i++];
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      if (i + 1 >= arr.length) break;
      const segLen = (arr[i] << 8) | arr[i + 1];
      if (segLen < 2 || i + segLen > arr.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7) {
        const h = (arr[i + 3] << 8) | arr[i + 4];
        const w = (arr[i + 5] << 8) | arr[i + 6];
        return normalizeImageDimensions(w, h);
      }
      i += segLen;
    }
  }

  return null;
}

/**
 * Compute a fast deterministic content fingerprint (byte length + 32-bit rolling hash)
 * so identical images served under different URLs are embedded only once in the EPUB.
 */
export function hashImageBytes(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  let hash = 0;
  for (let i = 0; i < arr.length; i++) {
    hash = ((hash << 5) - hash + arr[i]) | 0;
  }
  const lenHex = (arr.length >>> 0).toString(16).padStart(8, '0');
  const hashHex = (hash >>> 0).toString(16).padStart(8, '0');
  return `${lenHex}-${hashHex}`;
}

/**
 * Inspect binary chunks to detect animated GIF, APNG (acTL), or animated WebP (ANIM/ANMF)
 * so compression never flattens animated illustrations.
 */
export function isAnimatedImage(bytes, mime = '') {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  const lower = String(mime || '').toLowerCase();
  if (arr.length < 16) return false;
  if (lower !== 'image/gif' && lower !== 'image/png' && lower !== 'image/webp') {
    return false;
  }

  const scanLimit = Math.min(arr.length, 65536) - 4;
  if (lower === 'image/gif') {
    let gceCount = 0;
    for (let i = 6; i <= scanLimit; i++) {
      if (arr[i] === 0x21 && arr[i + 1] === 0xf9 && arr[i + 2] === 0x04) {
        gceCount++;
        if (gceCount >= 2) return true;
      }
    }
    return false;
  }
  if (lower === 'image/png') {
    // APNG animation control chunk: "acTL" (0x61 0x63 0x54 0x4C)
    for (let i = 8; i <= scanLimit; i++) {
      if (arr[i] === 0x61 && arr[i + 1] === 0x63 && arr[i + 2] === 0x54 && arr[i + 3] === 0x4c) {
        return true;
      }
    }
    return false;
  }
  if (lower === 'image/webp') {
    // Animated WebP chunks: "ANIM" or "ANMF"
    for (let i = 12; i <= scanLimit; i++) {
      if (
        arr[i] === 0x41 &&
        arr[i + 1] === 0x4e &&
        ((arr[i + 2] === 0x49 && arr[i + 3] === 0x4d) || (arr[i + 2] === 0x4d && arr[i + 3] === 0x46))
      ) {
        return true;
      }
    }
  }
  return false;
}
