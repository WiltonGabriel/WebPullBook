import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import { SNAPSHOTS, mockFetchRoutes, readFixture } from '../helpers/parser-snapshot.js';
import { BaseParser, PageDomCache } from '../../src/core/parser-engine.js';
import {
  ParserRegistry,
  loadSeriesWithParser,
  looksLikeSpaShell,
  parserRegistry,
  resolveParserForChapterUrl
} from '../../src/parsers/index.js';
import { extractCleanHeadingText } from '../../src/core/parser/metadata-extractor.js';
import { wpLightNovelParser } from '../../src/parsers/wp-lightnovel.js';
import { royalRoadParser } from '../../src/parsers/royalroad.js';
import { scribbleHubParser } from '../../src/parsers/scribblehub.js';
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

test('ParserRegistry ranks specialized adapters above generic fallback and honors forcedId', () => {
  const wpDoc = new DOMParser().parseFromString(readFixture('wp-lightnovel-index.html'), 'text/html');
  const madaraDoc = new DOMParser().parseFromString(readFixture('madara-index.html'), 'text/html');
  const rrDoc = new DOMParser().parseFromString(readFixture('royalroad-index.html'), 'text/html');
  const nmDoc = new DOMParser().parseFromString(readFixture('novelmania-index.html'), 'text/html');
  const nbDoc = new DOMParser().parseFromString(readFixture('novelbin-index.html'), 'text/html');
  const mwDoc = new DOMParser().parseFromString(readFixture('mediawiki-article.html'), 'text/html');
  const genericDoc = new DOMParser().parseFromString(readFixture('generic-index-p1.html'), 'text/html');

  assert.equal(parserRegistry.detect(wpDoc, 'https://novel.example.org/').id, 'wp-lightnovel');
  assert.equal(parserRegistry.detect(madaraDoc, 'https://madara.example.org/').id, 'madara-theme');
  assert.equal(parserRegistry.detect(rrDoc, 'https://www.royalroad.com/fiction/99900/clockwork-vanguard').id, 'royalroad');
  assert.equal(parserRegistry.detect(nmDoc, 'https://novelmania.com.br/novels/cronicas-da-nevoa').id, 'novelmania');
  assert.equal(parserRegistry.detect(nbDoc, 'https://novelbin.example.org/novel/glass-spire').id, 'novelbin');
  assert.equal(parserRegistry.detect(mwDoc, 'https://wiki.example.org/wiki/Ciencia_da_Computacao').id, 'mediawiki');
  assert.equal(parserRegistry.detect(genericDoc, 'https://blog.example.org/').id, 'generic-html');

  // Explicit forcedId overrides DOM score
  assert.equal(parserRegistry.detect(wpDoc, 'https://novel.example.org/', 'generic-html').id, 'generic-html');

  // Custom parser registration
  class CustomTestParser extends BaseParser {
    matchScore(doc) {
      return doc.querySelector('.custom-novel') ? 95 : 0;
    }
  }
  const customReg = new ParserRegistry([wpLightNovelParser, genericHtmlParser]);
  customReg.register(new CustomTestParser({ id: 'custom-test', name: 'Custom' }));
  const customDoc = new DOMParser().parseFromString('<div class="custom-novel"></div>', 'text/html');
  assert.equal(customReg.detect(customDoc, 'https://example.org').id, 'custom-test');
});

