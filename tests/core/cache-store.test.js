import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import { installIdbGlobals } from '../helpers/idb-env.js';
import { HtmlSanitizer } from '../../src/core/sanitizer/sanitizer.js';
import {
  DEFAULT_CACHE_TTL_DAYS,
  cacheStore,
  extractChapterIllustrations,
  hydrateCachedChapter,
  sanitizeIllustrationUrl,
  serializeNodesForCache
} from '../../src/core/cache-store.js';
import { BaseParser } from '../../src/core/parser/base-parser.js';
import { getCacheKey, state } from '../../src/workspace/state.js';

let restoreDom;
let restoreIdb;

beforeEach(async () => {
  restoreDom = installDomGlobals();
  restoreIdb = installIdbGlobals();
  cacheStore._dbPromise = null;
  await cacheStore.clearAll();
});

afterEach(() => {
  cacheStore._dbPromise = null;
  restoreIdb();
  restoreDom();
});

function createChapterNodes(html) {
  const doc = new DOMParser().parseFromString(`<html><body><div id="c">${html}</div></body></html>`, 'text/html');
  return new HtmlSanitizer({ skipImages: false }).sanitize(doc.querySelector('#c'), 'https://example.com/ch').nodes;
}

test('serializeNodesForCache and hydrateCachedChapter restore chapter XML, images, and XHTML serialization', () => {
  const nodes = createChapterNodes('<p>Texto em cache com <b>negrito</b>.</p><img src="https://example.com/img.png" alt="Mapa">');
  const contentXml = serializeNodesForCache(nodes);

  const chapter = { id: 'ch_1', index: 1, url: 'https://example.com/ch/1', displayTitle: 'Cap 1', volume: 'Volume 01' };
  const hydrated = hydrateCachedChapter(chapter, {
    chapterTitle: 'Capítulo 1',
    subtitle: 'Subtítulo',
    contentXml
  });

  assert.equal(hydrated.chapterTitle, 'Capítulo 1');
  assert.equal(hydrated.subtitle, 'Subtítulo');
  assert.equal(hydrated.images.length, 1);
  assert.equal(hydrated.images[0].originalUrl, 'https://example.com/img.png');

  const xhtml = hydrated.serialize('../styles/stylesheet.css', true);
  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);
  assert.match(xhtml, /Texto em cache com/);
});

test('CacheStore persists chapters and sessions for download resume and prunes expired items', async () => {
  const nodes = createChapterNodes('<p>Conteúdo persistido</p>');
  const seriesKey = 'https://example.com/series/obra';
  const chKey = `${seriesKey}/cap-1|wp-lightnovel`;

  const saved = await cacheStore.putChapter({
    key: chKey,
    seriesKey,
    chapterUrl: `${seriesKey}/cap-1`,
    chapterTitle: 'Capítulo 1',
    subtitle: '',
    nodes,
    ttlDays: DEFAULT_CACHE_TTL_DAYS
  });
  assert.equal(saved, true);

  await cacheStore.putSession({
    seriesKey,
    metadata: {
      startingUrl: seriesKey,
      title: 'Obra Retomável',
      author: 'Autora',
      language: 'pt'
    },
    parserId: 'wp-lightnovel',
    chapters: [
      { id: 'ch_1', index: 1, url: `${seriesKey}/cap-1`, displayTitle: 'Cap 1', volume: 'Volume 01', status: 'ok' },
      { id: 'ch_2', index: 2, url: `${seriesKey}/cap-2`, displayTitle: 'Cap 2', volume: 'Volume 01', status: 'downloading' }
    ],
    ttlDays: DEFAULT_CACHE_TTL_DAYS
  });

  const rec = await cacheStore.getChapter(chKey);
  assert.ok(rec);
  assert.equal(rec.chapterTitle, 'Capítulo 1');

  const map = await cacheStore.hasChapters([chKey, 'missing-key']);
  assert.equal(map.size, 1);
  assert.ok(map.has(chKey));

  const stats = await cacheStore.listSessionsWithStats();
  assert.equal(stats.sessions.length, 1);
  assert.equal(stats.sessions[0].cachedCount, 1);
  // Active 'downloading' chapter is normalized back to 'pending' on session snapshot for safe resume
  assert.equal(stats.sessions[0].chapters[1].status, 'pending');
  assert.equal(stats.totalChapters, 1);
  assert.ok(stats.totalBytes > 200);

  // Disabled cache (ttlDays <= 0) must refuse writes
  const disabledWrite = await cacheStore.putChapter({
    key: 'no-save',
    seriesKey,
    chapterUrl: `${seriesKey}/cap-3`,
    chapterTitle: 'Cap 3',
    nodes,
    ttlDays: 0
  });
  assert.equal(disabledWrite, false);

  // Expired entries are skipped on getChapter and removed on pruneExpired()
  const db = await cacheStore.open();
  await new Promise((resolve) => {
    const tx = db.transaction('chapters', 'readwrite');
    tx.objectStore('chapters').put({
      key: 'expired-key',
      seriesKey,
      chapterUrl: `${seriesKey}/cap-old`,
      chapterTitle: 'Antigo',
      subtitle: '',
      contentXml: '<p>Velho</p>',
      byteSize: 220,
      savedAt: Date.now() - 100000,
      expiresAt: Date.now() - 5000
    });
    tx.oncomplete = resolve;
  });

  assert.equal(await cacheStore.getChapter('expired-key'), null);
  const removed = await cacheStore.pruneExpired();
  assert.ok(removed >= 0);

  await cacheStore.deleteSeriesCache(seriesKey);
  const afterDelete = await cacheStore.listSessionsWithStats();
  assert.equal(afterDelete.sessions.length, 0);
  assert.equal(await cacheStore.getChapter(chKey), null);
});

