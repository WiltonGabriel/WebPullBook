import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import { mockFetchRoutes } from '../helpers/parser-snapshot.js';

import {
  computeUrlTemplate,
  detectHiddenChapterTab,
  detectNonLinkChapterRows,
  detectRepeatedChapterBoilerplate,
  discoverListCandidates,
  findSmartContentRoot,
  generateNumericUrlRange,
  inferChaptersFromNonLinkRowsAndSeed,
  inferChaptersFromSeed,
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isRelatedOrRecommendedContainer,
  isRelatedSeriesCardCluster,
  PageDomCache,
  parseRssAtomFeed,
  scoreUrlTemplateCoherence,
  verifyNextChapterCandidate
} from '../../src/core/parser-engine.js';
import { genericHtmlParser } from '../../src/parsers/generic-html.js';
import { shouldRetrySeriesSpaFallback } from '../../src/parsers/index.js';

let restoreDom;
let origFetch;

beforeEach(() => {
  restoreDom = installDomGlobals();
  origFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = origFetch;
  restoreDom();
});

function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}

test('computeUrlTemplate and scoreUrlTemplateCoherence group matching chapter URL templates cleanly', () => {
  const ch1 = computeUrlTemplate('https://books.example/series/alpha/chapter-1');
  const ch2 = computeUrlTemplate('https://books.example/series/alpha/chapter-42');
  const unrelated = computeUrlTemplate('https://books.example/author/john-doe');

  assert.equal(ch1.template, ch2.template);
  assert.notEqual(ch1.template, unrelated.template);
  assert.equal(ch1.hasNumericToken, true);

  const stats = scoreUrlTemplateCoherence([
    'https://books.example/series/alpha/chapter-1',
    'https://books.example/series/alpha/chapter-2',
    'https://books.example/series/alpha/chapter-3',
    'https://books.example/series/alpha/chapter-4'
  ]);
  assert.equal(stats.coherence, 1);
  assert.equal(stats.dirCoherence, 1);
});

test('isMenuLikeLinkCluster and detectHiddenChapterTab guard against navigation menus and collapsed tabs', () => {
  assert.equal(
    isMenuLikeLinkCluster([
      { url: 'https://site.example/', text: 'Home' },
      { url: 'https://site.example/login', text: 'Login' },
      { url: 'https://site.example/about', text: 'About' },
      { url: 'https://site.example/contact', text: 'Contact' }
    ]),
    true
  );

  const hiddenDoc = parseHtml(`
    <html><body>
      <div role="tablist">
        <button role="tab" aria-selected="true">Sinopse</button>
        <button role="tab" aria-selected="false">Capítulos (42)</button>
      </div>
    </body></html>
  `);
  const hint = detectHiddenChapterTab(hiddenDoc);
  assert.equal(hint?.label, 'Capítulos (42)');
});

test('discoverListCandidates handles <select>, JSON-LD ItemList, docs sidebar, and CTA auto-seed safely', () => {
  // 1. <select> chapter dropdown
  const selectDoc = parseHtml(`
    <html><body>
      <main>
        <h1>My Blog Guide</h1>
        <select id="chap-picker">
          <option value="">Select chapter</option>
          <option value="/guide/part-1">Part 1: Intro</option>
          <option value="/guide/part-2">Part 2: Setup</option>
          <option value="/guide/part-3">Part 3: Usage</option>
        </select>
      </main>
    </body></html>
  `);
  const selectRes = discoverListCandidates(selectDoc, 'https://docs.example/guide/');
  assert.equal(selectRes.confidence, 'high');
  assert.equal(selectRes.bestCandidate?.source, 'select');
  assert.equal(selectRes.bestCandidate?.chapters.length, 3);

  // 2. JSON-LD ItemList
  const ldDoc = parseHtml(`
    <html><head>
      <script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Lesson 1', url: 'https://learn.example/course/l1' },
          { '@type': 'ListItem', position: 2, name: 'Lesson 2', url: 'https://learn.example/course/l2' },
          { '@type': 'ListItem', position: 3, name: 'Lesson 3', url: 'https://learn.example/course/l3' }
        ]
      })}</script>
    </head><body><main><h1>Course</h1></main></body></html>
  `);
  const ldRes = discoverListCandidates(ldDoc, 'https://learn.example/course/');
  assert.equal(ldRes.bestCandidate?.source, 'jsonld');
  assert.equal(ldRes.bestCandidate?.chapters.length, 3);

  // 3. Docs sidebar matching path prefix vs unrelated Popular Novels sidebar
  const docsDoc = parseHtml(`
    <html><body>
      <aside class="docs-sidebar">
        <ul>
          <li><a href="/docs/getting-started">Getting Started</a></li>
          <li><a href="/docs/configuration">Configuration</a>
            <ul>
              <li><a href="/docs/presets">Presets</a></li>
              <li><a href="/docs/rules">Domain Rules</a></li>
            </ul>
          </li>
        </ul>
      </aside>
      <main><h1>Documentation</h1><p>Welcome to the guide.</p></main>
    </body></html>
  `);
  const docsRes = discoverListCandidates(docsDoc, 'https://proj.example/docs/intro');
  assert.equal(docsRes.bestCandidate?.source, 'sidebar-docs');
  assert.equal(docsRes.bestCandidate?.chapters.length, 4);

  const unrelatedSidebarDoc = parseHtml(`
    <html><body>
      <aside class="sidebar">
        <h3>Popular Novels</h3>
        <ul>
          <li><a href="/series/dragon-king">Dragon King</a></li>
          <li><a href="/series/star-mage">Star Mage</a></li>
          <li><a href="/series/iron-blade">Iron Blade</a></li>
        </ul>
      </aside>
      <main><h1>Silent Tale</h1><p>Short teaser.</p></main>
    </body></html>
  `);
  const guardedRes = discoverListCandidates(unrelatedSidebarDoc, 'https://novels.example/book/silent-tale');
  assert.equal(guardedRes.confidence, 'none', 'Must NOT hijack unrelated Popular Novels sidebar');

  // 4. Auto-seed from "Start Reading" CTA pointing into an <aside> chapter list
  const ctaDoc = parseHtml(`
    <html><body>
      <main>
        <h1>Hero Book</h1>
        <a class="btn-start" href="/read/hero/1">Start Reading</a>
      </main>
      <aside class="custom-drawer">
        <a href="/read/hero/1">Episode 1</a>
        <a href="/read/hero/2">Episode 2</a>
        <a href="/read/hero/3">Episode 3</a>
      </aside>
    </body></html>
  `);
  const ctaRes = discoverListCandidates(ctaDoc, 'https://web.example/hero');
  assert.equal(ctaRes.autoSeedUrl, 'https://web.example/read/hero/1');
  assert.equal(ctaRes.bestCandidate?.chapters.length, 3);
});

