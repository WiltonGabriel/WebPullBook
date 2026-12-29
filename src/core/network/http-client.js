/**
 * HTTP document fetching, charset detection, retry/backoff, anti-bot heuristics, and DOM cache.
 */
import { normalizeSpaces, normalizeUrl } from '../text-utils.js';

const RATE_LIMIT_TEXT_RX =
  /wordfence|rate[\s_-]?limit|too many requests|exceeded the maximum|acesso.+limitado|temporarily blocked|locked out/i;

const RETRYABLE_HTTP_STATUSES = new Set([408, 445, 500, 502, 503, 504, 520, 522, 524]);

const CHAPTER_CONTENT_MARKER_SELECTOR =
  '#chp_raw, .epcontent, .reading-content, .reader-content, .rich-text-content, ol.toc_ol, .chapter-inner, #chr-content, #chapter-content';

/**
 * Detect character encoding from HTTP Content-Type header or HTML <meta charset> tags,
 * decoding raw response bytes cleanly without forcing UTF-8 on legacy sites.
 */
export function decodeHtmlBytes(bytes, headers = null) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  let charset = '';

  const contentType = headers?.get?.('content-type') || headers?.get?.('Content-Type') || '';
  const headerMatch = String(contentType).match(/charset\s*=\s*["']?([a-zA-Z0-9._-]+)["']?/i);
  if (headerMatch) {
    charset = headerMatch[1].trim().toLowerCase();
  }

  if (!charset && buf.length > 0) {
    const headLen = Math.min(buf.length, 2048);
    let asciiHead = '';
    for (let i = 0; i < headLen; i++) {
      asciiHead += String.fromCharCode(buf[i]);
    }
    const metaMatch =
      asciiHead.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i) ||
      asciiHead.match(/<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-zA-Z0-9._-]+)/i);
    if (metaMatch) {
      charset = metaMatch[1].trim().toLowerCase();
    }
  }

  if (charset) {
    try {
      return new TextDecoder(charset).decode(buf);
    } catch {
      // Fall back to UTF-8 if charset label is unsupported
    }
  }
  return new TextDecoder('utf-8').decode(buf);
}

/**
 * Lightweight in-memory cache for reusing an already-loaded first-page DOM or
 * same-pathname multi-chapter HTML pages without repeating HTTP requests.
 */
export class PageDomCache {
  constructor(maxEntries = 6) {
    this.maxEntries = maxEntries;
    this._byNormalizedUrl = new Map();
    this._lastPath = '';
    this._lastDoc = null;
  }

  set(url, doc) {
    if (!url || !doc) return;
    const norm = normalizeUrl(url);
    this._byNormalizedUrl.set(norm, doc);
    while (this._byNormalizedUrl.size > this.maxEntries) {
      const oldestKey = this._byNormalizedUrl.keys().next().value;
      this._byNormalizedUrl.delete(oldestKey);
    }
    try {
      const u = new URL(url);
      this._lastPath = `${u.origin}${u.pathname}${u.search}`;
      this._lastDoc = doc;
    } catch {
      // ignore invalid URL
    }
  }

  _cloneSafe(doc) {
    try {
      return typeof doc?.cloneNode === 'function' ? doc.cloneNode(true) : doc;
    } catch {
      return doc;
    }
  }

  get(url) {
    if (!url) return null;
    const norm = normalizeUrl(url);
    if (this._byNormalizedUrl.has(norm)) {
      return this._cloneSafe(this._byNormalizedUrl.get(norm));
    }
    try {
      const u = new URL(url);
      const pathKey = `${u.origin}${u.pathname}${u.search}`;
      if (this._lastDoc && this._lastPath === pathKey && u.hash) {
        return this._cloneSafe(this._lastDoc);
      }
    } catch {
      // ignore
    }
    return null;
  }

  clear() {
    this._byNormalizedUrl.clear();
    this._lastPath = '';
    this._lastDoc = null;
  }
}

export function assertSafeHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    const err = new Error(`URL inválida para captura SPA: ${rawUrl}`);
    err.nonRetryable = true;
    throw err;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error(`Protocolo bloqueado na captura SPA (${parsed.protocol}): apenas HTTP/HTTPS é permitido.`);
    err.nonRetryable = true;
    throw err;
  }
  return parsed.toString();
}

