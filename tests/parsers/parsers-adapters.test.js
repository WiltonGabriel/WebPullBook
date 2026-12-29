import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  SNAPSHOTS,
  assertParserSnapshot,
  mockFetchRoutes,
  readFixture
} from '../helpers/parser-snapshot.js';
import { isAntiBotChallengeDocument } from '../../src/core/parser-engine.js';
import {
  loadSeriesWithParser,
  parserRegistry,
  resolveParserForChapterUrl
} from '../../src/parsers/index.js';
import { wpLightNovelParser } from '../../src/parsers/wp-lightnovel.js';
import { madaraThemeParser } from '../../src/parsers/madara-theme.js';
import { royalRoadParser } from '../../src/parsers/royalroad.js';
import { novelManiaParser } from '../../src/parsers/novelmania.js';
import { scribbleHubParser } from '../../src/parsers/scribblehub.js';
import { novelBinParser } from '../../src/parsers/novelbin.js';
import { bookkorParser } from '../../src/parsers/bookkor.js';
import { genericHtmlParser } from '../../src/parsers/generic-html.js';

let restoreDom;
let origFetch;
let origChrome;

beforeEach(() => {
  restoreDom = installDomGlobals();
  origFetch = globalThis.fetch;
  origChrome = globalThis.chrome;
});

afterEach(() => {
  globalThis.fetch = origFetch;
  globalThis.chrome = origChrome;
  restoreDom();
});

test('Regression snapshot: wp-lightnovel index + chapter breadcrumb resolution + chapter extraction', async () => {
  const expected = SNAPSHOTS['wp-lightnovel'];
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('wp-lightnovel-index.html'),
    [expected.chapters[0].url]: readFixture('wp-lightnovel-chapter.html')
  });

  // Loading from a chapter URL resolves back to the series index via .ts-breadcrumb
  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });

  // Extract chapter 1 content, ensuring ad block & nav links are stripped and lazy image URL resolved
  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  assert.equal(parsedCh.chapterTitle, 'Capítulo 1 — O Primeiro Sinal');
  assert.equal(parsedCh.subtitle, 'O Primeiro Sinal');
  assert.equal(parsedCh.images.length, 1);
  assert.equal(parsedCh.images[0].originalUrl, 'https://novel.example.org/uploads/sigilo-01.png');
  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true);
  assert.doesNotMatch(chXhtml, /Publicidade removível/);
  assert.doesNotMatch(chXhtml, /Próximo Capítulo/);
  assert.match(chXhtml, /Arlan/);
});

test('WP novel chapter/index with noscript and rel=next loads statically with zero tab opens and no loops', async () => {
  const indexUrl = 'https://centralnovel.example.org/series/cr-teste/';
  const ch1Url = 'https://centralnovel.example.org/cr-teste-cap-1/';
  const ch2Url = 'https://centralnovel.example.org/cr-teste-cap-2/';

  const ch1Html = `<html><head>
    <link rel="next" href="${ch2Url}">
    <title>Cap 1</title>
  </head><body>
    <noscript>Ative o JavaScript para melhor experiência.</noscript>
    <div id="root"></div>
    <div class="ts-breadcrumb"><a href="https://centralnovel.example.org/">Home</a> &gt; <a href="${indexUrl}">Crônica Teste</a></div>
    <h1 class="entry-title">Capítulo 1</h1>
    <div class="epcontent"><p>Texto normal do primeiro capítulo em um site SSR WordPress.</p></div>
  </body></html>`;

  const indexHtml = `<html><head><title>Crônica Teste</title></head><body>
    <noscript>Enable JavaScript to view comments.</noscript>
    <h1 class="entry-title">Crônica Teste</h1>
    <div class="eplister"><ul>
      <li><a href="${ch2Url}"><div class="epl-num">Cap. 2</div><div class="epl-title">Dois</div></a></li>
      <li><a href="${ch1Url}"><div class="epl-num">Cap. 1</div><div class="epl-title">Um</div></a></li>
    </ul></div>
  </body></html>`;

  const calls = mockFetchRoutes({
    [ch1Url]: ch1Html,
    [indexUrl]: indexHtml
  });

  let createdTabs = 0;
  globalThis.chrome = {
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      query: async () => [],
      create: async ({ url }) => {
        createdTabs += 1;
        return { id: 10, status: 'complete', url };
      },
      get: async () => ({ id: 10, status: 'complete', url: ch1Url }),
      remove: async () => {}
    },
    scripting: { executeScript: async () => [{ result: '' }] }
  };

  const { parser, series, usedAutoSpa } = await loadSeriesWithParser(ch1Url, { renderWaitMs: 0 });
  assert.equal(parser.id, wpLightNovelParser.id);
  assert.equal(series.startingUrl, indexUrl);
  assert.equal(series.chapters.length, 2);
  assert.equal(series.requiresTabRender, false);
  assert.equal(usedAutoSpa, false);
  assert.equal(createdTabs, 0, 'Normal SSR WordPress site must never open background tabs');
  assert.ok(!calls.some((u) => u === ch2Url), 'Must not crawl chapter rel=next link during index loading');
});

test('Regression snapshot: madara-theme index + chapter breadcrumb resolution + chapter extraction', async () => {
  const expected = SNAPSHOTS['madara-theme'];
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('madara-index.html'),
    [expected.chapters[0].url]: readFixture('madara-chapter.html')
  });

  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });

  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true);
  assert.match(chXhtml, /Never follow the compass after midnight/);
});