test('inferChaptersFromSeed supports 1-URL anchor walk and 2-URL LCA filtering in <aside>/mixed DOM', () => {
  const mixedDoc = parseHtml(`
    <html><body>
      <aside>
        <div class="widget">
          <a href="/tags/fantasy">Fantasy</a>
          <a href="/author/ana">Ana</a>
        </div>
        <div class="weird-grid">
          <div class="card"><a href="/story/nova/ch-1">Cap. 1 — Despertar</a></div>
          <div class="card"><a href="/story/nova/ch-2">Cap. 2 — Caminho</a></div>
          <div class="card"><a href="/story/nova/ch-3">Cap. 3 — Portal</a></div>
          <div class="promo"><a href="/other-story/promo-1">Other Promo</a></div>
        </div>
      </aside>
    </body></html>
  `);

  const oneSeed = inferChaptersFromSeed(
    mixedDoc,
    'https://indie.example/story/nova',
    'https://indie.example/story/nova/ch-1'
  );
  assert.equal(oneSeed.found, true);
  assert.equal(oneSeed.strategy, 'seed-anchor');
  assert.equal(oneSeed.chapters.length, 3);
  assert.deepEqual(
    oneSeed.chapters.map((c) => new URL(c.url).pathname),
    ['/story/nova/ch-1', '/story/nova/ch-2', '/story/nova/ch-3']
  );

  const lcaSeed = inferChaptersFromSeed(
    mixedDoc,
    'https://indie.example/story/nova',
    'https://indie.example/story/nova/ch-1',
    'https://indie.example/story/nova/ch-2'
  );
  assert.equal(lcaSeed.found, true);
  assert.equal(lcaSeed.strategy, 'seed-lca');
  assert.equal(lcaSeed.confidence, 'high');
  assert.equal(lcaSeed.chapters.length, 3);
});

test('generateNumericUrlRange validates strict single-number URL templates and preserves zero-padding', () => {
  const ok = generateNumericUrlRange(
    'https://serial.example/book/ch-001.html',
    'https://serial.example/book/ch-005.html'
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.chapters.length, 5);
  assert.equal(ok.chapters[0].url, 'https://serial.example/book/ch-001.html');
  assert.equal(ok.chapters[4].url, 'https://serial.example/book/ch-005.html');

  const mismatch = generateNumericUrlRange(
    'https://serial.example/book-1/ch-1',
    'https://serial.example/book-2/ch-5'
  );
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.reason, 'multiple_numbers_changed');
});