export async function fetchHtmlDocument(url, signal, onLog = null, { timeoutMs = 30000 } = {}) {
  const safeUrl = assertSafeHttpUrl(url);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const reqController = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => reqController.abort(signal?.reason);
  if (signal) signal.addEventListener('abort', onCallerAbort, { once: true });
  const reqTimer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          reqController.abort(new Error(`Timeout after ${timeoutMs}ms`));
        }, timeoutMs)
      : null;

  const startedAt = Date.now();
  let response;
  let html;
  try {
    response = await fetch(safeUrl, {
      credentials: 'include',
      signal: reqController.signal
    });
    const elapsedMs = Date.now() - startedAt;
    if (!response.ok) {
      let bodySnippet = '';
      try {
        bodySnippet = (await response.text()).slice(0, 2500);
      } catch {
        bodySnippet = '';
      }
      const err = new Error(`HTTP ${response.status} ao carregar ${safeUrl}`);
      err.status = response.status;
      const retryAfterRaw = response.headers?.get?.('Retry-After')?.trim();
      if (retryAfterRaw) {
        if (/^\d+$/.test(retryAfterRaw)) {
          err.retryAfterSec = parseInt(retryAfterRaw, 10);
        } else {
          const parsedDate = Date.parse(retryAfterRaw);
          if (Number.isFinite(parsedDate)) {
            const deltaSec = Math.ceil((parsedDate - Date.now()) / 1000);
            if (deltaSec > 0) err.retryAfterSec = deltaSec;
          }
        }
      }
      err.isRateLimit =
        response.status === 429 ||
        response.status === 509 ||
        (response.status === 503 && RATE_LIMIT_TEXT_RX.test(bodySnippet));
      onLog?.(`[NET] HTTP ${response.status} (${elapsedMs} ms) -> ${safeUrl}`, err.isRateLimit ? 'warn' : 'debug');
      throw err;
    }
    if (typeof response.arrayBuffer === 'function') {
      const rawBytes = new Uint8Array(await response.arrayBuffer());
      html = decodeHtmlBytes(rawBytes, response.headers);
    } else {
      html = await response.text();
    }
    const kb = (html.length / 1024).toFixed(1);
    const redirectedNote = response.url && response.url !== url ? ` -> redirecionado para ${response.url}` : '';
    onLog?.(`[NET] HTTP ${response.status} (${kb} KB, ${elapsedMs} ms) ${url}${redirectedNote}`, 'debug');
  } catch (err) {
    if (timedOut && !signal?.aborted) {
      throw new Error(`Tempo limite HTTP (${timeoutMs} ms) excedido ao carregar ${safeUrl}`);
    }
    throw err;
  } finally {
    if (reqTimer) clearTimeout(reqTimer);
    if (signal) signal.removeEventListener('abort', onCallerAbort);
  }
  const parsedDoc = new DOMParser().parseFromString(html, 'text/html');
  if (response.status === 202 && normalizeSpaces(parsedDoc.body?.textContent || '').length < 150) {
    parsedDoc._wpbHttp202Challenge = true;
  }
  return parsedDoc;
}

export function sleep(ms, signal) {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function fetchWithRetry(url, { retries = 2, timeoutMs = 30000, signal, onLog = null } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fetchHtmlDocument(url, signal, onLog, { timeoutMs });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      // Do not hammer rate-limiting firewalls or retry deterministic validation errors
      if (err.isRateLimit || err.nonRetryable) throw err;
      const retryable = !err.status || err.status >= 500 || RETRYABLE_HTTP_STATUSES.has(err.status);
      if (!retryable || attempt >= retries) throw err;
      attempt += 1;
      const waitMs = 1200 * attempt;
      onLog?.(
        `[NET] Retry ${attempt}/${retries} para ${url} (${err.status ? `HTTP ${err.status}` : err.message}); aguardando ${waitMs}ms`,
        'warn'
      );
      await sleep(waitMs, signal);
    }
  }
}

export function isAntiBotChallengeDocument(doc) {
  if (!doc) return false;
  if (doc.querySelector(CHAPTER_CONTENT_MARKER_SELECTOR)) return false;

  const title = normalizeSpaces(doc.title || '');
  const hasChallengeEl = Boolean(
    doc.querySelector(
      '#challenge-running, #cf-challenge-running, #challenge-stage, #challenge-error-text, form#challenge-form, iframe[src*="challenges.cloudflare.com"]'
    )
  );
  if (hasChallengeEl) return true;

  const fullTextLen = (doc.body?.textContent || '').trim().length;
  if (fullTextLen > 4000) return false;

  const isChallengeTitle =
    /^(?:just a moment|um momento|un momento|un instant|einen moment|un attimo|checking your browser|verificação de segurança)\b|^attention required!\s*\|\s*cloudflare|^ddos-guard/i.test(
      title
    );
  if (isChallengeTitle) return true;

  const bodyText = normalizeSpaces((doc.body?.textContent || '').slice(0, 2000));
  return /este site utiliza um serviço de segurança para proteção contra bots|this website is using a security service to protect itself from online attacks|performing security verification|executando verificação de segurança|enable javascript and cookies to continue|ative o javascript e os cookies para continuar/i.test(
    bodyText
  );
}

export function isRateLimitDocument(doc) {
  if (!doc) return false;
  if (doc.querySelector(CHAPTER_CONTENT_MARKER_SELECTOR)) return false;
  const fullTextLen = (doc.body?.textContent || '').trim().length;
  if (fullTextLen > 4000) return false;
  const text = normalizeSpaces(`${doc.title || ''} ${(doc.body?.textContent || '').slice(0, 2000)}`);
  return RATE_LIMIT_TEXT_RX.test(text) || /\berror\s*1015\b|you are being rate limited/i.test(text);
}