test('BaseParser supports custom CSS selectors, JSON-LD @graph, retries, rate-limit flag, and SPA tab fallback', async () => {
  // 1. Custom CSS selectors override automatic list/content/exclude extraction
  mockFetchRoutes({
    'https://custom.example.org/book': `
      <html><body>
        <h1>Custom Book</h1>
        <div class="my-list"><a href="/c/1">Ch 1</a><a href="/c/2">Ch 2</a></div>
      </body></html>`,
    'https://custom.example.org/c/1': `
      <html><body>
        <div class="custom-body"><p>Real story.</p><p class="junk">Drop me</p></div>
      </body></html>`
  });

  const { series } = await loadSeriesWithParser('https://custom.example.org/book', {
    parserId: 'generic-html',
    customListSelector: '.my-list a'
  });
  assert.equal(series.chapters.length, 2);

  const ch = await genericHtmlParser.downloadChapter(series.chapters[0], {
    customContentSelector: '.custom-body',
    customExcludeSelector: '.junk'
  });
  const chXml = ch.serialize('../styles/stylesheet.css', true);
  assert.match(chXml, /Real story/);
  assert.doesNotMatch(chXml, /Drop me/);

  // 2. JSON-LD @graph extraction + resilient handling of malformed JSON-LD
  const jsonLdDoc = new DOMParser().parseFromString(`
    <html><head>
      <script type="application/ld+json">{bad json</script>
      <script type="application/ld+json">
        {"@graph":[{"@type":"Novel","name":"Graph Book","author":[{"name":"A1"},{"name":"A2"}],"description":"Desc","image":{"url":"https://custom.example.org/c.jpg"}}]}
      </script>
    </head><body></body></html>`, 'text/html');
  const meta = genericHtmlParser.extractJsonLdMetadata(jsonLdDoc);
  assert.equal(meta.title, 'Graph Book');
  assert.equal(meta.author, 'A1, A2');
  assert.equal(meta.coverUrl, 'https://custom.example.org/c.jpg');

  // 3. Rate-limit detection (HTTP 429 / Wordfence 503) does not retry and flags err.isRateLimit
  const calls = mockFetchRoutes({
    'https://limit.example.org/ch': {
      status: 503,
      body: 'Wordfence: Your access to this site has been temporarily limited.'
    }
  });
  await assert.rejects(
    () => genericHtmlParser.downloadChapter({ url: 'https://limit.example.org/ch', displayTitle: 'Ch' }),
    (err) => err.isRateLimit === true && err.status === 503
  );
  assert.equal(calls.length, 1);

  // 4. Retry succeeds after transient 500
  const retryCalls = mockFetchRoutes({
    'https://flaky.example.org/ch': (attempt) =>
      attempt === 1
        ? { status: 500, body: 'Server Error' }
        : '<html><body><article><p>Recovered text content on second attempt with enough length.</p></article></body></html>'
  });
  const recovered = await genericHtmlParser.downloadChapter(
    { url: 'https://flaky.example.org/ch', displayTitle: 'Flaky' },
    { autoFallbackTab: false }
  );
  assert.equal(retryCalls.length, 2);
  assert.match(recovered.serialize('../styles/stylesheet.css', true), /Recovered text content/);

  // 5. Missing content root throws err.isNoContent
  mockFetchRoutes({
    'https://empty.example.org/ch': '<html><body><div>hi</div></body></html>'
  });
  await assert.rejects(
    () => genericHtmlParser.downloadChapter({ url: 'https://empty.example.org/ch', displayTitle: 'Empty' }, { autoFallbackTab: false }),
    (err) => err.isNoContent === true
  );

  // 6. Automatic SPA tab fallback via chrome.tabs + chrome.scripting
  mockFetchRoutes({
    'https://spa.example.org/book': '<html><body><div id="app">Loading...</div></body></html>'
  });
  let removedTabId = null;
  globalThis.chrome = {
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      create: async () => ({ id: 42, status: 'complete', url: 'https://spa.example.org/book' }),
      get: async () => ({ id: 42, status: 'complete', url: 'https://spa.example.org/book' }),
      remove: async (id) => {
        removedTabId = id;
      }
    },
    scripting: {
      executeScript: async () => [
        {
          result: '<html><body><h1>SPA Novel</h1><div class="chapter-list"><a href="/ch/1">Chapter 1</a><a href="/ch/2">Chapter 2</a></div></body></html>'
        }
      ]
    }
  };
  const spaRes = await loadSeriesWithParser('https://spa.example.org/book', { renderWaitMs: 0 });
  assert.equal(spaRes.series.title, 'SPA Novel');
  assert.equal(spaRes.series.chapters.length, 2);
  assert.equal(removedTabId, 42);
});