test('parseRssAtomFeed extracts ascending entries and enforces index path affinity guard', () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0">
      <channel>
        <title>Series Blog</title>
        <item>
          <title>Part 2: Rain</title>
          <link>https://blog.example/my-book/part-2</link>
        </item>
        <item>
          <title>Part 1: Thunder</title>
          <link>https://blog.example/my-book/part-1</link>
        </item>
      </channel>
    </rss>`;
  const matched = parseRssAtomFeed(rssXml, 'https://blog.example/feed.xml', 'https://blog.example/my-book/');
  assert.equal(matched.matchesCurrentPath, true);
  assert.deepEqual(
    matched.chapters.map((c) => c.displayTitle),
    ['Part 1: Thunder', 'Part 2: Rain']
  );

  const mismatch = parseRssAtomFeed(rssXml, 'https://blog.example/feed.xml', 'https://blog.example/other-book/');
  assert.equal(mismatch.matchesCurrentPath, false);
});

test('verifyNextChapterCandidate checks prose, reciprocal prev link, and returns excerpt + caches DOM', async () => {
  const ch1Url = 'https://read.example/book/1';
  const ch2Url = 'https://read.example/book/2';
  const ch3Url = 'https://read.example/book/3';

  const doc1 = parseHtml(`
    <html><body>
      <main>
        <h1>Chapter 1</h1>
        <article><p>${'Opening prose sentence with real story content. '.repeat(6)}</p></article>
        <a class="next-btn" href="${ch2Url}">Next: Awakening →</a>
      </main>
    </body></html>
  `);

  mockFetchRoutes({
    [ch2Url]: `
      <html><body>
        <main>
          <h1>Chapter 2 — Awakening</h1>
          <article><p>${'Second chapter continues directly from the cliffhanger in clear narrative prose. '.repeat(5)}</p></article>
          <a class="prev-btn" href="${ch1Url}">← Prev</a>
          <a class="next-btn" href="${ch3Url}">Next: Dawn →</a>
        </main>
      </body></html>
    `
  });

  const cache = new PageDomCache();
  const verif = await verifyNextChapterCandidate(
    doc1,
    ch1Url,
    { url: ch2Url, label: 'Next: Awakening →', selector: 'a.next-btn', viaExplicit: false },
    { pageDomCache: cache }
  );

  assert.equal(verif.verified, true);
  assert.equal(verif.nextTitle, 'Chapter 2 — Awakening');
  assert.equal(verif.hasReciprocalPrev, true);
  assert.equal(verif.hasNextNext, true);
  assert.ok(verif.excerpt.length >= 80);
  assert.ok(cache.get(ch2Url), 'Verified Next hop must warm PageDomCache');
});

test('findSmartContentRoot rejects link-heavy .entry-content decoy and safely merges sibling prose divs', () => {
  const doc = parseHtml(`
    <html><body>
      <div class="entry-content">
        <a href="/c1">Ch 1</a> <a href="/c2">Ch 2</a> <a href="/c3">Ch 3</a>
      </div>
      <section class="reader-wrap">
        <div class="prose-block">First clean paragraph block with full sentences, commas, and narrative pacing that clearly reads as story prose.</div>
        <div class="prose-block">Second clean paragraph block immediately following the first, keeping the exact same clean prose style without links.</div>
        <div class="author-note">Please donate on Patreon if you liked this! Thanks everyone!</div>
      </section>
    </body></html>
  `);

  const root = findSmartContentRoot(doc, { allowSiblingMerge: true });
  assert.equal(root?.className, 'wpb-merged-prose');
  assert.match(root.textContent, /First clean paragraph/);
  assert.match(root.textContent, /Second clean paragraph/);
  assert.doesNotMatch(root.textContent, /Patreon/);
});

test('GenericHtmlParser supports strict manual mode, smartConfirmNext gating, and smartDiagnostics', async () => {
  const ch1Url = 'https://novel.example/story/c1';
  const ch2Url = 'https://novel.example/story/c2';

  mockFetchRoutes({
    [ch1Url]: `
      <html><body>
        <h1>Chapter 1</h1>
        <article><p>${'Long readable story paragraph for chapter one test. '.repeat(6)}</p></article>
        <a rel="next" href="${ch2Url}">Next Chapter</a>
      </body></html>
    `,
    [ch2Url]: `
      <html><body>
        <h1>Chapter 2</h1>
        <article><p>${'Long readable story paragraph for chapter two test. '.repeat(6)}</p></article>
        <a rel="prev" href="${ch1Url}">Previous Chapter</a>
      </body></html>
    `
  });

  // Strict manual mode returns 0 chapters without manual selectors/seed
  const manualRes = await genericHtmlParser.loadSeries(ch1Url, { extractionMode: 'manual' });
  assert.equal(manualRes.chapters.length, 0);
  assert.equal(manualRes.smartDiagnostics.reason, 'manual_mode_awaiting_input');

  // smartConfirmNext: true stops after 1-hop verification and populates nextCandidate
  const confirmRes = await genericHtmlParser.loadSeries(ch1Url, {
    extractionMode: 'auto',
    smartConfirmNext: true
  });
  assert.equal(confirmRes.chapters.length, 1);
  assert.equal(confirmRes.smartDiagnostics.reason, 'next_link_confirmation');
  assert.equal(confirmRes.smartDiagnostics.nextCandidate.verified, true);
  assert.equal(confirmRes.smartDiagnostics.nextCandidate.nextUrl, ch2Url);

  // _confirmedNextCrawl: true proceeds with crawling
  const crawledRes = await genericHtmlParser.loadSeries(ch1Url, {
    extractionMode: 'auto',
    smartConfirmNext: true,
    _confirmedNextCrawl: true
  });
  assert.equal(crawledRes.chapters.length, 2);
});

test('Smart Extractor rejects genre/tag badge clusters and query-param taxonomy links', () => {
  // Neutral container (no .genres class) with clean slug URLs + query-param genre links
  const seriesDoc = parseHtml(`
    <html><body>
      <main>
        <h1>Criando Vilões da Maneira Correta</h1>
        <div class="flex flex-wrap gap-2">
          <a href="/series?genre=acao">Ação</a>
          <a href="/series?genre=aventura">Aventura</a>
          <a href="/series?genre=comedia">Comédia</a>
          <a href="/series?genre=fantasia">Fantasia</a>
          <a href="/series?genre=drama">Drama</a>
          <a href="/series?genre=romance">Romance</a>
          <a href="/series?genre=magia">Magia</a>
          <a href="/series?genre=demonios">Demônios</a>
        </div>
        <div class="pill-strip">
          <a href="/explorar/acao">Ação</a>
          <a href="/explorar/aventura">Aventura</a>
          <a href="/explorar/comedia">Comédia</a>
          <a href="/explorar/fantasia">Fantasia</a>
          <a href="/explorar/drama">Drama</a>
          <a href="/explorar/romance">Romance</a>
          <a href="/explorar/magia">Magia</a>
          <a href="/explorar/demonios">Demônios</a>
        </div>
      </main>
      <script type="module" src="/assets/app.js"></script>
    </body></html>
  `);

  const discovery = discoverListCandidates(seriesDoc, 'https://scans.example/series/criando-viloes');
  assert.equal(discovery.confidence, 'none');
  assert.equal(discovery.bestCandidate, null);
  assert.equal(discovery.candidates.length, 0);

  assert.equal(
    isGenreOrTagCluster([
      { url: 'https://scans.example/t/acao', text: 'Ação' },
      { url: 'https://scans.example/t/fantasia', text: 'Fantasia' },
      { url: 'https://scans.example/t/drama', text: 'Drama' }
    ]),
    true
  );

  // Real numbered chapters must NOT be rejected even if words overlap
  assert.equal(
    isGenreOrTagCluster([
      { url: 'https://scans.example/read/1', text: 'Capítulo 1: Ação e Drama' },
      { url: 'https://scans.example/read/2', text: 'Capítulo 2: Fantasia' }
    ]),
    false
  );
});

test('Smart Extractor rejects <select> genre filter dropdowns and downgrades zero-signal DOM lists', () => {
  const selectGenreDoc = parseHtml(`
    <html><body>
      <main>
        <select id="genre-filter">
          <option value="/obras/acao">Ação</option>
          <option value="/obras/fantasia">Fantasia</option>
          <option value="/obras/romance">Romance</option>
          <option value="/obras/drama">Drama</option>
        </select>
      </main>
    </body></html>
  `);
  const selectRes = discoverListCandidates(selectGenreDoc, 'https://scans.example/series/alpha');
  assert.equal(selectRes.bestCandidate, null);

  // Zero-signal non-explicit list of multi-word non-genre titles must not claim high confidence
  const zeroSignalDoc = parseHtml(`
    <html><body>
      <main>
        <ul class="arc-links">
          <li><a href="/stories/alpha/crimson-dawn-awakens">The Crimson Dawn Awakens Today</a></li>
          <li><a href="/stories/alpha/silver-crown-falls">Where the Silver Crown Falls Apart</a></li>
          <li><a href="/stories/alpha/hollow-mountain-echo">Echoes Across the Hollow Mountain</a></li>
        </ul>
      </main>
    </body></html>
  `);
  const zeroRes = discoverListCandidates(zeroSignalDoc, 'https://stories.example/alpha');
  assert.equal(zeroRes.bestCandidate?.chapters.length, 3);
  assert.equal(zeroRes.confidence, 'ambiguous');
  assert.equal(zeroRes.reason, 'no_chapter_signals');
});

test('shouldRetrySeriesSpaFallback triggers on short series landing pages with scripts', () => {
  const shortSeriesDoc = parseHtml(`
    <html><body>
      <main><h1>Obra</h1><p>Uma sinopse curta com pouco texto antes da lista carregar.</p></main>
      <script type="module" src="/assets/bundle.js"></script>
    </body></html>
  `);
  assert.equal(
    shouldRetrySeriesSpaFallback(
      {
        chapters: [{ url: 'https://scans.example/series/obra-123' }],
        smartDiagnostics: { usedStrategy: 'single-page', proseChars: 180, hiddenTabHint: null }
      },
      shortSeriesDoc,
      'https://scans.example/series/obra-123'
    ),
    true
  );

  // Long static article should NOT needlessly re-render in a tab
  assert.equal(
    shouldRetrySeriesSpaFallback(
      {
        chapters: [{ url: 'https://blog.example/2026/long-essay' }],
        smartDiagnostics: { usedStrategy: 'single-page', proseChars: 4200, hiddenTabHint: null }
      },
      shortSeriesDoc,
      'https://blog.example/2026/long-essay'
    ),
    false
  );
});

test('Smart Extractor detects JS non-link chapter rows, refuses single-page index fallback, and reconstructs full list from seed URL', async () => {
  const indexUrl = 'https://scans.example/series/criando-viloes-1794350583829';
  const rowsHtml = Array.from({ length: 20 }, (_, i) => {
    const n = 20 - i;
    return `<div class="chap-row" role="button"><span>CAP. ${n}</span><span class="ago">há 2 d</span></div>`;
  }).join('\n');

  const spaSeriesHtml = `
    <html><head><title>Criando Vilões</title></head><body>
      <main>
        <h1>Criando Vilões da Maneira Correta</h1>
        <p>${'Eu, um escravo corporativo, acabei possuindo o corpo de um nobre dentro de um jogo. '.repeat(3)}</p>
        <div class="genre-chips">
          <a href="/series?genre=acao">Ação</a>
          <a href="/series?genre=aventura">Aventura</a>
          <a href="/series?genre=fantasia">Fantasia</a>
        </div>
        <a href="/reader/criando-viloes/cap-1">Começar a ler 20 CAPÍTULOS TE ESPERAM</a>
        <div role="tablist">
          <button role="tab" aria-selected="true">Capítulos 20</button>
          <button role="tab">Reviews 3</button>
        </div>
        <div class="chapters-grid">${rowsHtml}</div>
      </main>
    </body></html>
  `;

  const doc = parseHtml(spaSeriesHtml);
  const nonLink = detectNonLinkChapterRows(doc);
  assert.equal(nonLink.found, true);
  assert.equal(nonLink.count, 20);
  assert.equal(nonLink.minNum, 1);
  assert.equal(nonLink.maxNum, 20);
  assert.equal(nonLink.rows[0].title, 'CAP. 1');

  // With "Começar a ler" CTA present, auto-combines CTA URL + JS rows into all 20 chapters
  mockFetchRoutes({ [indexUrl]: spaSeriesHtml });
  const loadedWithCta = await genericHtmlParser.loadSeries(indexUrl, { extractionMode: 'auto' });
  assert.equal(loadedWithCta.chapters.length, 20);
  assert.equal(loadedWithCta.smartDiagnostics.reason, 'nonlink_rows_auto_seed');

  // Without a CTA link, must NEVER return the index page as Chapter 1!
  const noCtaHtml = spaSeriesHtml.replace(/<a href="\/reader\/criando-viloes\/cap-1">[^<]*<\/a>/, '');
  mockFetchRoutes({ [indexUrl]: noCtaHtml });
  const loadedWithoutSeed = await genericHtmlParser.loadSeries(indexUrl, { extractionMode: 'auto' });
  assert.equal(loadedWithoutSeed.chapters.length, 0);
  assert.equal(loadedWithoutSeed.smartDiagnostics.reason, 'js_chapter_rows_need_seed');
  assert.equal(loadedWithoutSeed.smartDiagnostics.nonLinkRows?.count, 20);

  // Supplying the 1st-chapter URL ignores series ID 1794350583829 and builds chapters 1..20
  const seedUrl = 'https://scans.example/series/criando-viloes-1794350583829/capitulo-1';
  const inferred = inferChaptersFromNonLinkRowsAndSeed(doc, seedUrl);
  assert.equal(inferred.found, true);
  assert.equal(inferred.strategy, 'nonlink-rows-seed');
  assert.equal(inferred.chapters.length, 20);
  assert.equal(inferred.chapters[0].url, 'https://scans.example/series/criando-viloes-1794350583829/capitulo-1');
  assert.equal(inferred.chapters[19].url, 'https://scans.example/series/criando-viloes-1794350583829/capitulo-20');
  assert.equal(inferred.chapters[19].displayTitle, 'CAP. 20');

  // Virtualized DOM window showing only CAP. 20..CAP. 15 expands 1..20 from 1st-chapter URL
  const partialRowsHtml = Array.from({ length: 6 }, (_, i) => {
    const n = 20 - i;
    return `<div class="chap-row" role="button"><span>CAP. ${n}</span></div>`;
  }).join('\n');
  const partialDoc = parseHtml(`<html><body><main><div class="chapters-grid">${partialRowsHtml}</div></main></body></html>`);
  const virtualized = inferChaptersFromNonLinkRowsAndSeed(partialDoc, seedUrl);
  assert.equal(virtualized.found, true);
  assert.equal(virtualized.chapters.length, 20);
  assert.equal(virtualized.chapters[0].displayTitle, 'Capítulo 1');
  assert.equal(virtualized.chapters[19].displayTitle, 'CAP. 20');
});

test('Smart Extractor rejects Chakra/Emotion related-series cards and auto-builds 1..274 from CTA seed + JS rows', async () => {
  const indexUrl = 'https://lycan.example/series/criando-viloes-1794350583829';
  const rowsHtml = Array.from({ length: 100 }, (_, i) => {
    const n = 274 - i;
    return `<div class="css-100wlnv"><span data-cap-toggle="${n}" class="css-sw2i4p"></span><button class="css-pu6mo7"><div class="css-plmozo"><p class="css-1l28nib">CAP. ${n}</p></div><div class="css-13w11b9"><time class="css-zaeb5v">há 2 d</time></div></button></div>`;
  }).join('\n');

  const relatedCards = [
    ['/series/outra-obra-1', 'Minha Namorada Voltou como um Dragão NOVEL · Ação'],
    ['/series/outra-obra-2', 'O Jogador que Retorna Após Dez Mil Anos MANHWA · Ação'],
    ['/series/outra-obra-3', 'Eu Selarei os Céus MANHUA · Ação'],
    ['/series/outra-obra-4', 'O Canal da Rei Demônio MANHWA · Aventura'],
    ['/series/outra-obra-5', 'Destinado a ser amado por vilas NOVEL · Ação'],
    ['/series/outra-obra-6', 'O Mago Supremo das Barreiras Exilado MANHWA · Ação']
  ]
    .map(
      ([href, label]) =>
        `<a href="${href}" style="display:block"><div class="css-jwg0v8"><img alt="" src="https://cdn.example/cover.jpg"><span>${label}</span></div></a>`
    )
    .join('\n');

  const buildPageHtml = ({ includeCta = true } = {}) => `
    <html><head><title>Criando Vilões da Maneira Correta</title></head><body>
      <article class="css-1c8w6l3">
        <section aria-label="Criando Vilões" class="css-goztrh">
          <h1>Criando Vilões da Maneira Correta</h1>
          <div role="list" aria-label="Gêneros da obra" class="css-13ic0wv">
            <a href="/series?genre=action"><span itemprop="genre">Ação</span></a>
            <a href="/series?genre=fantasy"><span itemprop="genre">Fantasia</span></a>
          </div>
          ${includeCta ? `<div role="navigation" aria-label="Ações da obra"><a class="css-1gymkhw" href="/series/criando-viloes-1794350583829/1"><span>▶</span><span>Começar a ler</span><span>274 capítulos te esperam</span></a></div>` : ''}
        </section>
        <div id="painel-capitulos" role="tabpanel" class="css-13o7eu2">
          <div class="css-1c7ad39">
            <div class="css-0">${rowsHtml}</div>
          </div>
        </div>
        <section aria-label="Leia também" class="css-1cx5amh">
          <div class="css-clo31g">
            <div class="css-31l7gp"><p>se você curtiu</p><h2 class="chakra-heading">Leia também</h2></div>
            <a href="/series">catálogo →</a>
          </div>
          <div class="css-1mstjxj">${relatedCards}</div>
        </section>
      </article>
    </body></html>
  `;

  const withCtaDoc = parseHtml(buildPageHtml({ includeCta: true }));
  const relatedGrid = withCtaDoc.querySelector('.css-1mstjxj');
  assert.equal(isRelatedOrRecommendedContainer(relatedGrid), true);
  assert.equal(isRelatedOrRecommendedContainer(withCtaDoc.querySelector('#painel-capitulos')), false);

  const cardLinks = Array.from(relatedGrid.querySelectorAll('a[href]')).map((el) => ({
    url: `https://lycan.example${el.getAttribute('href')}`,
    text: el.textContent.trim(),
    el
  }));
  assert.equal(isRelatedSeriesCardCluster(cardLinks, indexUrl), true);

  const nonLink = detectNonLinkChapterRows(withCtaDoc);
  assert.equal(nonLink.found, true);
  assert.equal(nonLink.count, 100);
  assert.equal(nonLink.minNum, 175);
  assert.equal(nonLink.maxNum, 274);

  // With CTA link ("▶ Começar a ler"), GenericHtmlParser auto-builds all 274 chapters and never touches "Leia também"
  mockFetchRoutes({ [indexUrl]: buildPageHtml({ includeCta: true }) });
  const loadedAuto = await genericHtmlParser.loadSeries(indexUrl, { extractionMode: 'auto' });
  assert.equal(loadedAuto.chapters.length, 274);
  assert.equal(loadedAuto.smartDiagnostics.usedStrategy, 'nonlink-rows-auto-seed');
  assert.equal(loadedAuto.smartDiagnostics.autoSeedUrl, 'https://lycan.example/series/criando-viloes-1794350583829/1');
  assert.equal(loadedAuto.chapters[0].url, 'https://lycan.example/series/criando-viloes-1794350583829/1');
  assert.equal(loadedAuto.chapters[273].url, 'https://lycan.example/series/criando-viloes-1794350583829/274');
  assert.equal(loadedAuto.chapters[273].displayTitle, 'CAP. 274');

  // Even WITHOUT any CTA link, it must return 0 chapters (NEVER return the 6 "Leia também" cards!)
  mockFetchRoutes({ [indexUrl]: buildPageHtml({ includeCta: false }) });
  const loadedNoCta = await genericHtmlParser.loadSeries(indexUrl, { extractionMode: 'auto' });
  assert.equal(loadedNoCta.chapters.length, 0);
  assert.equal(loadedNoCta.smartDiagnostics.reason, 'js_chapter_rows_need_seed');
  assert.equal(loadedNoCta.smartDiagnostics.nonLinkRows?.count, 100);
});