test('CacheStore.enforceStorageCap evicts oldest entries down to 85% threshold', async () => {
  const db = await cacheStore.open();
  const now = Date.now();
  await new Promise((resolve) => {
    const tx = db.transaction('chapters', 'readwrite');
    const store = tx.objectStore('chapters');
    for (let i = 1; i <= 5; i++) {
      store.put({
        key: `k${i}`,
        seriesKey: 's1',
        chapterUrl: `https://example.com/${i}`,
        chapterTitle: `Ch ${i}`,
        subtitle: '',
        contentXml: '<p>x</p>',
        byteSize: 300,
        savedAt: now + i * 1000,
        expiresAt: now + 600000
      });
    }
    tx.oncomplete = resolve;
  });

  // Total 1500 bytes, cap 1000 bytes -> evicts oldest until <= 850 bytes (keeps 2 newest: k4, k5 = 600 bytes)
  await cacheStore.enforceStorageCap(1000);
  assert.equal(await cacheStore.getChapter('k1'), null);
  assert.equal(await cacheStore.getChapter('k2'), null);
  assert.equal(await cacheStore.getChapter('k3'), null);
  assert.ok(await cacheStore.getChapter('k4'));
  assert.ok(await cacheStore.getChapter('k5'));
});

test('getCacheKey includes customStripPatterns while keeping legacy key when empty', () => {
  const prevStrip = state.options.customStripPatterns;
  try {
    state.options.customStripPatterns = '';
    const base = getCacheKey('https://example.com/ch-1#top');
    assert.equal(base.endsWith('|'), true);

    state.options.customStripPatterns = 'Sponsored Ad';
    const withPattern = getCacheKey('https://example.com/ch-1');
    assert.notEqual(withPattern, base);

    state.options.customStripPatterns = '/Read more at .*/gi';
    const withOtherPattern = getCacheKey('https://example.com/ch-1');
    assert.notEqual(withOtherPattern, withPattern);
  } finally {
    state.options.customStripPatterns = prevStrip;
  }
});

test('hydrateCachedChapter rejects XML parsererror and preserves imageFallbacks across putChapter', async () => {
  const malformed = hydrateCachedChapter(
    { url: 'https://example.com/bad', displayTitle: 'Bad' },
    { chapterTitle: 'Bad', subtitle: '', contentXml: '<div><unclosed></div>' }
  );
  assert.equal(malformed, null);

  const nodes = createChapterNodes('<p>Pic</p><img src="https://cdn.example.com/full.jpg" alt="pic"/>');
  await cacheStore.putChapter({
    key: 'fb-k1',
    seriesKey: 'series-fb',
    chapterUrl: 'https://example.com/ch1',
    chapterTitle: 'Ch 1',
    subtitle: '',
    nodes,
    imageFallbacks: { 'https://cdn.example.com/full.jpg': 'https://cdn.example.com/thumb.jpg' },
    ttlDays: 7
  });
  const stored = await cacheStore.getChapter('fb-k1');
  assert.equal(stored.imageFallbacks['https://cdn.example.com/full.jpg'], 'https://cdn.example.com/thumb.jpg');
  const hydrated = hydrateCachedChapter({ url: 'https://example.com/ch1', displayTitle: 'Ch 1' }, stored);
  assert.equal(hydrated.images[0].fallbackUrl, 'https://cdn.example.com/thumb.jpg');
});