test('looksLikeSpaShell does not flag normal SSR WordPress pages with noscript or empty widget mounts', () => {
  const ssrDoc = new DOMParser().parseFromString(
    `<html><head><title>Central Novel — Obra Teste</title></head><body>
      <noscript>Por favor, ative o JavaScript para comentários.</noscript>
      <div id="app"></div>
      <h1 class="entry-title">Crônica SSR</h1>
      <div class="eplister"><ul>
        <li><a href="https://centralnovel.example.org/cap-1/"><div class="epl-num">Cap. 1</div></a></li>
        <li><a href="https://centralnovel.example.org/cap-2/"><div class="epl-num">Cap. 2</div></a></li>
      </ul></div>
      <script src="/wp-includes/app.js"></script>
    </body></html>`,
    'text/html'
  );
  assert.equal(looksLikeSpaShell(ssrDoc), false);

  const spaDoc = new DOMParser().parseFromString(
    `<html><head><title>App</title></head><body>
      <div id="root"></div>
      <noscript>Please enable JavaScript to continue.</noscript>
      <script type="module" src="/assets/main.js"></script>
    </body></html>`,
    'text/html'
  );
  assert.equal(looksLikeSpaShell(spaDoc), true);
});

test('looksLikeSpaShell detects React skeleton SPA even when noscript SEO fallback contains many links', () => {
  const spaWithNoscriptDoc = new DOMParser().parseFromString(
    `<html><head><title>App</title><script type="module" src="/assets/app.js"></script></head><body>
      <div id="root">
        <div class="navbar">App</div>
        <main class="reader-content">
          <div class="skeleton"></div>
          <div class="skeleton"></div>
          <div class="skeleton"></div>
        </main>
      </div>
      <noscript>
        <div>
          ${Array.from({ length: 18 }, (_, i) => `<a href="/genre/g${i}">Genre ${i}</a>`).join('')}
          <p>Fallback SEO copy 1</p><p>Fallback SEO copy 2</p><p>Fallback SEO copy 3</p>
        </div>
      </noscript>
    </body></html>`,
    'text/html'
  );
  assert.equal(looksLikeSpaShell(spaWithNoscriptDoc), true);
});

test('BaseParser.collectAllChapters stops immediately on zero-new-chapter pages instead of looping', async () => {
  const p1 = 'https://loop.example.org/p1';
  const p2 = 'https://loop.example.org/p2';
  const p3 = 'https://loop.example.org/p3';
  const calls = mockFetchRoutes({
    [p1]: `<html><body><div class="list"><a href="/c1">Cap 1</a></div><a rel="next" href="${p2}">Next</a></body></html>`,
    [p2]: `<html><body><div class="list"><a href="/c1">Cap 1</a></div><a rel="next" href="${p3}">Next</a></body></html>`,
    [p3]: `<html><body><div class="list"><a href="/c2">Cap 2</a></div></body></html>`
  });

  class DummyPaginatedParser extends BaseParser {
    constructor() {
      super({ id: 'dummy-pag', name: 'Dummy', maxIndexPages: 20 });
    }
    collectChapterNodes(doc, url) {
      return Array.from(doc.querySelectorAll('.list a')).map((a) => ({
        url: new URL(a.getAttribute('href'), url).toString(),
        displayTitle: a.textContent.trim(),
        volume: 'Volume 01',
        included: true
      }));
    }
  }

  const p = new DummyPaginatedParser();
  const series = await p.loadSeries(p1);
  assert.equal(series.chapters.length, 1);
  assert.ok(!calls.some((u) => u === p3), 'Pagination must stop as soon as p2 adds 0 new chapters');
});

test('resolveParserForChapterUrl selects host-appropriate parser for multi-domain chapters', () => {
  const rr = resolveParserForChapterUrl(
    'https://www.royalroad.com/fiction/12345/demo/chapter/99/ch-1',
    genericHtmlParser,
    'auto',
    'https://hub.example.org/toc'
  );
  assert.equal(rr.id, royalRoadParser.id);

  const sh = resolveParserForChapterUrl(
    'https://www.scribblehub.com/read/12345-demo/chapter/99/',
    genericHtmlParser,
    'auto',
    'https://hub.example.org/toc'
  );
  assert.equal(sh.id, scribbleHubParser.id);

  const otherHost = resolveParserForChapterUrl(
    'https://translator-b.example.net/cap-2',
    royalRoadParser,
    'auto',
    'https://www.royalroad.com/fiction/12345/demo'
  );
  assert.equal(otherHost.id, genericHtmlParser.id);
});