test('MadaraThemeParser fetches POST /ajax/chapters/ when SSR listing wrapper is empty', async () => {
  let postedAjaxUrl = '';
  let postedMethod = '';
  globalThis.fetch = async (url, init = {}) => {
    postedAjaxUrl = String(url);
    postedMethod = String(init.method || 'GET').toUpperCase();
    return new Response(
      '<ul class="main version-chap"><li class="wp-manga-chapter"><a href="https://madara.example.org/novel/my-story/chapter-2/">Chapter 2</a></li><li class="wp-manga-chapter"><a href="https://madara.example.org/novel/my-story/chapter-1/">Chapter 1</a></li></ul>',
      { status: 200, headers: { 'content-type': 'text/html' } }
    );
  };
  const ssrDoc = new DOMParser().parseFromString(
    '<html><body><div class="post-title"><h1>My Madara Story</h1></div><div class="listing-chapters_wrap"></div></body></html>',
    'text/html'
  );
  const resolved = await madaraThemeParser.resolveIndexDocument(
    'https://madara.example.org/novel/my-story/',
    ssrDoc
  );
  assert.equal(postedMethod, 'POST');
  assert.equal(postedAjaxUrl, 'https://madara.example.org/novel/my-story/ajax/chapters/');
  const chapters = madaraThemeParser.collectChapterNodes(resolved.doc, resolved.targetUrl);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].titleText, 'Chapter 1');
  assert.equal(chapters[1].titleText, 'Chapter 2');
});

test('MadaraThemeParser treats internal AJAX AbortError timeout as non-fatal when caller signal is not aborted', async () => {
  const callerCtrl = new AbortController();
  globalThis.fetch = async () => {
    const abortErr = new Error('Timed out');
    abortErr.name = 'AbortError';
    throw abortErr;
  };
  const doc = new DOMParser().parseFromString(
    '<html><body><div class="post-title"><h1>Timed Story</h1></div><div class="listing-chapters_wrap"></div></body></html>',
    'text/html'
  );
  const ajaxOk = await madaraThemeParser._tryPopulateAjaxChapters(
    doc,
    'https://madara.example.org/novel/timed-story/',
    callerCtrl.signal
  );
  assert.equal(ajaxOk, false);

  callerCtrl.abort();
  await assert.rejects(
    () => madaraThemeParser._tryPopulateAjaxChapters(doc, 'https://madara.example.org/novel/timed-story/', callerCtrl.signal),
    { name: 'AbortError' }
  );
});

test('MadaraThemeParser beats generic-html on SSR AJAX Madara markup and extracts status', async () => {
  const ssrMadaraHtml = `<!DOCTYPE html>
  <html><head><title>Attributes — Wuxia</title></head>
  <body class="single single-wp-manga wp-theme-madara">
    <div id="nav-tabContent">
      <ul>
        <li><a href="https://madara.example.org/novel/other-book/chapter-1/">Other 1</a></li>
        <li><a href="https://madara.example.org/novel/other-book/chapter-2/">Other 2</a></li>
        <li><a href="https://madara.example.org/novel/other-book/chapter-3/">Other 3</a></li>
        <li><a href="https://madara.example.org/novel/other-book/chapter-4/">Other 4</a></li>
        <li><a href="https://madara.example.org/novel/other-book/chapter-5/">Other 5</a></li>
      </ul>
    </div>
    <div class="profile-manga">
      <div class="post-title"><h1>Complete Attributes</h1></div>
      <div class="summary_image"><img src="/covers/attr.jpg" alt="cover"></div>
      <div class="author-content"><a href="/author/jianghu">Don't Enter The Jianghu</a></div>
      <div class="genres-content"><a href="/genre/action">Action</a></div>
      <div class="post-status">
        <div class="post-content_item"><div class="summary-heading"><h5>Release</h5></div><div class="summary-content">2020</div></div>
        <div class="post-content_item"><div class="summary-heading"><h5>Status</h5></div><div class="summary-content">OnGoing</div></div>
      </div>
      <div class="summary__content"><p>A martial story synopsis.</p></div>
    </div>
    <div class="c-page-content"><div id="manga-chapters-holder" data-id="639013"></div></div>
  </body></html>`;

  const ssrDoc = new DOMParser().parseFromString(ssrMadaraHtml, 'text/html');
  const { parser, scores } = parserRegistry.detectWithScores(
    ssrDoc,
    'https://madara.example.org/novel/complete-attributes/'
  );
  assert.equal(parser.id, 'madara-theme');
  assert.ok(scores[0].score >= 65);

  mockFetchRoutes({
    'https://madara.example.org/novel/complete-attributes/': ssrMadaraHtml,
    'https://madara.example.org/novel/complete-attributes/ajax/chapters/':
      '<ul class="main version-chap"><li class="wp-manga-chapter"><a href="https://madara.example.org/novel/complete-attributes/chapter-1/">Chapter 1</a></li></ul>'
  });

  const { series } = await loadSeriesWithParser('https://madara.example.org/novel/complete-attributes/');
  assert.equal(series.title, 'Complete Attributes');
  assert.equal(series.author, "Don't Enter The Jianghu");
  assert.equal(series.status, 'OnGoing');
  assert.equal(series.chapters.length, 1);
  assert.equal(series.chapters[0].titleText, 'Chapter 1');
});