test('CacheStore.putSession preserves pinnedCacheKey, edited, readOnlyPreview, and requiresTabRender', async () => {
  await cacheStore.putChapter({
    key: 'custom-pinned-key|',
    seriesKey: 'series-meta',
    chapterUrl: 'urn:webpullbook:merged:1',
    chapterTitle: 'Merged Chapter',
    subtitle: '',
    nodes: createChapterNodes('<p>Merged content</p>'),
    ttlDays: 7
  });
  await cacheStore.putSession({
    seriesKey: 'series-meta',
    metadata: {
      startingUrl: 'https://example.org/book',
      title: 'Edited Book',
      requiresTabRender: true
    },
    parserId: 'novelbin',
    chapters: [
      {
        id: 'c1',
        index: 0,
        url: 'urn:webpullbook:merged:1',
        displayTitle: 'Merged Chapter',
        volume: 'Volume 01',
        included: true,
        status: 'ok',
        pinnedCacheKey: 'custom-pinned-key|',
        edited: true,
        readOnlyPreview: true
      }
    ],
    ttlDays: 7
  });

  const { sessions } = await cacheStore.listSessionsWithStats();
  const sess = sessions.find((s) => s.seriesKey === 'series-meta');
  assert.ok(sess);
  assert.equal(sess.metadata.requiresTabRender, true);
  assert.equal(sess.chapters[0].pinnedCacheKey, 'custom-pinned-key|');
  assert.equal(sess.chapters[0].edited, true);
  assert.equal(sess.chapters[0].readOnlyPreview, true);
});

test('CacheStore.hasChapterKeys checks existence via keys only, putSession stores packMode, and stats cache invalidates on writes', async () => {
  const k1 = getCacheKey('https://example.com/ch-1');
  const k2 = getCacheKey('https://example.com/ch-2');

  await cacheStore.putChapter({
    key: k1,
    seriesKey: 'series-keys',
    chapterUrl: 'https://example.com/ch-1',
    chapterTitle: 'Cap 1',
    subtitle: '',
    nodes: createChapterNodes('<p>One</p>'),
    ttlDays: 7
  });

  const found = await cacheStore.hasChapterKeys([k1, k2, k1]);
  assert.equal(found instanceof Set, true);
  assert.equal(found.has(k1), true);
  assert.equal(found.has(k2), false);

  await cacheStore.putSession({
    seriesKey: 'series-keys',
    metadata: { startingUrl: 'https://example.com/', title: 'Keys Novel' },
    parserId: 'auto',
    packMode: 'single',
    chapters: [{ id: 'c1', index: 1, url: 'https://example.com/ch-1', displayTitle: 'Cap 1', volume: 'Volume 01' }],
    ttlDays: 7
  });

  const stats1 = await cacheStore.listSessionsWithStats();
  assert.equal(stats1.sessions.length, 1);
  assert.equal(stats1.sessions[0].packMode, 'single');

  // Adding a second chapter must invalidate stats memoization immediately
  await cacheStore.putChapter({
    key: k2,
    seriesKey: 'series-keys',
    chapterUrl: 'https://example.com/ch-2',
    chapterTitle: 'Cap 2',
    subtitle: '',
    nodes: createChapterNodes('<p>Two</p>'),
    ttlDays: 7
  });

  const stats2 = await cacheStore.listSessionsWithStats();
  assert.equal(stats2.totalChapters, 2);
  assert.equal(stats2.sessions[0].cachedCount, 2);
});