test('BaseParser falls back to native adapter when stale customListSelector returns 0 chapters and retries HTTP if sourceTab DOM is empty', async () => {
  const seriesUrl = 'https://centralnovel.example.org/series/devourer/';
  const fullHtml = `<html><head><title>Devourer</title></head><body>
    <h1 class="entry-title">Devourer</h1>
    <div class="spe"><span>Autor: CypherTails</span></div>
    <span class="ts-chl-collapsible">Capítulos</span>
    <div class="ts-chl-collapsible-content"><div class="eplister"><ul>
      <li><a href="https://centralnovel.example.org/devourer-cap-2/"><div class="epl-num">Cap. 2</div><div class="epl-title">Dois</div></a></li>
      <li><a href="https://centralnovel.example.org/devourer-cap-1/"><div class="epl-num">Cap. 1</div><div class="epl-title">Um</div></a></li>
    </ul></div></div>
  </body></html>`;
  const emptyListHtml = `<html><head><title>Devourer</title></head><body>
    <h1 class="entry-title">Devourer</h1>
    <div class="spe"><span>Autor: CypherTails</span></div>
    <span class="ts-chl-collapsible">Capítulos</span>
    <div class="ts-chl-collapsible-content"><div class="eplister"><ul></ul></div></div>
  </body></html>`;

  const logs = [];
  const doc = new DOMParser().parseFromString(fullHtml, 'text/html');
  const series = await wpLightNovelParser.loadSeries(
    seriesUrl,
    {
      customListSelector: '.unrelated-site-chapters a',
      onLog: (msg, level) => logs.push({ msg, level })
    },
    undefined,
    doc
  );
  assert.equal(series.chapters.length, 2, 'Stale customListSelector must fall back to native adapter extraction');
  assert.ok(
    logs.some((l) => l.level === 'warn' && /retornou 0 capítulos/i.test(l.msg)),
    'Should warn when customListSelector matched 0 chapters and fell back'
  );

  // Half-loaded sourceTab DOM (0 chapters) should fall back cleanly to HTTP fetchWithRetry
  mockFetchRoutes({ [seriesUrl]: fullHtml });
  const partialDoc = new DOMParser().parseFromString(emptyListHtml, 'text/html');
  partialDoc._wpbFromSourceTab = true;
  const recovered = await wpLightNovelParser.loadSeries(seriesUrl, {}, undefined, partialDoc);
  assert.equal(recovered.chapters.length, 2, 'Empty sourceTab DOM should recover via direct HTTP fetch');
});

test('BaseParser never caches anti-bot chapter responses in PageDomCache', async () => {
  const pageDomCache = new PageDomCache();
  globalThis.fetch = async () =>
    new Response('<html><title>Just a moment...</title><body>Checking your browser before accessing... Enable JavaScript and cookies to continue</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' }
    });
  await assert.rejects(
    () =>
      genericHtmlParser.downloadChapter(
        { url: 'https://novel.example.org/cf-ch', displayTitle: 'CF' },
        { pageDomCache, maxRetries: 0 }
      ),
    (err) => Boolean(err.isAntiBotChallenge)
  );
  assert.equal(pageDomCache.get('https://novel.example.org/cf-ch'), null);
});

test('BaseParser prefers h1.entry-title over site-header h1 and ignores TOC-heavy .entry-content as synopsis', () => {
  const tocLinks = Array.from({ length: 10 }, (_, i) => `<p><a href="/ch/${i + 1}">Chapter ${i + 1}</a></p>`).join('');
  const wpTocDoc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><head>
      <title>Worm — Table of Contents</title>
      <meta property="og:description" content="Clean OG synopsis for Worm.">
    </head><body>
      <header><h1>Worm</h1></header>
      <article>
        <h1 class="entry-title">Plague 12.2</h1>
        <div class="entry-content">${tocLinks}</div>
      </article>
    </body></html>`,
    'text/html'
  );

  const meta = genericHtmlParser.extractCommonMetadata(wpTocDoc, 'https://parahumans.wordpress.com/table-of-contents/');
  assert.equal(meta.synopsis, 'Clean OG synopsis for Worm.');

  const heading = genericHtmlParser.extractChapterHeading(wpTocDoc, {
    url: 'https://parahumans.wordpress.com/2012/06/26/plague-12-2/',
    displayTitle: 'Plague 12.2',
    titleText: ''
  });
  assert.equal(heading.chapterTitle, 'Plague 12.2');

  const articleH1Doc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><body><header><h1>Site Banner</h1></header><main><h1>Arc 3.4</h1></main></body></html>`,
    'text/html'
  );
  const articleHeading = genericHtmlParser.extractChapterHeading(articleH1Doc, {
    url: 'https://blog.example.org/3-4/',
    displayTitle: 'Fallback Title',
    titleText: ''
  });
  assert.equal(articleHeading.chapterTitle, 'Arc 3.4');
});