test('MadaraThemeParser strips leading promotional boilerplate from synopsis while keeping real paragraphs', () => {
  const boilerplateDoc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><body>
      <div class="post-title"><h1>Martial Story</h1></div>
      <div class="summary__content">
        <p>You’re Reading “Martial Story” Novel at WuxiaWorld.Site</p>
        <p>The dimensional rifts link earth and sky.</p>
      </div>
    </body></html>`,
    'text/html'
  );
  const meta = madaraThemeParser.extractSiteMetadata(
    boilerplateDoc,
    'https://madara.example.org/novel/martial-story/'
  );
  assert.equal(meta.synopsis, 'The dimensional rifts link earth and sky.');

  const onlyPromoDoc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><body>
      <div class="summary__content"><p>You are reading Demo Novel at ExampleSite</p></div>
    </body></html>`,
    'text/html'
  );
  const fallbackMeta = madaraThemeParser.extractSiteMetadata(
    onlyPromoDoc,
    'https://madara.example.org/novel/demo/'
  );
  assert.equal(fallbackMeta.synopsis, 'You are reading Demo Novel at ExampleSite');
});

test('Regression snapshot: royalroad index + chapter back-link resolution + hidden watermark stripping', async () => {
  const expected = SNAPSHOTS.royalroad;
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('royalroad-index.html'),
    [expected.chapters[0].url]: readFixture('royalroad-chapter.html')
  });

  // Loading from a chapter URL resolves back to the fiction index page
  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });

  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  assert.equal(parsedCh.chapterTitle, 'Chapter 1: First Spark');
  assert.equal(parsedCh.subtitle, '');
  assert.equal(parsedCh.images.length, 1);
  assert.equal(parsedCh.images[0].originalUrl, 'https://i.imgur.com/sample01.png');

  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true);
  assert.match(chXhtml, /Sparks showered across the workshop floor/);
  assert.doesNotMatch(chXhtml, /taken without approval/);
  assert.doesNotMatch(chXhtml, /Author note outside chapter body/);

  // Fallback to DOM table when window.chapters is absent
  const tableOnlyDoc = new DOMParser().parseFromString(`
    <html><body>
      <table id="chapters"><tbody>
        <tr class="chapter-row" data-volume-id="null">
          <td><a href="/fiction/99900/clockwork-vanguard/chapter/1001/ch-1">Chapter 1: Fallback</a></td>
          <td><time datetime="2026-02-01T00:00:00Z">2026-02-01</time></td>
        </tr>
      </tbody></table>
    </body></html>`, 'text/html');
  const fallbackChapters = royalRoadParser.collectChapterNodes(tableOnlyDoc, expected.startingUrl);
  assert.equal(fallbackChapters.length, 1);
  assert.equal(fallbackChapters[0].displayTitle, 'Chapter 1: Fallback');
  assert.equal(fallbackChapters[0].dateText, '2026-02-01');
});

test('RoyalRoadParser rejects mismatched fiction ID and ScribbleHubParser rejects cyclic pagination', async () => {
  const chapterWrongFiction = new DOMParser().parseFromString(
    `<html><body>
      <a href="/fiction/99999/other-story">Fiction Home</a>
      <div class="chapter-content"><p>Content</p></div>
    </body></html>`,
    'text/html'
  );
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    const s = String(url);
    requestedUrls.push(s);
    if (s.includes('/fiction/12345/')) {
      return new Response(
        '<html><body><table id="chapters"><tbody><tr><td><a href="/fiction/12345/my-story/chapter/1">Ch 1</a></td></tr></tbody></table></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  };
  const resolved = await royalRoadParser.resolveIndexDocument(
    'https://www.royalroad.com/fiction/12345/my-story/chapter/1',
    chapterWrongFiction
  );
  assert.equal(requestedUrls.some((u) => u.includes('/fiction/99999/')), false);
  assert.ok(resolved.targetUrl.includes('/fiction/12345/'));

  const fakeScribblePrevLoop = new DOMParser().parseFromString(
    '<div id="pagination-mesh-toc"><a class="page-link next" href="?toc=1">Next</a></div>',
    'text/html'
  );
  assert.equal(
    scribbleHubParser.findNextPageUrl(fakeScribblePrevLoop, 'https://www.scribblehub.com/series/1/t/?toc=abc'),
    null
  );
  const fakeScribbleInvalidNext = new DOMParser().parseFromString(
    '<div id="pagination-mesh-toc"><a class="page-link next" href="?toc=xyz">Next</a></div>',
    'text/html'
  );
  assert.equal(
    scribbleHubParser.findNextPageUrl(fakeScribbleInvalidNext, 'https://www.scribblehub.com/series/1/t/?toc=1'),
    null
  );
  const fakeScribbleAdvance = new DOMParser().parseFromString(
    '<div id="pagination-mesh-toc"><a class="page-link next" href="?toc=2">Next</a></div>',
    'text/html'
  );
  assert.equal(
    scribbleHubParser.findNextPageUrl(fakeScribbleAdvance, 'https://www.scribblehub.com/series/1/t/?toc=abc'),
    'https://www.scribblehub.com/series/1/t/?toc=2'
  );
});

test('Regression snapshot: novelmania index + API pagination + chapter resolution + footnotes & sr-only cleanup', async () => {
  const expected = SNAPSHOTS.novelmania;
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('novelmania-index.html'),
    [expected.chapters[0].url]: readFixture('novelmania-chapter.html')
  });

  // 1. DOM fallback from a chapter URL resolves back to the novel index page
  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });

  // 2. Chapter extraction strips .sr-only suffix, preserves inline image and intra-chapter footnote anchors
  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  assert.equal(parsedCh.chapterTitle, 'Prólogo: Sinais na Névoa');
  assert.equal(parsedCh.subtitle, '');
  assert.equal(parsedCh.images.length, 1);
  assert.equal(parsedCh.images[0].originalUrl, 'https://us-east-1.linodeobjects.com/novelmania/sample/ilustra-01.jpg');

  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true);
  assert.doesNotMatch(chXhtml, /Prólogo: Sinais na Névoa – Crônicas da Névoa/);
  assert.match(chXhtml, /<a id="nota1v"(?:\s*\/>|><\/a>)<a href="#nota1">¹<\/a>/);
  assert.match(chXhtml, /<a id="nota1"(?:\s*\/>|><\/a>)<a href="#nota1v">1<\/a>/);
  assert.match(chXhtml, /<h5 class="wpb-center"><strong>Notas:<\/strong><\/h5>/);

  // 3. Multi-page API chapter pagination and original cover enrichment
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('novelmania-index.html'),
    'https://novelmania.com.br/api/novels/cronicas-da-nevoa': JSON.stringify({
      success: true,
      data: {
        title: 'Crônicas da Névoa',
        author: 'L. Vasconcelos',
        status: 'Ativo',
        cover: {
          original: 'https://assets.novelmania.com.br/uploads/novel/cover/99/original_nevoa.jpg',
          large: 'https://assets.novelmania.com.br/uploads/novel/cover/99/hero_nevoa.jpg'
        }
      }
    }),
    'https://novelmania.com.br/api/novels/cronicas-da-nevoa/chapters?page=1&items=50&sort=asc': JSON.stringify({
      success: true,
      meta: { page: 1, limit: 50, pages: 2, count: 3 },
      data: [
        {
          slug: 'volume-1-prologo',
          title: 'Prólogo: Sinais na Névoa',
          publishedAt: '2026-01-10T12:00:00Z',
          unity: { name: 'Volume 1', title: 'O Farol Cinzento' }
        },
        {
          slug: 'volume-1-capitulo-1',
          title: 'Capítulo 1: Primeira Guarda',
          publishedAt: '2026-01-12T12:00:00Z',
          unity: { name: 'Volume 1', title: 'O Farol Cinzento' }
        }
      ]
    }),
    'https://novelmania.com.br/api/novels/cronicas-da-nevoa/chapters?page=2&items=50&sort=asc': JSON.stringify({
      success: true,
      meta: { page: 2, limit: 50, pages: 2, count: 3 },
      data: [
        {
          slug: 'ano-1-volume-2-capitulo-1',
          title: 'Capítulo 1: Além da Muralha',
          publishedAt: '2026-01-20T12:00:00Z',
          unity: { name: 'Ano 1 - Volume 2', title: null }
        }
      ]
    })
  });

  const apiRes = await loadSeriesWithParser(expected.startingUrl);
  assert.equal(apiRes.parser.id, novelManiaParser.id);
  assert.equal(apiRes.series.coverUrl, 'https://assets.novelmania.com.br/uploads/novel/cover/99/original_nevoa.jpg');
  assert.deepEqual(
    apiRes.series.chapters.map((c) => ({ url: c.url, displayTitle: c.displayTitle, volume: c.volume, dateText: c.dateText })),
    [
      { ...expected.chapters[0], dateText: '2026-01-10' },
      { ...expected.chapters[1], dateText: '2026-01-12' },
      { ...expected.chapters[2], dateText: '2026-01-20' }
    ]
  );
});