test('detectRepeatedChapterBoilerplate detects repeated header/footer notices across chapters while ignoring headings and configured filters', () => {
  const mkChap = (title, bodyExtra = '') => [
    { textContent: title },
    { textContent: 'Leia mais lançamentos exclusivos no portal oficial da tradução.' },
    { textContent: `Parágrafo único deste capítulo com conteúdo narrativo real. ${bodyExtra}` },
    { textContent: `Segundo parágrafo exclusivo desta cena específica para dar volume. ${bodyExtra}` },
    { textContent: 'Traduzido por Equipe Exemplo • Apoie os tradutores no Discord.' }
  ];

  const hits = detectRepeatedChapterBoilerplate([
    mkChap('Capítulo 1', 'Detalhe A'),
    mkChap('Capítulo 2', 'Detalhe B')
  ]);
  assert.deepEqual(
    hits.map((h) => ({ text: h.text, position: h.position })),
    [
      { text: 'Leia mais lançamentos exclusivos no portal oficial da tradução.', position: 'start' },
      { text: 'Traduzido por Equipe Exemplo • Apoie os tradutores no Discord.', position: 'end' }
    ]
  );

  const filteredHits = detectRepeatedChapterBoilerplate(
    [mkChap('Capítulo 1', 'Detalhe A'), mkChap('Capítulo 2', 'Detalhe B')],
    { existingPatterns: 'Leia mais lançamentos exclusivos no portal oficial da tradução.' }
  );
  assert.equal(filteredHits.length, 1);
  assert.equal(filteredHits[0].position, 'end');
});