test('BaseParser and GenericHtmlParser strip Sphinx/MkDocs permalink anchors from series and chapter headings', () => {
  const docHtml = `<!DOCTYPE html><html lang="en"><body>
    <main>
      <h1>The Documentation Guide<a class="headerlink" href="#guide" title="Link to this heading">¶</a></h1>
      <section>
        <h2>1. Getting Started<a class="headerlink" href="#getting-started">¶</a></h2>
        <p>First documentation paragraph explaining installation and usage clearly.</p>
      </section>
    </main>
  </body></html>`;
  const parsedDoc = new DOMParser().parseFromString(docHtml, 'text/html');

  const meta = genericHtmlParser.extractCommonMetadata(parsedDoc, 'https://docs.example.org/guide/');
  assert.equal(meta.title, 'The Documentation Guide');

  const heading = genericHtmlParser.extractChapterHeading(parsedDoc, {
    url: 'https://docs.example.org/guide/',
    displayTitle: 'Fallback',
    titleText: ''
  });
  assert.equal(heading.chapterTitle, 'The Documentation Guide');

  const genericHeadingDoc = new DOMParser().parseFromString(
    '<html><body><h1>Module Reference<a href="#mod">¶</a></h1></body></html>',
    'text/html'
  );
  assert.equal(
    genericHtmlParser.extractCommonMetadata(genericHeadingDoc, 'https://docs.example.org/mod/').title,
    'Module Reference'
  );
});