test('NovelManiaParser matches via DOM signals even if the domain changes', () => {
  const indexDoc = new DOMParser().parseFromString(readFixture('novelmania-index.html'), 'text/html');
  const chapterDoc = new DOMParser().parseFromString(readFixture('novelmania-chapter.html'), 'text/html');

  assert.ok(
    novelManiaParser.matchScore(indexDoc, 'https://new-domain.example/novels/cronicas-da-nevoa') >=
      genericHtmlParser.matchScore(indexDoc, 'https://new-domain.example/novels/cronicas-da-nevoa')
  );
  assert.ok(
    novelManiaParser.matchScore(chapterDoc, 'https://new-domain.example/novels/cronicas-da-nevoa/capitulos/1') >=
      genericHtmlParser.matchScore(chapterDoc, 'https://new-domain.example/novels/cronicas-da-nevoa/capitulos/1')
  );
});

test('Regression snapshot: scribblehub index + pagination ordering + chapter resolution + challenge detection', async () => {
  const expected = SNAPSHOTS.scribblehub;
  const page2Url = `${expected.startingUrl}?toc=2`;

  mockFetchRoutes({
    [expected.startingUrl]: readFixture('scribblehub-index-p1.html'),
    [page2Url]: readFixture('scribblehub-index-p2.html'),
    [expected.chapters[0].url]: readFixture('scribblehub-chapter.html')
  });

  // 1. Loading from a chapter URL resolves back to the series page and collects paginated TOC in ascending order
  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });

  // 2. Chapter extraction deduplicates leading title heading, strips .p-avatar-wrap, separates author notes, keeps inline image
  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  assert.equal(parsedCh.chapterTitle, 'Chapter 1: Ignition');
  assert.equal(parsedCh.subtitle, '');
  assert.equal(parsedCh.images.length, 1);
  assert.equal(parsedCh.images[0].originalUrl, 'https://cdn.scribblehub.com/img/sketch-01.png');

  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true);
  assert.match(chXhtml, /Static hissed over the shortwave radio/);
  assert.match(chXhtml, /<hr\s*\/>[\s\S]*Thanks for reading the opening chapter!/);
  assert.doesNotMatch(chXhtml, /avatarnew\.png/);
  assert.doesNotMatch(chXhtml, /<h2><b>Chapter 1: Ignition<\/b><\/h2>/);

  // 3. HTTP 403 triggers automatic tab fallback and detects localized anti-bot challenge interstitials
  mockFetchRoutes({
    [expected.startingUrl]: () => new Response('Forbidden', { status: 403 })
  });
  let tabCalls = 0;
  globalThis.chrome = {
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      query: async () => [],
      create: async ({ url }) => {
        tabCalls += 1;
        return { id: 99, status: 'complete', url };
      },
      get: async () => ({ id: 99, status: 'complete', url: expected.startingUrl }),
      remove: async () => {}
    },
    scripting: {
      executeScript: async ({ func }) => {
        const src = String(func);
        if (src.includes('wi_getreleases_pagination')) {
          return [
            {
              result: {
                ok: true,
                status: 200,
                html: '<ol class="toc_ol"><li class="toc_w" order="1"><a class="toc_a" href="https://www.scribblehub.com/read/88811-ember-protocol/chapter/3001/">Chapter 1: Ignition</a></li></ol>'
              }
            }
          ];
        }
        return [{ result: readFixture('scribblehub-index-p1.html') }];
      }
    }
  };

  const tabSeries = await loadSeriesWithParser(expected.startingUrl, { renderWaitMs: 0 });
  assert.equal(tabSeries.series.requiresTabRender, true);
  assert.ok(tabCalls >= 1);
  assert.equal(tabSeries.series.chapters.length, 1);

  const ptChallengeDoc = new DOMParser().parseFromString(
    '<html><head><title>Um momento…</title></head><body><p>Este site utiliza um serviço de segurança para proteção contra bots maliciosos.</p></body></html>',
    'text/html'
  );
  assert.equal(isAntiBotChallengeDocument(ptChallengeDoc), true);
  const legitimateDoc = new DOMParser().parseFromString(readFixture('scribblehub-chapter.html'), 'text/html');
  assert.equal(isAntiBotChallengeDocument(legitimateDoc), false);
});