test('findSmartContentRoot extracts legacy table-cell prose and direct-body books without stopping at inner quote boxes', () => {
  const tableEssayHtml = `
    <html><body>
      <table><tr>
        <td width="100"><a href="/home">Home</a></td>
        <td width="435">
          <table><tr><td id="essay-cell">
            <font face="verdana">
              First long paragraph of an essay written inside classic HTML tables, with enough sentences, commas, and narrative structure to pass prose scoring.<br><br>
              Second substantial paragraph continuing the technical discussion across break tags instead of paragraph elements, just like classic essays.<br><br>
              Third closing paragraph with clear punctuation, multiple clauses, and plenty of readable characters for extraction.
            </font>
          </td></tr></table>
        </td>
      </tr></table>
    </body></html>`;
  const tableRoot = findSmartContentRoot(parseHtml(tableEssayHtml));
  assert.equal(tableRoot?.id, 'essay-cell');

  const bodyProse = 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. '.repeat(12);
  const gutenbergLikeHtml = `
    <html><body>
      <header class="pg-boilerplate"><p>Project Gutenberg Header Boilerplate</p></header>
      <p>${bodyProse}</p>
      <div class="blockquot"><p>A short quoted letter inside the novel that must not steal focus from the main book body.</p></div>
      <p>${bodyProse}</p>
      <footer class="pg-boilerplate"><p>End of Project Gutenberg</p></footer>
    </body></html>`;
  const bodyRoot = findSmartContentRoot(parseHtml(gutenbergLikeHtml));
  assert.ok(bodyRoot);
  assert.doesNotMatch(bodyRoot.textContent, /Project Gutenberg Header Boilerplate/);
  assert.match(bodyRoot.textContent, /It is a truth universally acknowledged/);
  assert.match(bodyRoot.textContent, /short quoted letter/);
});