test('resolveParserForChapterUrl does not lock onto generic-html and downloadChapter supports DOM-based detectChapterParser', async () => {
  const rrChapterUrl = 'https://www.royalroad.com/fiction/12345/demo/chapter/999/test';
  const resolved = resolveParserForChapterUrl(rrChapterUrl, genericHtmlParser, 'auto', 'https://www.royalroad.com/other');
  assert.equal(resolved.id, 'royalroad');

  const madaraChapterHtml = `<!DOCTYPE html><html><body>
    <h1 id="chapter-heading">Capítulo 77 — A Torre</h1>
    <div class="reading-content"><div class="text-left"><p>Texto extraído pelo parser especializado Madara.</p></div></div>
  </body></html>`;
  globalThis.fetch = async () =>
    new Response(madaraChapterHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

  const parsed = await genericHtmlParser.downloadChapter(
    { url: 'https://unknown-site.example.org/cap-77/', displayTitle: 'Cap 77' },
    {
      parserId: 'auto',
      detectChapterParser: (doc, url) => parserRegistry.detect(doc, url, 'auto'),
      extractPageMetadata: true
    }
  );
  assert.equal(parsed.detectedParser.id, 'madara-theme');
  assert.equal(parsed.chapterTitle, 'Capítulo 77 — A Torre');
  assert.ok(parsed.pageMetadata);
});

test('All 9 registered parsers work cleanly across Normal, Unificar (mixed tabs), and Lote (multi-series) workflows', async () => {
  const fixtureCases = [
    { id: 'wp-lightnovel', indexFixture: 'wp-lightnovel-index.html', chapterFixture: 'wp-lightnovel-chapter.html' },
    { id: 'madara-theme', indexFixture: 'madara-index.html', chapterFixture: 'madara-chapter.html' },
    { id: 'royalroad', indexFixture: 'royalroad-index.html', chapterFixture: 'royalroad-chapter.html' },
    { id: 'scribblehub', indexFixture: 'scribblehub-index-p1.html', chapterFixture: 'scribblehub-chapter.html' },
    { id: 'novelmania', indexFixture: 'novelmania-index.html', chapterFixture: 'novelmania-chapter.html' },
    { id: 'novelbin', indexFixture: 'novelbin-index.html', chapterFixture: 'novelbin-chapter.html' },
    { id: 'mediawiki', indexFixture: 'mediawiki-article.html', chapterFixture: 'mediawiki-article.html' },
    { id: 'bookkor', indexFixture: 'bookkor-index.html', chapterFixture: 'bookkor-chapter.html' },
    { id: 'generic-html', indexFixture: 'generic-index-p1.html', chapterFixture: 'generic-chapter.html' }
  ];

  const routes = {
    [`${SNAPSHOTS.scribblehub.startingUrl}?toc=2`]: readFixture('scribblehub-index-p2.html'),
    'https://blog.example.org/observatory/page-2': readFixture('generic-index-p2.html')
  };
  for (const fc of fixtureCases) {
    const snap = SNAPSHOTS[fc.id];
    routes[snap.startingUrl] = readFixture(fc.indexFixture);
    routes[snap.chapters[0].url] = readFixture(fc.chapterFixture);
  }
  mockFetchRoutes(routes);

  // 1. Normal mode: every registered parser loads its series and extracts chapter 1 cleanly
  for (const fc of fixtureCases) {
    const snap = SNAPSHOTS[fc.id];
    const { parser, series } = await loadSeriesWithParser(snap.startingUrl);
    assert.equal(parser.id, fc.id, `Expected ${fc.id} for ${snap.startingUrl}`);
    assert.equal(series.title, snap.title);
    assert.ok(series.chapters.length >= 1);

    const parsedCh = await parser.downloadChapter(series.chapters[0]);
    const xml = parsedCh.serialize('../styles/stylesheet.css', true);
    assert.ok(xml.includes('<p'), `Expected paragraph markup for ${fc.id}`);
  }

  // 2. Unificar (mixed-domain tabs starting from generic-html context):
  //    each chapter tab resolves its specialized parser instead of locking onto generic-html
  //    and extracts per-page metadata when extractPageMetadata is enabled (separate-books mode)
  for (const fc of fixtureCases) {
    const snap = SNAPSHOTS[fc.id];
    const chUrl = snap.chapters[0].url;
    const urlResolvedParser = resolveParserForChapterUrl(
      chUrl,
      genericHtmlParser,
      'auto',
      'https://tabs-anthology.local/'
    );
    const parsedTab = await urlResolvedParser.downloadChapter(
      { url: chUrl, displayTitle: snap.chapters[0].displayTitle },
      {
        parserId: 'auto',
        detectChapterParser: (doc, url) => parserRegistry.detect(doc, url, 'auto'),
        extractPageMetadata: true
      }
    );
    const effectiveParser = parsedTab.detectedParser || urlResolvedParser;
    assert.equal(effectiveParser.id, fc.id, `Unificar tab ${chUrl} should resolve ${fc.id}, got ${effectiveParser.id}`);
    assert.ok(parsedTab.pageMetadata, `Unificar separate-books should capture pageMetadata for ${fc.id}`);
    assert.ok(parsedTab.serialize('../styles/stylesheet.css', true).includes('<p'));
  }

  // 3. Lote mode: loading multiple distinct series URLs sequentially yields independent parsers, titles, covers & chapters
  const batchSeriesResults = [];
  for (const fc of fixtureCases) {
    const snap = SNAPSHOTS[fc.id];
    const loaded = await loadSeriesWithParser(snap.startingUrl);
    batchSeriesResults.push(loaded);
  }
  assert.deepEqual(
    batchSeriesResults.map((r) => r.parser.id),
    fixtureCases.map((f) => f.id)
  );
  assert.deepEqual(
    batchSeriesResults.map((r) => r.series.title),
    fixtureCases.map((f) => SNAPSHOTS[f.id].title)
  );
  assert.equal(batchSeriesResults[0].series.coverUrl, SNAPSHOTS['wp-lightnovel'].coverUrl);
  assert.equal(batchSeriesResults[1].series.coverUrl, SNAPSHOTS['madara-theme'].coverUrl);
});

test('extractCleanHeadingText inserts space on <br> and block children while keeping inline spans tight', () => {
  const doc = new DOMParser().parseFromString(
    `<html><body>
      <h1 id="block">Eloquent JavaScript<div style="font-size:70%">4th edition (2024)</div></h1>
      <h1 id="br">Chapter 1<br>The Beginning</h1>
      <h1 id="inline">Re<span>:</span>Zero <a class="headerlink" href="#top">#</a></h1>
    </body></html>`,
    'text/html'
  );
  assert.equal(extractCleanHeadingText(doc.getElementById('block')), 'Eloquent JavaScript 4th edition (2024)');
  assert.equal(extractCleanHeadingText(doc.getElementById('br')), 'Chapter 1 The Beginning');
  assert.equal(extractCleanHeadingText(doc.getElementById('inline')), 'Re:Zero');
});