test('ScribbleHub direct chapter URL resolves matching series ID without opening tab loops', async () => {
  const chUrl = 'https://www.scribblehub.com/read/88811-ember-protocol/chapter/3001/';
  const seriesUrl = 'https://www.scribblehub.com/series/88811/ember-protocol/';

  const chWithNoiseHtml = `<html><head><title>Chapter 1</title></head><body>
    <header>
      <a href="https://www.scribblehub.com/series-finder/">Series Finder</a>
      <a href="https://www.scribblehub.com/series/99999/unrelated-book/">Unrelated</a>
    </header>
    <div class="wi_breadcrumb">
      <a href="https://www.scribblehub.com/">Home</a>
      <a href="${seriesUrl}">Ember Protocol</a>
    </div>
    <div id="chp_raw"><p>Chapter prose body.</p></div>
  </body></html>`;

  // Series page with hash pagination link & failed AJAX to verify no tab loop occurs
  const seriesCyclicHtml = `<html><head><title>Ember Protocol</title></head><body>
    <div class="fic_title">Ember Protocol</div>
    <input type="hidden" id="mypostid" value="88811" />
    <ol class="toc_ol">
      <li class="toc_w" order="2"><a class="toc_a" href="https://www.scribblehub.com/read/88811-ember-protocol/chapter/3002/">Ch 2</a></li>
      <li class="toc_w" order="1"><a class="toc_a" href="${chUrl}">Ch 1</a></li>
    </ol>
    <ul id="pagination-mesh-toc">
      <li><a class="page-link next" href="#page-2">Next</a></li>
    </ul>
  </body></html>`;

  mockFetchRoutes({
    [chUrl]: () => new Response('Forbidden', { status: 403 }),
    [seriesUrl]: () => new Response('Forbidden', { status: 403 }),
    'https://www.scribblehub.com/wp-admin/admin-ajax.php': () => new Response('Forbidden', { status: 403 })
  });

  const createdUrls = [];
  globalThis.chrome = {
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      // Simulate user already having the chapter tab open!
      query: async () => [{ id: 77, status: 'complete', url: chUrl }],
      create: async ({ url }) => {
        createdUrls.push(url);
        return { id: 78 + createdUrls.length, status: 'complete', url };
      },
      get: async (id) => ({ id, status: 'complete', url: seriesUrl }),
      remove: async () => {}
    },
    scripting: {
      executeScript: async ({ target, func }) => {
        const src = String(func);
        if (src.includes('wi_getreleases_pagination')) {
          return [{ result: { ok: false, status: 403, html: '' } }];
        }
        if (target.tabId === 77) {
          return [{ result: chWithNoiseHtml }];
        }
        return [{ result: seriesCyclicHtml }];
      }
    }
  };

  const { parser, series } = await loadSeriesWithParser(chUrl, { renderWaitMs: 0 });
  assert.equal(parser.id, scribbleHubParser.id);
  assert.equal(series.startingUrl, seriesUrl);
  assert.equal(series.chapters.length, 2);
  assert.ok(
    !createdUrls.some((u) => u.includes('series-finder') || u.includes('99999')),
    'Must ignore unrelated /series/ links'
  );
  assert.ok(createdUrls.length <= 2, `Expected bounded tab creation, got ${createdUrls.length}: ${createdUrls.join(', ')}`);
});