test('findSmartContentRoot scores div-paragraph readers and #_imageList comic containers', () => {
  const divReaderHtml = `
    <html><body>
      <main>
        <article>
          <h1>Chapter 1: The Awakening</h1>
          <div id="chapter-body">
            <div id="paragraph-0" role="button"><span>The night air carried the faint scent of rain, dust, and distant pine across the quiet courtyard.</span></div>
            <div id="paragraph-1" role="button"><span>He adjusted the worn lantern on his belt, listening carefully to the wind moving through the rafters.</span></div>
            <div id="paragraph-2" role="button"><span>No footsteps echoed from the outer wall, yet the bells in the watchtower began to ring softly.</span></div>
            <div id="paragraph-3" role="button"><span>Smiling faintly, he opened the heavy wooden door and stepped calmly into the silver mist.</span></div>
          </div>
        </article>
      </main>
    </body></html>`;
  const divRoot = findSmartContentRoot(parseHtml(divReaderHtml));
  assert.equal(divRoot?.id, 'chapter-body');

  const webtoonHtml = `
    <html><body>
      <div id="_imageList" class="viewer_img _img_viewer_area">
        <img src="https://cdn.example.com/1.jpg" data-url="https://cdn.example.com/1.jpg">
        <img src="https://cdn.example.com/bg_transparency.png" data-url="https://cdn.example.com/2.jpg">
        <img src="https://cdn.example.com/bg_transparency.png" data-url="https://cdn.example.com/3.jpg">
      </div>
    </body></html>`;
  const comicRoot = findSmartContentRoot(parseHtml(webtoonHtml));
  assert.equal(comicRoot?.id, '_imageList');
});