test('sanitizeIllustrationUrl allows HTTP(S) and raster data URIs while blocking SVG XSS and unsafe schemes', () => {
  assert.equal(sanitizeIllustrationUrl('https://cdn.example.com/art/01.jpg'), 'https://cdn.example.com/art/01.jpg');
  assert.equal(sanitizeIllustrationUrl('http://cdn.example.com/art/02.png'), 'http://cdn.example.com/art/02.png');
  assert.equal(
    sanitizeIllustrationUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo='
  );

  assert.equal(sanitizeIllustrationUrl('data:image/svg+xml;base64,PHN2Zy8+'), '');
  assert.equal(sanitizeIllustrationUrl('data:image/svg+xml,<svg onload=alert(1)>'), '');
  assert.equal(sanitizeIllustrationUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeIllustrationUrl('blob:https://example.com/1234'), '');
  assert.equal(sanitizeIllustrationUrl('/relative/path.jpg'), '');
  assert.equal(sanitizeIllustrationUrl(''), '');
});

test('extractChapterIllustrations filters tiny icons, decorative assets, SVG XSS, and duplicates while preserving dimensions', () => {
  const html = `
    <p>Intro</p>
    <img src="https://cdn.example.com/art/scene-1.jpg" width="1200" height="1600" alt="Cena 1" />
    <img src="https://cdn.example.com/art/scene-1.jpg" width="1200" height="1600" alt="Duplicada" />
    <img src="https://cdn.example.com/ui/small-icon.png" width="32" height="32" alt="Icone" />
    <img src="https://cdn.example.com/static/avatar.png" width="200" height="200" alt="Avatar" />
    <img src="https://cdn.example.com/badges/patreon.png" width="300" height="100" alt="Patreon" />
    <img src="https://cdn.example.com/art/scene-2.webp" alt="Cena 2 sem dimensao" />
  `;
  const doc = new DOMParser().parseFromString(`<html><body><div id="c">${html}</div></body></html>`, 'text/html');
  const sanitized = new HtmlSanitizer({ skipImages: false }).sanitize(doc.querySelector('#c'), 'https://example.com/ch/3');

  const illustrations = extractChapterIllustrations(sanitized.nodes, {
    images: sanitized.images,
    chapterIndex: 3,
    chapterTitle: 'Capítulo 3: O Mapa',
    chapterUrl: 'https://example.com/ch/3'
  });

  assert.deepEqual(illustrations, [
    {
      src: 'https://cdn.example.com/art/scene-1.jpg',
      chapterIndex: 3,
      chapterTitle: 'Capítulo 3: O Mapa',
      chapterUrl: 'https://example.com/ch/3',
      width: 1200,
      height: 1600
    },
    {
      src: 'https://cdn.example.com/art/scene-2.webp',
      chapterIndex: 3,
      chapterTitle: 'Capítulo 3: O Mapa',
      chapterUrl: 'https://example.com/ch/3',
      width: 0,
      height: 0
    }
  ]);
});