test('Regression snapshot: novelbin chapter-to-index resolution, metadata, chapter list, and sr-only/duplicate-heading/ad cleanup', async () => {
  const expected = SNAPSHOTS.novelbin;
  const indexHtml = readFixture('novelbin-index.html');
  const ch1Html = readFixture('novelbin-chapter.html');

  mockFetchRoutes({
    [expected.startingUrl]: indexHtml,
    [expected.chapters[0].url]: ch1Html
  });

  // Loading directly from a chapter URL resolves back to the /novel/<slug> index
  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });
  assert.notEqual(series.author, 'Novelbin');
  assert.equal(series.requiresTabRender, true);

  const parsedCh1 = await parser.downloadChapter(series.chapters[0], {});
  assert.equal(parsedCh1.chapterTitle, 'Chapter 1 - The Lantern');
  const xhtml = parsedCh1.serialize('../styles/book.css', true);
  assert.ok(!/sr-only/i.test(xhtml), 'Screen-reader-only h1 should be stripped by sanitizer');
  assert.ok(!/Chapter 1: The Lantern/i.test(xhtml), 'Duplicate leading <h3> inside wrapper div should be removed');
  assert.ok(!/<iframe/i.test(xhtml), 'Middle ad iframe should be stripped');
  assert.match(xhtml, /Rain tapped against the brass windowpanes/);
  assert.match(xhtml, /clocktower bell tolled once/);

  // Loading from an unhydrated chapter URL containing a <noscript> SEO fallback list
  // must resolve to /novel/<slug>, never to an unrelated link in #ssr-home-fallback
  const ssrChapterStubHtml = `<html><head>
    <meta property="og:site_name" content="Novelbin">
  </head><body>
    <div id="root"><main class="container"><div class="skeleton"></div><div class="skeleton"></div></main></div>
    <noscript><div id="ssr-home-fallback"><a href="/novel/unrelated-popular">Unrelated</a></div></noscript>
  </body></html>`;
  const stubChapterUrl = 'https://novelbin.example.org/read/glass-spire/chapter-2';
  mockFetchRoutes({
    [stubChapterUrl]: ssrChapterStubHtml,
    [expected.startingUrl]: indexHtml
  });
  const stubRes = await loadSeriesWithParser(stubChapterUrl);
  assert.equal(stubRes.series.startingUrl, expected.startingUrl);
  assert.equal(stubRes.series.title, expected.title);

  // resolveParserForChapterUrl routes novelbin.xyz URLs cleanly even from generic hub contexts
  const resolved = resolveParserForChapterUrl(
    'https://novelbin.xyz/read/demo/chapter-1',
    genericHtmlParser,
    'auto',
    'https://hub.example.org/toc'
  );
  assert.equal(resolved.id, novelBinParser.id);
});

test('NovelBinParser matches SSR stub & domain-agnostic hydrated DOM, and rejects skeleton reader content', () => {
  const ssrStubDoc = new DOMParser().parseFromString(
    `<html><head>
      <meta property="og:site_name" content="Novelbin">
    </head><body><div id="root">
      <div id="ssr-novel-card">
        <img src="https://cdn.novelbin.example.org/thumbnail/demo.jpg" alt="Cover">
        <h1>Demo Skyblade</h1>
        <p><strong>Author:</strong> L. Author</p>
        <p><strong>Status:</strong> Ongoing</p>
        <a href="/genre/fantasy">Fantasy</a>
        <section><h2>Synopsis</h2><div><p>Full SSR synopsis paragraph.</p></div></section>
      </div>
    </div></body></html>`,
    'text/html'
  );
  assert.ok(novelBinParser.matchScore(ssrStubDoc, 'https://mirror.example.org/novel/demo-skyblade') >= 50);
  const ssrMeta = novelBinParser.extractSiteMetadata(ssrStubDoc, 'https://mirror.example.org/novel/demo-skyblade');
  assert.equal(ssrMeta.title, 'Demo Skyblade');
  assert.equal(ssrMeta.author, 'L. Author');
  assert.equal(ssrMeta.status, 'Ongoing');
  assert.deepEqual(ssrMeta.genres, ['Fantasy']);

  const skeletonChapterDoc = new DOMParser().parseFromString(
    `<html><body><main class="reader-content">
      <div class="skeleton"></div><div class="skeleton"></div>
    </main></body></html>`,
    'text/html'
  );
  assert.equal(novelBinParser.findChapterContentRoot(skeletonChapterDoc), null);

  const hydratedNoDomainDoc = new DOMParser().parseFromString(
    `<html><body><div class="novel-page-wrapper">
      <div class="novel-detail-hero"><h1 class="detail-title">Domainless Test</h1></div>
      <div class="chapter-box"><div class="chapter-list">
        <a class="chapter-item" href="/read/domainless/chapter-1"><span>Chapter 1</span></a>
      </div></div>
    </div></body></html>`,
    'text/html'
  );
  assert.equal(parserRegistry.detect(hydratedNoDomainDoc, 'https://mirror.example.org/novel/domainless').id, 'novelbin');
});

test('loadSeriesWithParser triggers automatic SPA tab hydration for NovelBin even when requiresTabForChapters() is true', async () => {
  const url = 'https://novelbin.xyz/novel/genshin-eerie-teyvat';
  const staticSkeletonHtml = `<!DOCTYPE html>
  <html><head>
    <title>Eerie Teyvat | NovelBin</title>
    <meta property="og:site_name" content="Novelbin">
  </head><body>
    <div id="root"></div>
    <div id="ssr-novel-card"><h1>Eerie Teyvat</h1><p>Static SSR stub before React hydration.</p></div>
  </body></html>`;
  const hydratedHtml = `<!DOCTYPE html>
  <html><head>
    <title>Eerie Teyvat | NovelBin</title>
    <meta property="og:site_name" content="Novelbin">
    <meta property="og:title" content="Eerie Teyvat">
  </head><body>
    <div id="root"><div class="novel-page-wrapper">
      <div class="novel-detail-hero">
        <h1 class="detail-title">Eerie Teyvat</h1>
        <div class="synopsis-content"><p>Hydrated novel synopsis.</p></div>
      </div>
      <div class="chapter-box"><div class="chapter-list">
        <a class="chapter-item" href="https://novelbin.xyz/read/genshin-eerie-teyvat/chapter-1"><span>Chapter 1: Wake</span></a>
        <a class="chapter-item" href="https://novelbin.xyz/read/genshin-eerie-teyvat/chapter-2"><span>Chapter 2: Dawn</span></a>
      </div></div>
    </div></div>
  </body></html>`;

  mockFetchRoutes({ [url]: staticSkeletonHtml });

  let tabCreated = 0;
  globalThis.chrome = {
    tabs: {
      query: async () => [],
      create: async () => {
        tabCreated += 1;
        return { id: 77, status: 'complete', url };
      },
      get: async () => ({ id: 77, status: 'complete', url }),
      remove: async () => {}
    },
    scripting: {
      executeScript: async () => [{ result: hydratedHtml }]
    }
  };

  const { parser, series } = await loadSeriesWithParser(url, { renderWaitMs: 0 });
  assert.equal(parser.id, 'novelbin');
  assert.ok(tabCreated >= 1);
  assert.equal(series.requiresTabRender, true);
  assert.equal(series.chapters.length, 2);
  assert.equal(series.chapters[0].titleText, 'Chapter 1: Wake');
  assert.equal(series.chapters[1].titleText, 'Chapter 2: Dawn');
});