test('discoverListCandidates handles CJK chapter rows, Blogger h1 dividers, and large numeric ranges', () => {
  const cjkHtml = `
    <html><body><main>
      <div class="p-eplist">
        <div class="p-eplist__sublist"><a href="/n9584gd/1/">０話　無限ガチャ</a></div>
        <div class="p-eplist__sublist"><a href="/n9584gd/2/">１話　旅立ち</a></div>
        <div class="p-eplist__sublist"><a href="/n9584gd/3/">２話　再会</a></div>
      </div>
    </main></body></html>`;
  const cjkDisc = discoverListCandidates(parseHtml(cjkHtml), 'https://example.jp/n9584gd/');
  assert.equal(cjkDisc.bestCandidate?.chapters.length, 3);
  assert.equal(cjkDisc.confidence, 'high');

  const bloggerHtml = `
    <html><body><main>
      <div class="post-body entry-content">
        <h1>Chapter 0: Arc One</h1>
        <h2><a href="https://blog.example.com/2021/01/ig-c0e0-1.html">Ep 0 Part 1</a></h2>
        <h2><a href="https://blog.example.com/2021/01/ig-c0e0-2.html">Ep 0 Part 2</a></h2>
        <h2><a href="https://blog.example.com/2021/01/ig-c0e1-1.html">Ep 1 Part 1</a></h2>
        <h1>Chapter 1: Arc Two</h1>
        <h2><a href="https://blog.example.com/2021/02/ig-c1e1.html">Ep 1</a></h2>
        <h2><a href="https://blog.example.com/2021/02/ig-c1e2.html">Ep 2</a></h2>
      </div>
    </main></body></html>`;
  const tplA = computeUrlTemplate('https://blog.example.com/2021/01/ig-c0e0-1.html').template;
  const tplB = computeUrlTemplate('https://blog.example.com/2021/01/ig-c0e1-1.html').template;
  assert.equal(tplA, tplB);
  const bloggerDisc = discoverListCandidates(parseHtml(bloggerHtml), 'https://blog.example.com/p/list.html');
  assert.equal(bloggerDisc.bestCandidate?.chapters.length, 5);

  const ranged = generateNumericUrlRange('https://example.com/novel/chapter-1', 'https://example.com/novel/chapter-744');
  assert.equal(ranged.valid, true);
  assert.equal(ranged.count, 744);
});