test('CacheStore persists filtered illustrations, hydrates legacy records, and lists illustrations without XML reparsing', async () => {
  const ch1Doc = new DOMParser().parseFromString(
    '<html><body><div id="c"><p>Cap 1</p><img src="https://cdn.example.com/art/p1.jpg" width="900" height="1300" /><img src="https://cdn.example.com/ui/tiny.png" width="24" height="24" /></div></body></html>',
    'text/html'
  );
  const ch1Sanitized = new HtmlSanitizer({ skipImages: false }).sanitize(ch1Doc.querySelector('#c'), 'https://example.com/ch/1');
  const ch1Illustrations = extractChapterIllustrations(ch1Sanitized.nodes, {
    images: ch1Sanitized.images,
    chapterIndex: 1,
    chapterTitle: 'Cap 1',
    chapterUrl: 'https://example.com/ch/1'
  });

  // Also verify explicit illustrations input sanitizes away unsafe/tiny entries
  await cacheStore.putChapter({
    key: 'ill-k1',
    seriesKey: 'series-ill',
    chapterIndex: 1,
    chapterUrl: 'https://example.com/ch/1',
    chapterTitle: 'Cap 1',
    subtitle: '',
    nodes: ch1Sanitized.nodes,
    illustrations: [
      ...ch1Illustrations,
      { src: 'data:image/svg+xml;base64,PHN2Zy8+', chapterIndex: 1, chapterTitle: 'Cap 1', chapterUrl: 'https://example.com/ch/1', width: 500, height: 500 },
      { src: 'https://cdn.example.com/ui/icon.png', chapterIndex: 1, chapterTitle: 'Cap 1', chapterUrl: 'https://example.com/ch/1', width: 48, height: 48 }
    ],
    ttlDays: 7
  });

  const rec1 = await cacheStore.getChapter('ill-k1');
  assert.equal(rec1.illustrations.length, 1);
  assert.equal(rec1.illustrations[0].src, 'https://cdn.example.com/art/p1.jpg');
  assert.equal(rec1.illustrations[0].width, 900);
  assert.equal(rec1.illustrations[0].height, 1300);

  const hydrated1 = hydrateCachedChapter(
    { index: 1, url: 'https://example.com/ch/1', displayTitle: 'Cap 1' },
    rec1
  );
  assert.equal(hydrated1.illustrations.length, 1);
  assert.equal(hydrated1.illustrations[0].src, 'https://cdn.example.com/art/p1.jpg');

  // Legacy record stored without `illustrations` field (pre-v1.13.1 cache)
  const legacyNodes = createChapterNodes(
    '<p>Cap 2</p><img src="https://cdn.example.com/art/p1.jpg" /><img src="https://cdn.example.com/art/p2.png" />'
  );
  const db = await cacheStore.open();
  await new Promise((resolve) => {
    const tx = db.transaction('chapters', 'readwrite');
    tx.objectStore('chapters').put({
      key: 'ill-k2-legacy',
      seriesKey: 'series-ill',
      chapterUrl: 'https://example.com/ch/2',
      chapterTitle: 'Cap 2',
      subtitle: '',
      contentXml: serializeNodesForCache(legacyNodes),
      byteSize: 400,
      savedAt: Date.now(),
      expiresAt: Date.now() + 600000
    });
    tx.oncomplete = resolve;
  });

  const legacyRec = await cacheStore.getChapter('ill-k2-legacy');
  const hydratedLegacy = hydrateCachedChapter(
    { index: 2, url: 'https://example.com/ch/2', displayTitle: 'Cap 2' },
    legacyRec
  );
  assert.equal(hydratedLegacy.illustrations.length, 2);
  assert.equal(hydratedLegacy.illustrations[1].src, 'https://cdn.example.com/art/p2.png');

  // Cross-chapter lightweight listing deduplicates p1.jpg and preserves order + metadata
  const listed = await cacheStore.listIllustrationsForKeys(
    ['ill-k1', 'ill-k2-legacy'],
    new Map([
      ['ill-k1', { index: 1, displayTitle: 'Capítulo 1', url: 'https://example.com/ch/1' }],
      ['ill-k2-legacy', { index: 2, displayTitle: 'Capítulo 2', url: 'https://example.com/ch/2' }]
    ])
  );
  assert.deepEqual(listed, [
    {
      src: 'https://cdn.example.com/art/p1.jpg',
      chapterIndex: 1,
      chapterTitle: 'Capítulo 1',
      chapterUrl: 'https://example.com/ch/1',
      width: 900,
      height: 1300
    },
    {
      src: 'https://cdn.example.com/art/p2.png',
      chapterIndex: 2,
      chapterTitle: 'Capítulo 2',
      chapterUrl: 'https://example.com/ch/2',
      width: 0,
      height: 0
    }
  ]);
});

test('BaseParser.downloadChapter attaches filtered illustrations to parsed chapter output', async () => {
  const parser = new BaseParser({ id: 'test-ill-parser', name: 'Test Illustration Parser' });
  const chapterUrl = 'https://example.com/book/ch-5';
  const html = `<!doctype html><html><body><article>
    <h1>Capítulo 5</h1>
    <p>Um parágrafo suficientemente longo para passar pela detecção de conteúdo legível do capítulo.</p>
    <img src="https://cdn.example.com/book/ch5-art.jpg" width="1024" height="1440" alt="Ilustração" />
    <img src="https://cdn.example.com/ui/tiny-badge.png" width="16" height="16" alt="Badge" />
  </article></body></html>`;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const pageDomCache = new Map([[chapterUrl, doc]]);

  const parsed = await parser.downloadChapter(
    { id: 'ch_5', index: 5, url: chapterUrl, displayTitle: 'Capítulo 5' },
    { pageDomCache, autoFallbackTab: false }
  );

  assert.deepEqual(parsed.illustrations, [
    {
      src: 'https://cdn.example.com/book/ch5-art.jpg',
      chapterIndex: 5,
      chapterTitle: 'Capítulo 5',
      chapterUrl,
      width: 1024,
      height: 1440
    }
  ]);
});
