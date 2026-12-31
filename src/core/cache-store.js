import { isDecorativeOrNoiseImageUrl } from './packaging/comic-helpers.js';
import { XHTML_NS, serializeChapterXhtml } from './sanitizer/sanitizer.js';

const DB_NAME = 'WebPullBookCache';
const DB_VERSION = 1;
const STORE_CHAPTERS = 'chapters';
const STORE_SESSIONS = 'sessions';

export const DEFAULT_CACHE_TTL_DAYS = 7;
export const MAX_CACHE_BYTES = 64 * 1024 * 1024; // 64 MB safety cap
export const MIN_ILLUSTRATION_PX = 80;
const MAX_CHAPTER_ILLUSTRATIONS = 120;
const SAFE_RASTER_DATA_URI_RX = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[a-z0-9+/=\s]+$/i;

/**
 * Validates an illustration URL, permitting only HTTP(S) URLs and safe base64 raster data URIs.
 * Explicitly rejects `data:image/svg+xml`, `javascript:`, and other active/unsafe schemes.
 */
export function sanitizeIllustrationUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  if (SAFE_RASTER_DATA_URI_RX.test(value)) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // Reject invalid/relative URLs
  }
  return '';
}

function parseNonNegativeInt(val) {
  const n = Number.parseInt(String(val ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function collectImgElementsFromNodes(nodes) {
  const imgs = [];
  if (!Array.isArray(nodes)) return imgs;
  for (const node of nodes) {
    if (!node || node.nodeType !== 1) continue;
    const tag = String(node.localName || node.tagName || '').toLowerCase();
    if (tag === 'img') {
      imgs.push(node);
    }
    const nsImgs = typeof node.getElementsByTagNameNS === 'function'
      ? Array.from(node.getElementsByTagNameNS(XHTML_NS, 'img'))
      : [];
    const found = nsImgs.length > 0
      ? nsImgs
      : typeof node.getElementsByTagName === 'function'
        ? Array.from(node.getElementsByTagName('img'))
        : [];
    for (const el of found) imgs.push(el);
  }
  return imgs;
}

/**
 * Extracts filtered, deduplicated chapter illustration metadata from sanitized chapter DOM nodes.
 * Output items match `{ src, chapterIndex, chapterTitle, chapterUrl, width, height }`.
 */
export function extractChapterIllustrations(
  nodes,
  {
    images = null,
    chapterIndex = 0,
    chapterTitle = '',
    chapterUrl = '',
    minDimensionPx = MIN_ILLUSTRATION_PX,
    maxItems = MAX_CHAPTER_ILLUSTRATIONS
  } = {}
) {
  const minPx = Math.max(1, parseNonNegativeInt(minDimensionPx) || MIN_ILLUSTRATION_PX);
  const limit = Math.max(1, parseNonNegativeInt(maxItems) || MAX_CHAPTER_ILLUSTRATIONS);
  const safeIndex = parseNonNegativeInt(chapterIndex);
  const safeTitle = String(chapterTitle || '').trim();
  const safeChapterUrl = String(chapterUrl || '').trim();
  const seen = new Set();
  const results = [];

  const dimsBySrc = new Map();
  if (Array.isArray(images)) {
    for (const entry of images) {
      const safeSrc = sanitizeIllustrationUrl(entry?.originalUrl || entry?.element?.getAttribute?.('src') || '');
      if (!safeSrc || dimsBySrc.has(safeSrc)) continue;
      const w = parseNonNegativeInt(entry?.width ?? entry?.element?.getAttribute?.('width'));
      const h = parseNonNegativeInt(entry?.height ?? entry?.element?.getAttribute?.('height'));
      if (w > 0 || h > 0) dimsBySrc.set(safeSrc, { width: w, height: h });
    }
  }

  for (const img of collectImgElementsFromNodes(nodes)) {
    if (results.length >= limit) break;
    const rawSrc = (img.getAttribute?.('src') || img.getAttribute?.('data-src') || '').trim();
    const safeSrc = sanitizeIllustrationUrl(rawSrc);
    if (!safeSrc || seen.has(safeSrc)) continue;

    const alt = (img.getAttribute?.('alt') || '').trim();
    if (isDecorativeOrNoiseImageUrl(safeSrc, alt)) continue;

    const mappedDims = dimsBySrc.get(safeSrc);
    const width = parseNonNegativeInt(img.getAttribute?.('width')) || mappedDims?.width || 0;
    const height = parseNonNegativeInt(img.getAttribute?.('height')) || mappedDims?.height || 0;
    if ((width > 0 && width < minPx) || (height > 0 && height < minPx)) continue;

    seen.add(safeSrc);
    results.push({
      src: safeSrc,
      chapterIndex: safeIndex,
      chapterTitle: safeTitle,
      chapterUrl: safeChapterUrl,
      width,
      height
    });
  }

  return results;
}

function normalizeStoredIllustrations(
  rawList,
  {
    chapterIndex = 0,
    chapterTitle = '',
    chapterUrl = '',
    minDimensionPx = MIN_ILLUSTRATION_PX,
    maxItems = MAX_CHAPTER_ILLUSTRATIONS
  } = {}
) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const minPx = Math.max(1, parseNonNegativeInt(minDimensionPx) || MIN_ILLUSTRATION_PX);
  const limit = Math.max(1, parseNonNegativeInt(maxItems) || MAX_CHAPTER_ILLUSTRATIONS);
  const fallbackIndex = parseNonNegativeInt(chapterIndex);
  const fallbackTitle = String(chapterTitle || '').trim();
  const fallbackUrl = String(chapterUrl || '').trim();
  const seen = new Set();
  const normalized = [];

  for (const item of rawList) {
    if (normalized.length >= limit) break;
    if (!item || typeof item !== 'object') continue;
    const safeSrc = sanitizeIllustrationUrl(item.src);
    if (!safeSrc || seen.has(safeSrc)) continue;
    if (isDecorativeOrNoiseImageUrl(safeSrc, '')) continue;

    const width = parseNonNegativeInt(item.width);
    const height = parseNonNegativeInt(item.height);
    if ((width > 0 && width < minPx) || (height > 0 && height < minPx)) continue;

    seen.add(safeSrc);
    normalized.push({
      src: safeSrc,
      chapterIndex: fallbackIndex || parseNonNegativeInt(item.chapterIndex),
      chapterTitle: fallbackTitle || String(item.chapterTitle || '').trim(),
      chapterUrl: fallbackUrl || String(item.chapterUrl || '').trim(),
      width,
      height
    });
  }

  return normalized;
}

function ttlMsFromDays(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 24 * 60 * 60 * 1000);
}

function estimateBytes(str) {
  return new Blob([String(str || '')]).size;
}

export function serializeNodesForCache(nodes) {
  const serializer = new XMLSerializer();
  return nodes.map((n) => serializer.serializeToString(n)).join('\n');
}

export function hydrateCachedChapter(chapter, record) {
  if (!record) return null;
  const parser = new DOMParser();
  const wrapped = `<?xml version="1.0" encoding="utf-8"?><html xmlns="${XHTML_NS}"><body>${record.contentXml || ''}</body></html>`;
  const xmlDoc = parser.parseFromString(wrapped, 'application/xhtml+xml');
  const parserErr =
    xmlDoc.getElementsByTagName?.('parsererror')?.length > 0 ||
    Boolean(xmlDoc.querySelector?.('parsererror'));
  if (parserErr) {
    return null;
  }
  const bodyEl =
    xmlDoc.getElementsByTagNameNS(XHTML_NS, 'body')[0] ||
    xmlDoc.documentElement?.lastElementChild ||
    xmlDoc.documentElement;

  const nodes = bodyEl ? Array.from(bodyEl.childNodes) : [];
  const rawImgEls = bodyEl ? Array.from(bodyEl.getElementsByTagNameNS(XHTML_NS, 'img')) : [];
  const imgEls =
    rawImgEls.length > 0 ? rawImgEls : bodyEl ? Array.from(bodyEl.getElementsByTagName('img')) : [];
  const fallbacks = record.imageFallbacks && typeof record.imageFallbacks === 'object' ? record.imageFallbacks : {};
  const images = imgEls
    .map((el) => {
      const originalUrl = (el.getAttribute('src') || '').trim();
      const fallbackUrl = originalUrl && typeof fallbacks[originalUrl] === 'string' ? fallbacks[originalUrl] : null;
      return {
        originalUrl,
        ...(fallbackUrl ? { fallbackUrl } : {}),
        element: el
      };
    })
    .filter((entry) => Boolean(entry.originalUrl));

  const resolvedTitle = record.chapterTitle || chapter.displayTitle || chapter.url;
  const resolvedChapterUrl = chapter.url || record.chapterUrl || '';
  const resolvedChapterIndex = parseNonNegativeInt(chapter.index) || parseNonNegativeInt(record.chapterIndex);
  const illustrations = Array.isArray(record.illustrations)
    ? normalizeStoredIllustrations(record.illustrations, {
        chapterIndex: resolvedChapterIndex,
        chapterTitle: resolvedTitle,
        chapterUrl: resolvedChapterUrl
      })
    : extractChapterIllustrations(nodes, {
        chapterIndex: resolvedChapterIndex,
        chapterTitle: resolvedTitle,
        chapterUrl: resolvedChapterUrl
      });

  return {
    chapter,
    chapterTitle: resolvedTitle,
    subtitle: record.subtitle || '',
    xmlDoc,
    nodes,
    images,
    illustrations,
    serialize(stylesheetHref, epub3, { popupFootnotes = false } = {}) {
      return serializeChapterXhtml({
        title: resolvedTitle,
        subtitle: record.subtitle || '',
        xmlDoc,
        nodes,
        stylesheetHref,
        epub3,
        popupFootnotes
      });
    }
  };
}

class CacheStore {
  constructor() {
    this._dbPromise = null;
    this._capPromise = null;
    this._sessionsStatsCache = null;
    this._lastPrunedAt = 0;
    this._approxBytes = null;
  }

  _invalidateStatsCache() {
    this._sessionsStatsCache = null;
  }

  isSupported() {
    return typeof indexedDB !== 'undefined';
  }

  open() {
    if (!this.isSupported()) return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
            const chStore = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
            chStore.createIndex('seriesKey', 'seriesKey', { unique: false });
            chStore.createIndex('savedAt', 'savedAt', { unique: false });
            chStore.createIndex('expiresAt', 'expiresAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
            const sessStore = db.createObjectStore(STORE_SESSIONS, { keyPath: 'seriesKey' });
            sessStore.createIndex('expiresAt', 'expiresAt', { unique: false });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            this._dbPromise = null;
          };
          db.onclose = () => {
            this._dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this._dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          this._dbPromise = null;
          resolve(null);
        };
      } catch {
        this._dbPromise = null;
        resolve(null);
      }
    });

    return this._dbPromise;
  }

  async _tx(storeNames, mode, fn) {
    const db = await this.open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeNames, mode);
        const result = fn(tx);
        tx.oncomplete = () => resolve(result?._value ?? result ?? true);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async getChapter(key) {
    const db = await this.open();
    if (!db || !key) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CHAPTERS, 'readonly');
        const req = tx.objectStore(STORE_CHAPTERS).get(key);
        req.onsuccess = () => {
          const rec = req.result;
          if (!rec) return resolve(null);
          if (rec.expiresAt && rec.expiresAt <= Date.now()) {
            this.deleteChapter(key).catch(() => {});
            return resolve(null);
          }
          resolve(rec);
        };
        req.onerror = () => resolve(null);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async hasChapters(keys) {
    const map = new Map();
    const db = await this.open();
    if (!db || !keys.length) return map;
    const now = Date.now();
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CHAPTERS, 'readonly');
        const store = tx.objectStore(STORE_CHAPTERS);
        for (const key of keys) {
          const req = store.get(key);
          req.onsuccess = () => {
            const rec = req.result;
            if (rec && (!rec.expiresAt || rec.expiresAt > now)) {
              map.set(key, rec);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    return map;
  }

  async hasChapterKeys(keys) {
    const found = new Set();
    if (!Array.isArray(keys) || keys.length === 0) return found;
    if (Date.now() - this._lastPrunedAt > 10 * 60 * 1000) {
      await this.pruneExpired();
    }
    const db = await this.open();
    if (!db) return found;
    const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
    if (uniqueKeys.length === 0) return found;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CHAPTERS, 'readonly');
        const store = tx.objectStore(STORE_CHAPTERS);
        for (const key of uniqueKeys) {
          const req = store.getKey(key);
          req.onsuccess = () => {
            if (req.result !== undefined) {
              found.add(req.result);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    return found;
  }

  async listIllustrationsForKeys(keys, chapterMetaByKey = null) {
    if (!Array.isArray(keys) || keys.length === 0) return [];
    const db = await this.open();
    if (!db) return [];

    const orderedKeys = [];
    const seenKeys = new Set();
    for (const key of keys) {
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      orderedKeys.push(key);
    }
    if (orderedKeys.length === 0) return [];

    const now = Date.now();
    const recordsByKey = new Map();
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CHAPTERS, 'readonly');
        const store = tx.objectStore(STORE_CHAPTERS);
        for (const key of orderedKeys) {
          const req = store.get(key);
          req.onsuccess = () => {
            const rec = req.result;
            if (rec && (!rec.expiresAt || rec.expiresAt > now)) {
              recordsByKey.set(key, rec);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });

    const seenSrc = new Set();
    const illustrations = [];
    const getMeta = (key) => {
      if (!chapterMetaByKey) return null;
      if (chapterMetaByKey instanceof Map) return chapterMetaByKey.get(key) || null;
      return typeof chapterMetaByKey === 'object' ? chapterMetaByKey[key] || null : null;
    };

    for (const key of orderedKeys) {
      const rec = recordsByKey.get(key);
      if (!rec) continue;
      const meta = getMeta(key) || {};
      const chapterIndex = parseNonNegativeInt(meta.index ?? meta.chapterIndex ?? rec.chapterIndex);
      const chapterTitle = String(meta.displayTitle || meta.chapterTitle || rec.chapterTitle || '').trim();
      const chapterUrl = String(meta.url || meta.chapterUrl || rec.chapterUrl || '').trim();

      let chapterItems = [];
      if (Array.isArray(rec.illustrations)) {
        chapterItems = normalizeStoredIllustrations(rec.illustrations, {
          chapterIndex,
          chapterTitle,
          chapterUrl
        });
      } else if (typeof DOMParser !== 'undefined' && typeof rec.contentXml === 'string' && /<img\b/i.test(rec.contentXml)) {
        const hydrated = hydrateCachedChapter(
          { index: chapterIndex, displayTitle: chapterTitle, url: chapterUrl },
          { ...rec, chapterTitle: chapterTitle || rec.chapterTitle }
        );
        chapterItems = hydrated?.illustrations || [];
      }

      for (const item of chapterItems) {
        if (seenSrc.has(item.src)) continue;
        seenSrc.add(item.src);
        illustrations.push(item);
      }
    }

    return illustrations;
  }

  async putChapter({
    key,
    seriesKey,
    chapterUrl,
    chapterTitle,
    chapterIndex = 0,
    subtitle,
    nodes,
    imageFallbacks = null,
    illustrations = null,
    ttlDays = DEFAULT_CACHE_TTL_DAYS
  }) {
    const ttlMs = ttlMsFromDays(ttlDays);
    if (ttlMs <= 0) return false;
    const contentXml = serializeNodesForCache(nodes);
    const filteredIllustrations = Array.isArray(illustrations)
      ? normalizeStoredIllustrations(illustrations, { chapterIndex, chapterTitle, chapterUrl })
      : extractChapterIllustrations(nodes, { chapterIndex, chapterTitle, chapterUrl });
    const now = Date.now();
    const record = {
      key,
      seriesKey: seriesKey || '',
      chapterUrl,
      chapterTitle,
      ...(parseNonNegativeInt(chapterIndex) > 0 ? { chapterIndex: parseNonNegativeInt(chapterIndex) } : {}),
      subtitle: subtitle || '',
      contentXml,
      ...(imageFallbacks && Object.keys(imageFallbacks).length > 0 ? { imageFallbacks } : {}),
      ...(filteredIllustrations.length > 0 ? { illustrations: filteredIllustrations } : {}),
      byteSize:
        estimateBytes(contentXml) +
        (filteredIllustrations.length > 0 ? estimateBytes(JSON.stringify(filteredIllustrations)) : 0) +
        200,
      savedAt: now,
      expiresAt: now + ttlMs
    };
    const ok = await this._tx([STORE_CHAPTERS], 'readwrite', (tx) => {
      tx.objectStore(STORE_CHAPTERS).put(record);
    });
    if (!ok) return false;
    this._invalidateStatsCache();
    if (this._approxBytes !== null) {
      this._approxBytes += record.byteSize;
    }
    if (this._approxBytes === null || this._approxBytes > MAX_CACHE_BYTES) {
      await this.enforceStorageCap();
    }
    return true;
  }

  async deleteChapter(key) {
    const res = await this._tx([STORE_CHAPTERS], 'readwrite', (tx) => {
      tx.objectStore(STORE_CHAPTERS).delete(key);
    });
    if (res) {
      this._invalidateStatsCache();
      this._approxBytes = null;
    }
    return res;
  }

  async putSession({ seriesKey, metadata, parserId, chapters, packMode = '', ttlDays = DEFAULT_CACHE_TTL_DAYS }) {
    const ttlMs = ttlMsFromDays(ttlDays);
    if (!seriesKey || ttlMs <= 0) return false;
    const now = Date.now();
    const compactChapters = chapters.map((ch) => ({
      id: ch.id,
      index: ch.index,
      url: ch.url,
      numText: ch.numText || '',
      titleText: ch.titleText || '',
      dateText: ch.dateText || '',
      displayTitle: ch.displayTitle,
      volume: ch.volume || 'Volume 01',
      included: ch.included !== false,
      status: ch.status === 'downloading' ? 'pending' : (ch.status || 'pending'),
      errorMsg: ch.errorMsg || '',
      ...(ch.pinnedCacheKey ? { pinnedCacheKey: ch.pinnedCacheKey } : {}),
      ...(ch.edited ? { edited: true } : {}),
      ...(ch.readOnlyPreview ? { readOnlyPreview: true } : {})
    }));

    const session = {
      seriesKey,
      metadata: {
        startingUrl: metadata.startingUrl || seriesKey,
        title: metadata.title || 'WebPullBook',
        author: metadata.author || '<unknown>',
        language: metadata.language || 'pt',
        filename: metadata.filename || '',
        coverUrl: metadata.coverUrl || '',
        coverThumbUrl: metadata.coverThumbUrl || '',
        genres: Array.isArray(metadata.genres) ? metadata.genres : [],
        synopsis: metadata.synopsis || '',
        status: metadata.status || '',
        requiresTabRender: Boolean(metadata.requiresTabRender),
        separateBooksMode: Boolean(metadata.separateBooksMode)
      },
      parserId: parserId || 'auto',
      ...(packMode === 'by-volume' || packMode === 'single' ? { packMode } : {}),
      chapters: compactChapters,
      updatedAt: now,
      expiresAt: now + ttlMs
    };

    const res = await this._tx([STORE_SESSIONS], 'readwrite', (tx) => {
      tx.objectStore(STORE_SESSIONS).put(session);
    });
    if (res) this._invalidateStatsCache();
    return res;
  }

  async listSessionsWithStats() {
    if (this._sessionsStatsCache && Date.now() - this._sessionsStatsCache.ts < 60000) {
      return {
        ...this._sessionsStatsCache.data,
        sessions: this._sessionsStatsCache.data.sessions.slice()
      };
    }
    const db = await this.open();
    if (!db) return { sessions: [], totalChapters: 0, totalBytes: 0 };

    const now = Date.now();
    const sessions = [];
    const perSeriesStats = new Map();
    let totalChapters = 0;
    let totalBytes = 0;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_SESSIONS, STORE_CHAPTERS], 'readonly');

        tx.objectStore(STORE_CHAPTERS).openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          const rec = cursor.value;
          if (!rec.expiresAt || rec.expiresAt > now) {
            totalChapters++;
            const sz = rec.byteSize || 0;
            totalBytes += sz;
            const cur = perSeriesStats.get(rec.seriesKey) || { cachedCount: 0, bytes: 0 };
            cur.cachedCount++;
            cur.bytes += sz;
            perSeriesStats.set(rec.seriesKey, cur);
          }
          cursor.continue();
        };

        tx.objectStore(STORE_SESSIONS).openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          const sess = cursor.value;
          if (!sess.expiresAt || sess.expiresAt > now) {
            sessions.push(sess);
          }
          cursor.continue();
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });

    const enriched = sessions
      .map((s) => {
        const st = perSeriesStats.get(s.seriesKey) || { cachedCount: 0, bytes: 0 };
        return {
          ...s,
          cachedCount: st.cachedCount,
          bytes: st.bytes
        };
      })
      .filter((s) => s.cachedCount > 0 || s.chapters?.some((c) => c.status === 'error'))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const result = { sessions: enriched, totalChapters, totalBytes };
    this._approxBytes = totalBytes;
    this._sessionsStatsCache = { ts: Date.now(), data: result };
    return {
      ...result,
      sessions: result.sessions.slice()
    };
  }

  async deleteSeriesCache(seriesKey) {
    const db = await this.open();
    if (!db || !seriesKey) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_CHAPTERS, STORE_SESSIONS], 'readwrite');
        tx.objectStore(STORE_SESSIONS).delete(seriesKey);
        const idx = tx.objectStore(STORE_CHAPTERS).index('seriesKey');
        idx.openCursor(IDBKeyRange.only(seriesKey)).onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    this._invalidateStatsCache();
    this._approxBytes = null;
  }

  async pruneExpired() {
    const db = await this.open();
    if (!db) return 0;
    const now = Date.now();
    let removed = 0;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_CHAPTERS, STORE_SESSIONS], 'readwrite');
        const chRange = IDBKeyRange.upperBound(now);
        tx.objectStore(STORE_CHAPTERS).index('expiresAt').openCursor(chRange).onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          cursor.delete();
          removed++;
          cursor.continue();
        };
        tx.objectStore(STORE_SESSIONS).index('expiresAt').openCursor(chRange).onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });

    this._lastPrunedAt = Date.now();
    if (removed > 0) {
      this._invalidateStatsCache();
      this._approxBytes = null;
    }
    return removed;
  }

  async enforceStorageCap(maxBytes = MAX_CACHE_BYTES) {
    if (this._capPromise) return this._capPromise;
    this._capPromise = (async () => {
      const db = await this.open();
      if (!db) return;

      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_CHAPTERS, 'readwrite');
          const store = tx.objectStore(STORE_CHAPTERS);
          const entries = [];
          let totalBytes = 0;
          store.index('savedAt').openCursor().onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              const sz = cursor.value.byteSize || 0;
              totalBytes += sz;
              entries.push({ key: cursor.value.key, byteSize: sz });
              cursor.continue();
              return;
            }
            if (totalBytes <= maxBytes) return;
            for (const item of entries) {
              if (totalBytes <= maxBytes * 0.85) break;
              store.delete(item.key);
              totalBytes -= item.byteSize;
            }
          };
          tx.oncomplete = () => {
            if (maxBytes === MAX_CACHE_BYTES) this._approxBytes = totalBytes;
            resolve();
          };
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    })();
    try {
      await this._capPromise;
      this._invalidateStatsCache();
    } finally {
      this._capPromise = null;
    }
  }

  async clearAll() {
    const res = await this._tx([STORE_CHAPTERS, STORE_SESSIONS], 'readwrite', (tx) => {
      tx.objectStore(STORE_CHAPTERS).clear();
      tx.objectStore(STORE_SESSIONS).clear();
    });
    this._invalidateStatsCache();
    this._approxBytes = 0;
    return res;
  }
}

export const cacheStore = new CacheStore();