test('extractLinkTextAndDate strips trailing relative timestamps without touching real title words', async () => {
  const { extractLinkTextAndDate } = await import('../../src/core/smart/url-heuristics.js');
  const makeLink = (txt) => parseHtml(`<a href="/ch-1">${txt}</a>`).querySelector('a');

  const r1 = extractLinkTextAndDate(makeLink('Chapter 1: Awakening Read 3w ago'));
  assert.equal(r1.text, 'Chapter 1: Awakening');
  assert.equal(r1.dateText, '3w ago');

  const r2 = extractLinkTextAndDate(makeLink('Capítulo 2 Leia 5 meses atrás'));
  assert.equal(r2.text, 'Capítulo 2');
  assert.equal(r2.dateText, '5 meses atrás');

  const r3 = extractLinkTextAndDate(makeLink('Chapter 3 3w ago'));
  assert.equal(r3.text, 'Chapter 3');
  assert.equal(r3.dateText, '3w ago');

  const r4 = extractLinkTextAndDate(makeLink('Chapter 1: Read the Signs'));
  assert.equal(r4.text, 'Chapter 1: Read the Signs');
  assert.equal(r4.dateText, '');

  // Secondary /pdf/ action links inside chapter rows must be ignored by Smart Extractor
  const mixedListDoc = parseHtml(`<!doctype html><html><body><main>
    <ul class="chapters">
      <li><a href="/ch-1">Chapter 1: One</a> <a href="/pdf/ch-1">PDF</a></li>
      <li><a href="/ch-2">Chapter 2: Two</a> <a href="/pdf/ch-2">PDF</a></li>
      <li><a href="/ch-3">Chapter 3: Three</a> <a href="/pdf/ch-3">PDF</a></li>
    </ul>
  </main></body></html>`);
  const disc = discoverListCandidates(mixedListDoc, 'https://novel.example/book/');
  assert.equal(disc.bestCandidate?.chapters.length, 3);
  assert.ok(disc.bestCandidate.chapters.every((c) => !c.url.includes('/pdf/')));
});