test('Regression snapshot: bookkor chapter-to-index resolution, paginated ascending TOC, dialogue quotes & decoy guard', async () => {
  const expected = SNAPSHOTS.bookkor;
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('bookkor-index.html'),
    [expected.chapters[0].url]: readFixture('bookkor-chapter.html')
  });

  // 1. Loading from chapter URL resolves back to the series index
  const { parser, series } = await loadSeriesWithParser(expected.chapters[0].url);
  assertParserSnapshot(expected, { parser, series });
  assert.equal(series.language, 'ko');
  assert.equal(series.requiresTabRender, true);

  // 2. Chapter extraction strips series prefix, deduplicates leading <p> title, and keeps .nv-say quotes
  const parsedCh1 = await parser.downloadChapter(series.chapters[0]);
  assert.equal(parsedCh1.chapterTitle, '1화 첫 번째 별빛');
  const chXhtml = parsedCh1.serialize('../styles/stylesheet.css', true);
  assert.match(chXhtml, /<p>"이제 깨어날 시간이다\."<\/p>/);
  assert.match(chXhtml, /차가운 바람이 창문을 스쳤다\./);
  assert.equal((chXhtml.match(/1화 첫 번째 별빛/g) || []).length, 2, 'Title should only appear in <title> and <h1>, not duplicated as <p>');

  // 3. Bare 10-item descending index triggers ?order=asc&page=1 -> page=2 pagination
  const bareUrl = 'https://novel.example.org/starlight-saga';
  const bareHtml = `<!DOCTYPE html><html lang="ko"><body>
    <section><h1>Starlight Saga</h1></section>
    <script data-page="app" type="application/json">
      {"component":"contents/List","props":{"episodeOrder":"desc","episodesTotal":3,"epPages":{"current":null,"last":2,"size":1}}}
    </script>
    <ul class="ep-chunk">
      <li><a class="ep-a" data-ep href="/starlight-saga/9-ep-3">3화 끝</a></li>
    </ul>
    <nav aria-label="회차 목록"><a href="/starlight-saga?page=1">1</a><a href="/starlight-saga?page=2">2</a></nav>
  </body></html>`;
  const ascPage1Html = `<!DOCTYPE html><html lang="ko"><body>
    <section><h1>Starlight Saga</h1></section>
    <ul class="ep-chunk">
      <li><a class="ep-a" data-ep href="/starlight-saga/9-ep-1">1화 시작</a></li>
      <li><a class="ep-a" data-ep href="/starlight-saga/9-ep-2">2화 전개</a></li>
    </ul>
    <nav aria-label="회차 목록"><span aria-current="page">1</span><a href="/starlight-saga?page=2">2</a></nav>
  </body></html>`;
  const ascPage2Html = `<!DOCTYPE html><html lang="ko"><body>
    <section><h1>Starlight Saga</h1></section>
    <ul class="ep-chunk">
      <li><a class="ep-a" data-ep href="/starlight-saga/9-ep-3">3화 끝</a></li>
    </ul>
    <nav aria-label="회차 목록"><a href="/starlight-saga?order=asc&amp;page=1">1</a><span aria-current="page">2</span></nav>
  </body></html>`;

  mockFetchRoutes({
    [bareUrl]: bareHtml,
    [`${bareUrl}?order=asc&page=1`]: ascPage1Html,
    [`${bareUrl}?order=asc&page=2`]: ascPage2Html
  });

  const pagedRes = await loadSeriesWithParser(bareUrl);
  assert.equal(pagedRes.parser.id, bookkorParser.id);
  assert.deepEqual(
    pagedRes.series.chapters.map((c) => c.displayTitle),
    ['1화 시작', '2화 전개', '3화 끝']
  );

  // 4. Decoy-truncated static response is rejected and falls back to rendered tab document
  const decoyUrl = 'https://novel.example.org/starlight-saga/9-ep-1';
  const decoyHtml = `<!DOCTYPE html><html lang="ko"><body>
    <h1>Starlight Saga · 1화 시작</h1>
    <div class="drm-protected"><article class="novel-reader">
      <p>1화 시작</p>
      <p>여기부터의 내용은 '북코'에서 무료로 이어 보실 수 있습니다. 주소창에 '북코 소설'이나 '툰코'를 검색해 찾아 주세요.</p>
      <p>건우가 한결을 만났다.</p>
    </article></div>
  </body></html>`;
  const cleanTabHtml = `<!DOCTYPE html><html lang="ko"><body>
    <h1>Starlight Saga · 1화 시작</h1>
    <div class="drm-protected"><article class="novel-reader">
      <p>1화 시작</p>
      <p>진짜 본문 첫 문단입니다.</p>
    </article></div>
  </body></html>`;

  mockFetchRoutes({ [decoyUrl]: decoyHtml });
  let tabUsed = false;
  globalThis.chrome = {
    tabs: {
      query: async () => [],
      create: async ({ url }) => {
        tabUsed = true;
        return { id: 88, status: 'complete', url };
      },
      get: async () => ({ id: 88, status: 'complete', url: decoyUrl }),
      remove: async () => {}
    },
    scripting: {
      executeScript: async () => [{ result: cleanTabHtml }]
    }
  };

  const recoveredCh = await bookkorParser.downloadChapter(
    { url: decoyUrl, displayTitle: '1화 시작' },
    { renderWaitMs: 0 }
  );
  assert.equal(tabUsed, true, 'Decoy chapter response must trigger real-tab fallback');
  assert.match(recoveredCh.serialize('../styles/stylesheet.css', true), /진짜 본문 첫 문단입니다/);

  // 5. Chapter 2 decoy phrasing is also rejected, and decoy inside a rendered tab raises isAntiBotChallenge for auto-pause
  const ch2DecoyDoc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html lang="ko"><body><div class="drm-protected"><article class="novel-reader">
      <p>2화 전개</p>
      <p>이어지는 내용은 '북코'에서 무료로 보실 수 있습니다.</p>
    </article></div></body></html>`,
    'text/html'
  );
  assert.equal(bookkorParser.findChapterContentRoot(ch2DecoyDoc), null);

  assert.equal(bookkorParser.minDelayMs, 3500);

  globalThis.chrome = {
    tabs: {
      query: async () => [],
      create: async ({ url }) => ({ id: 89, status: 'complete', url }),
      get: async () => ({ id: 89, status: 'complete', url: decoyUrl }),
      remove: async () => {}
    },
    scripting: {
      executeScript: async () => [{ result: decoyHtml }]
    }
  };
  await assert.rejects(
    () =>
      bookkorParser.downloadChapter(
        { url: decoyUrl, displayTitle: '1화 시작' },
        { renderWithTab: true, renderWaitMs: 0 }
      ),
    (err) => err.isAntiBotChallenge === true && err.isDecoyContent === true && err.status === 403
  );
});

test('Dedicated adapters (syosetu, webtoons, faloo, alphapolis, webnovel, wuxiaworld) match snapshots and strip noise/locks', async () => {
  const { assertParserSnapshot } = await import('../helpers/parser-snapshot.js');
  const { extractCommonMetadata } = await import('../../src/core/parser/metadata-extractor.js');
  const cases = [
    { id: 'syosetu', idx: 'syosetu-index.html', ch: 'syosetu-chapter.html' },
    { id: 'webtoons', idx: 'webtoons-index.html', ch: 'webtoons-chapter.html' },
    { id: 'faloo', idx: 'faloo-index.html', ch: 'faloo-chapter.html' },
    { id: 'alphapolis', idx: 'alphapolis-index.html', ch: 'alphapolis-chapter.html' },
    { id: 'webnovel', idx: 'webnovel-index.html', ch: 'webnovel-chapter.html' },
    { id: 'wuxiaworld', idx: 'wuxiaworld-index.html', ch: 'wuxiaworld-chapter.html' }
  ];

  for (const c of cases) {
    const snap = SNAPSHOTS[c.id];
    mockFetchRoutes({
      [snap.startingUrl]: readFixture(c.idx),
      [snap.chapters[0].url]: readFixture(c.ch)
    });
    const { parser, series } = await loadSeriesWithParser(snap.startingUrl, { autoFallbackTab: false });
    assert.equal(parser.id, c.id, `Expected parser ${c.id}, got ${parser.id}`);
    assertParserSnapshot(snap, { parser, series });

    const chRes = await parser.downloadChapter(series.chapters[0], { autoFallbackTab: false });
    const xml = chRes.serialize('../styles/stylesheet.css', true);
    if (c.id === 'syosetu') {
      assert.match(xml, /<ruby>.*<rt>ギフト<\/rt>/);
      assert.doesNotMatch(xml, /ブックマークに追加しました|前書きです|後書きです/);
    } else if (c.id === 'webtoons') {
      assert.equal(chRes.images.length, 2);
      assert.equal(chRes.images[1].originalUrl, 'https://webtoon-phinf.example/2.jpg');
    } else if (c.id === 'faloo') {
      assert.match(xml, /清晨的阳光/);
      assert.doesNotMatch(xml, /付费章节/);
    } else if (c.id === 'alphapolis') {
      assert.equal(chRes.chapterTitle, '霧の朝');
      assert.match(xml, /白い霧が/);
    } else if (c.id === 'webnovel') {
      assert.equal(chRes.chapterTitle, 'Chapter 1: First Ember');
      assert.doesNotMatch(xml, /99\+|Loading next chapter/);
    } else if (c.id === 'wuxiaworld') {
      assert.match(xml, /jade pavilion/);
      assert.doesNotMatch(xml, /pavilion\.<\/span>5|calmly\.<\/span>0|>5<|>0</);
    }
  }

  // Generic blob: cover extraction via data-wpb-blob-cover
  const blobDoc = new DOMParser().parseFromString(
    `<html><body><main><img src="blob:https://spa.example/123" data-wpb-blob-cover="data:image/jpeg;base64,/9j/4AAQSkZJRg=="></main></body></html>`,
    'text/html'
  );
  const blobMeta = extractCommonMetadata(blobDoc, 'https://spa.example/book');
  assert.equal(blobMeta.coverUrl, 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');
});
