import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  SNAPSHOTS,
  assertParserSnapshot,
  mockFetchRoutes,
  readFixture
} from '../helpers/parser-snapshot.js';
import { loadSeriesWithParser, parserRegistry } from '../../src/parsers/index.js';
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

test('Regression snapshot: generic-html multi-page pagination + Readability prose extraction', async () => {
  const expected = SNAPSHOTS['generic-html'];
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('generic-index-p1.html'),
    'https://blog.example.org/observatory/page-2': readFixture('generic-index-p2.html'),
    [expected.chapters[0].url]: readFixture('generic-chapter.html')
  });

  const { parser, series } = await loadSeriesWithParser(expected.startingUrl);
  assertParserSnapshot(expected, { parser, series });

  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true);
  assert.match(chXhtml, /barometer dropped three millibars/);
  assert.doesNotMatch(chXhtml, /Next Chapter/);
});

test('GenericHtmlParser + BaseParser handle modern SSR index & chapter semantics without site-specific adapters', async () => {
  const indexHtml = readFixture('novelmania-index.html');
  const chapterHtml = readFixture('novelmania-chapter.html');
  const mirrorIndexUrl = 'https://mirror-example.invalid/novels/cronicas-da-nevoa';
  const mirrorChapterUrl = 'https://mirror-example.invalid/novels/cronicas-da-nevoa/capitulos/volume-1-prologo';

  mockFetchRoutes({
    [mirrorIndexUrl]: indexHtml,
    [mirrorChapterUrl]: chapterHtml
  });

  const { parser, series } = await loadSeriesWithParser(mirrorIndexUrl, { parserId: 'generic-html' });
  assert.equal(parser.id, 'generic-html');
  assert.equal(series.title, 'Crônicas da Névoa');
  assert.equal(series.author, 'L. Vasconcelos');
  assert.equal(series.status, 'Ativo');
  assert.deepEqual(series.genres, ['Ação', 'Fantasia', 'Sci-fi']);
  assert.match(series.synopsis, /Na fronteira coberta por névoa/);
  assert.equal(series.coverUrl, 'https://assets.novelmania.com.br/uploads/novel/cover/99/hero_nevoa.jpg');
  assert.equal(series.chapters.length, 3);
  assert.deepEqual(
    series.chapters.map((c) => ({ title: c.displayTitle, dateText: c.dateText })),
    [
      { title: 'Prólogo: Sinais na Névoa', dateText: '2026-01-10' },
      { title: 'Capítulo 1: Primeira Guarda', dateText: '2026-01-12' },
      { title: 'Capítulo 1: Além da Muralha', dateText: '2026-01-20' }
    ]
  );

  const chapterData = await genericHtmlParser.downloadChapter(series.chapters[0]);
  assert.equal(chapterData.chapterTitle, 'Prólogo: Sinais na Névoa');
  const chXml = chapterData.serialize('../styles/stylesheet.css', true);
  assert.match(chXml, /Sinal detectado/);
  assert.match(chXml, /O rádio estalou enquanto a neblina avançava/);
});

test('GenericHtmlParser infers ancestor volume headings, applies Innermost Node Wins, and suggests usable CSS selectors', async () => {
  const indexHtml = readFixture('novelmania-index.html');
  const chapterHtml = `
    <html><body>
      <main id="page-shell">
        <div class="outer-wrapper">
          <div class="meta-bar">Author note sidebar banner text with links <a href="/a">A</a><a href="/b">B</a></div>
          <div class="story-prose">
            <p>First long narrative paragraph with commas, pauses, and dialogue inside the inner prose block.</p>
            <p>Second detailed paragraph expanding the world, atmosphere, and tension across the quiet night.</p>
            <p>Third paragraph concluding the scene gracefully cleanly.</p>
            <div class="author-note">Translator chatter to exclude</div>
          </div>
        </div>
      </main>
    </body></html>`;

  const indexDoc = new DOMParser().parseFromString(indexHtml, 'text/html');
  const chapterDoc = new DOMParser().parseFromString(chapterHtml, 'text/html');
  const indexUrl = 'https://mirror-example.invalid/novels/cronicas-da-nevoa';

  // Innermost Node Wins chooses .story-prose rather than .outer-wrapper
  const root = genericHtmlParser.findChapterContentRoot(chapterDoc);
  assert.match(root.className, /\bstory-prose\b/);

  // Heuristic selector scanner generates working selectors for both list and content
  const suggestion = genericHtmlParser.suggestSelectors({ indexDoc, chapterDoc, targetUrl: indexUrl });
  assert.ok(suggestion.listSelector);
  assert.equal(suggestion.listCount, 3);
  assert.equal(suggestion.contentSelector, 'div.story-prose');
  assert.match(suggestion.excludeSelector, /\.author-note/);

  // Feed suggested selectors directly into loadSeriesWithParser + downloadChapter
  mockFetchRoutes({
    [indexUrl]: indexHtml,
    'https://mirror-example.invalid/novels/cronicas-da-nevoa/capitulos/volume-1-prologo': chapterHtml
  });

  const autoNodes = genericHtmlParser.collectChapterNodes(indexDoc, indexUrl);
  assert.deepEqual(
    autoNodes.map((c) => c.volume),
    ['Volume 01', 'Volume 01', 'Volume 02']
  );

  const { series } = await loadSeriesWithParser(indexUrl, {
    parserId: 'generic-html',
    customListSelector: suggestion.listSelector
  });
  assert.equal(series.chapters.length, 3);

  const parsed = await genericHtmlParser.downloadChapter(series.chapters[0], {
    customContentSelector: suggestion.contentSelector,
    customExcludeSelector: suggestion.excludeSelector
  });
  const xml = parsed.serialize('../styles/stylesheet.css', true);
  assert.match(xml, /First long narrative paragraph/);
  assert.doesNotMatch(xml, /Translator chatter to exclude/);
});

test('Universal Smart Extractor crawls sequential Next Chapter links and beats weak accidental ties', async () => {
  // Weak accidental .spe span without .eplister or .epcontent must not hijack generic extractor
  const genericPageDoc = new DOMParser().parseFromString(
    '<html><body><div class="spe"><span>Status: Ongoing</span></div><main><h1>Serial</h1><ul><li><a href="https://blog.example.org/p1">Cap 1</a></li><li><a href="https://blog.example.org/p2">Cap 2</a></li></ul></main></body></html>',
    'text/html'
  );
  const picked = parserRegistry.detect(genericPageDoc, 'https://blog.example.org/serial');
  assert.equal(picked.id, 'generic-html');
  assert.equal(picked.name, 'Universal Smart Extractor');

  const ch1 = `<html><head><title>Chapter 1</title></head><body><main><h1>Chapter 1: Dawn</h1><article><p>${'A quiet morning breeze drifted over the valley as the caravan prepared to depart before noon. '.repeat(4)}</p></article><div class="chapter-nav"><a href="/ch/2">Próximo Capítulo</a></div></main></body></html>`;
  const ch2 = `<html><head><title>Chapter 2</title></head><body><main><h1>Chapter 2: Road</h1><article><p>${'The stone highway climbed steadily toward the northern ridge while lanterns swayed in the dusk. '.repeat(4)}</p></article><div class="chapter-nav"><a href="/ch/3" rel="next">Next Chapter</a></div></main></body></html>`;
  const ch3 = `<html><head><title>Chapter 3</title></head><body><main><h1>Chapter 3: Gate</h1><article><p>${'Beyond the iron gate lay the sunken library, silent for centuries beneath the roots. '.repeat(4)}</p></article><div class="chapter-nav"><a href="/ch/2">Anterior</a></div></main></body></html>`;

  mockFetchRoutes({
    'https://serial.example.org/ch/1': ch1,
    'https://serial.example.org/ch/2': ch2,
    'https://serial.example.org/ch/3': ch3
  });

  const { parser, series } = await loadSeriesWithParser('https://serial.example.org/ch/1');
  assert.equal(parser.id, 'generic-html');
  assert.equal(series.chapters.length, 3);
  assert.deepEqual(
    series.chapters.map((c) => [c.url, c.displayTitle]),
    [
      ['https://serial.example.org/ch/1', 'Chapter 1: Dawn'],
      ['https://serial.example.org/ch/2', 'Chapter 2: Road'],
      ['https://serial.example.org/ch/3', 'Chapter 3: Gate']
    ]
  );

  // customStripPatterns removes literal banners and /regex/ watermarks without harming prose
  const noisyChapterHtml =
    '<html><body><article><h1>Chapter 1</h1><p>Traduzido por Equipe Exemplo</p><p>Texto real do capítulo. [Nota do Tradutor: teste]</p></article></body></html>';
  mockFetchRoutes({ 'https://serial.example.org/noisy-1': noisyChapterHtml });
  const parsedNoisy = await genericHtmlParser.downloadChapter(
    { url: 'https://serial.example.org/noisy-1', displayTitle: 'Chapter 1' },
    { customStripPatterns: 'Traduzido por Equipe Exemplo\n/\\[Nota do Tradutor:.*?\\]/gi' }
  );
  const textOut = parsedNoisy.nodes.map((n) => n.textContent).join(' ').trim();
  assert.equal(parsedNoisy.chapterTitle, 'Chapter 1');
  assert.equal(textOut, 'Texto real do capítulo.');
});

test('WP ascending chapter lists stay ascending and standalone articles become 1-chapter books', async () => {
  const ascWpHtml = `<html><body><div class="infox"><h1 class="entry-title">Ascending WP</h1></div>
    <div class="ts-chl-collapsible">Volume 01</div>
    <div class="ts-chl-collapsible-content"><div class="eplister"><ul>
      <li><a href="https://wp.example.org/c1"><div class="epl-num">Cap. 1</div><div class="epl-title">One</div></a></li>
      <li><a href="https://wp.example.org/c2"><div class="epl-num">Cap. 2</div><div class="epl-title">Two</div></a></li>
    </ul></div></div>
    <div class="ts-chl-collapsible">Volume 02</div>
    <div class="ts-chl-collapsible-content"><div class="eplister"><ul>
      <li><a href="https://wp.example.org/c3"><div class="epl-num">Cap. 3</div><div class="epl-title">Three</div></a></li>
    </ul></div></div></body></html>`;
  mockFetchRoutes({ 'https://wp.example.org/series': ascWpHtml });
  const { series: wpSeries } = await loadSeriesWithParser('https://wp.example.org/series');
  assert.deepEqual(
    wpSeries.chapters.map((c) => c.titleText),
    ['One', 'Two', 'Three']
  );

  const singleArticleHtml = `<html><head><title>Ensaio Único</title></head><body><main><h1>Ensaio Único</h1><article>
    <p>${'Um texto autônomo longo o bastante para ser convertido diretamente em um livro de capítulo único. '.repeat(3)}</p>
  </article></main></body></html>`;
  mockFetchRoutes({ 'https://essay.example.org/post': singleArticleHtml });
  const { series: essaySeries } = await loadSeriesWithParser('https://essay.example.org/post');
  assert.equal(essaySeries.chapters.length, 1);
  assert.equal(essaySeries.chapters[0].displayTitle, 'Ensaio Único');
});

test('GenericHtmlParser fixes all 6 weaknesses: <br> prose, TOC vs chapter detection, TOC link resolution, innermost list, and ascending sort', async () => {
  // 1. <br>-based chapter without <p> tags
  const brDoc = new DOMParser().parseFromString(
    `<html><body>
      <div class="wrapper">
        <div id="chapter-body" class="chapter-text">
          Primeira linha da história com bastante texto narrativo.<br><br>
          Segunda linha com diálogos, pausas e desenvolvimento de cena.<br><br>
          Terceira linha continuando o enredo sem nenhuma tag de parágrafo.<br><br>
          Quarta linha encerrando a cena dramática com sucesso!
        </div>
      </div>
    </body></html>`,
    'text/html'
  );
  const foundRoot = genericHtmlParser.findChapterContentRoot(brDoc);
  assert.equal(foundRoot?.id, 'chapter-body', 'Must detect <br>-separated prose container without <p> tags');

  // 2. Chapter page with long prose + recent chapters list resolves explicit TOC link instead of mistaking sidebar for TOC
  const chUrl = 'https://indie.example.org/story/ch-1';
  const tocUrl = 'https://indie.example.org/story/index';
  const longProse = '<p>Este é um parágrafo longo de narrativa contínua no capítulo atual, cheio de detalhes e diálogos para caracterizar claramente uma página de leitura.</p>'.repeat(12);
  const chapterHtml = `<html><body>
    <main>
      <h1>Capítulo 1</h1>
      <article class="story-prose">${longProse}</article>
      <div class="controls"><a href="${tocUrl}">Índice</a> | <a href="/story/ch-2">Próximo Capítulo</a></div>
      <div class="recent-box">
        <a href="/story/ch-98">Capítulo 98</a>
        <a href="/story/ch-99">Capítulo 99</a>
        <a href="/story/ch-100">Capítulo 100</a>
      </div>
    </main>
  </body></html>`;
  // 3. TOC page with outer wrapper + tighter inner <ul> in descending order (Cap 3 -> Cap 1)
  const tocHtml = `<html><body>
    <main>
      <h1>Minha Obra</h1>
      <section class="book-box">
        <p>Sinopse breve.</p>
        <ul class="cap-list">
          <li><a href="/story/ch-3">Capítulo 3</a></li>
          <li><a href="/story/ch-2">Capítulo 2</a></li>
          <li><a href="/story/ch-1">Capítulo 1</a></li>
        </ul>
      </section>
    </main>
  </body></html>`;

  mockFetchRoutes({
    [chUrl]: chapterHtml,
    [tocUrl]: tocHtml
  });

  const { series } = await loadSeriesWithParser(chUrl, { parserId: 'generic-html' });
  assert.equal(series.startingUrl, tocUrl, 'Must resolve explicit TOC link from chapter page');
  assert.deepEqual(
    series.chapters.map((c) => c.displayTitle),
    ['Capítulo 1', 'Capítulo 2', 'Capítulo 3'],
    'Must sort descending generic chapter list into ascending order'
  );

  // Innermost list wins for selector suggestion
  const tocDoc = new DOMParser().parseFromString(tocHtml, 'text/html');
  const sug = genericHtmlParser.suggestSelectors({ indexDoc: tocDoc, targetUrl: tocUrl });
  assert.match(sug.listSelector, /ul\.cap-list/);
});

test('GenericHtmlParser paginates past 20 pages and BaseParser stops without fetching maxIndexPages + 1', async () => {
  assert.ok(
    genericHtmlParser.maxIndexPages >= 100,
    `Expected genericHtmlParser.maxIndexPages >= 100, got ${genericHtmlParser.maxIndexPages}`
  );

  const origin = 'https://paged-novel.example';
  const makePageHtml = (page, totalPages) => {
    const rows = Array.from({ length: 2 }, (_, i) => {
      const chNum = (page - 1) * 2 + i + 1;
      return `<tr><td><a href="${origin}/book-chapter-${chNum}/">Chapter ${chNum}</a></td></tr>`;
    }).join('');
    const nextLink =
      page < totalPages
        ? `<div class="pagination"><a href="${origin}/book/page/${page + 1}/">${page + 1}</a></div>`
        : '';
    return `<!doctype html><html><body><main><h1>Paged Novel</h1>
      <table class="chapter-table"><tbody>${rows}</tbody></table>
      ${nextLink}
    </main></body></html>`;
  };

  const fetched = [];
  const totalPages = 25;
  const routes = {};
  routes[`${origin}/book/`] = makePageHtml(1, totalPages);
  for (let p = 2; p <= totalPages; p++) {
    routes[`${origin}/book/page/${p}/`] = makePageHtml(p, totalPages);
  }
  const origFetchFn = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    fetched.push(s);
    const body = routes[s];
    if (!body) return new Response('Not found', { status: 404 });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  try {
    const { series } = await loadSeriesWithParser(`${origin}/book/`, { parserId: 'generic-html' });
    assert.equal(series.chapters.length, 50, 'Must collect all 25 pages (50 chapters) without cutting off at 20 pages');
    assert.equal(fetched.length, 25, 'Must fetch pages 1..25');

    // Verify BaseParser stops cleanly at maxIndexPages without fetching maxIndexPages + 1
    fetched.length = 0;
    const prevMax = genericHtmlParser.maxIndexPages;
    genericHtmlParser.maxIndexPages = 3;
    try {
      const limited = await genericHtmlParser.loadSeries(`${origin}/book/`, { autoFallbackTab: false });
      assert.equal(limited.chapters.length, 6);
      assert.deepEqual(
        fetched,
        [`${origin}/book/`, `${origin}/book/page/2/`, `${origin}/book/page/3/`],
        'Must not fetch page 4 when maxIndexPages is 3'
      );
    } finally {
      genericHtmlParser.maxIndexPages = prevMax;
    }
  } finally {
    globalThis.fetch = origFetchFn;
  }
});

test('GenericHtmlParser handles CJK/extended pagination, volume accordions, header h1 avoidance, PUA warning, and HTTP 202 SPA shell', async () => {
  const { looksLikeSpaShell } = await import('../../src/parsers/index.js');

  const syosetuDoc = new DOMParser().parseFromString(
    `<html><body><div class="c-pager"><a class="c-pager__item c-pager__item--next" href="/n9584gd/?p=2">次へ</a></div></body></html>`,
    'text/html'
  );
  assert.equal(genericHtmlParser.findNextPageUrl(syosetuDoc, 'https://example.jp/n9584gd/'), 'https://example.jp/n9584gd/?p=2');

  const zeroPagedDoc = new DOMParser().parseFromString(
    `<html><body><nav aria-label="Chapter pages"><a href="/novel/book?customPageIdx=1">2</a><a href="/novel/book?customPageIdx=2">3</a></nav></body></html>`,
    'text/html'
  );
  assert.equal(genericHtmlParser.findNextPageUrl(zeroPagedDoc, 'https://example.com/novel/book'), 'https://example.com/novel/book?customPageIdx=1');
  assert.equal(
    genericHtmlParser.findNextPageUrl(zeroPagedDoc, 'https://example.com/novel/book?customPageIdx=1'),
    'https://example.com/novel/book?customPageIdx=2'
  );

  const webtoonPagedDoc = new DOMParser().parseFromString(
    `<html><body><div class="paginate"><a class="pg_next" href="/list?title_no=1&page=2">Next</a></div></body></html>`,
    'text/html'
  );
  assert.equal(
    genericHtmlParser.findNextPageUrl(webtoonPagedDoc, 'https://example.com/list?title_no=1'),
    'https://example.com/list?title_no=1&page=2'
  );

  // Episode h2 preferred over header/series h1
  const epHeadingDoc = new DOMParser().parseFromString(
    `<html><body><header><h1>Site Brand</h1></header><main><h1 class="p-novel-episode__title">Series Title</h1><h2 class="p-novel-episode__episode-title">Episode 1 Title</h2></main></body></html>`,
    'text/html'
  );
  assert.equal(genericHtmlParser.extractChapterHeading(epHeadingDoc, { url: 'https://example.jp/ep/1' }).chapterTitle, 'Episode 1 Title');

  // HTTP 202 empty challenge shell triggers SPA detection
  const wafDoc = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
  wafDoc._wpbHttp202Challenge = true;
  assert.equal(looksLikeSpaShell(wafDoc), true);

  // Collapsed volume accordions collected automatically
  const volRoutes = {
    'https://acc.example/novel/hero/?tab=table_contents': `
      <html><body><main>
        <h3><a href="?tab=table_contents&lnt_volume=10">Volume 1</a></h3>
        <div class="chapters">
          <a href="/novel/hero/v1-c1/">Chapter 1</a>
          <a href="/novel/hero/v1-c2/">Chapter 2</a>
        </div>
        <h3><a href="?tab=table_contents&lnt_volume=20">Volume 2</a></h3>
      </main></body></html>`,
    'https://acc.example/novel/hero/?tab=table_contents&lnt_volume=20': `
      <html><body><main>
        <div class="chapters">
          <a href="/novel/hero/v2-c3/">Chapter 3</a>
          <a href="/novel/hero/v2-c4/">Chapter 4</a>
        </div>
      </main></body></html>`
  };
  const origFetchFn = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const html = volRoutes[String(url)];
    return html ? new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('404', { status: 404 });
  };
  try {
    const series = await genericHtmlParser.loadSeries('https://acc.example/novel/hero/?tab=table_contents', { autoFallbackTab: false });
    assert.equal(series.chapters.length, 4);
    assert.equal(series.chapters[2].volume, 'Volume 02');
  } finally {
    globalThis.fetch = origFetchFn;
  }

  // PUA font obfuscation warning emitted by downloadChapter
  const logs = [];
  const puaBody = '陈舟\uE50F\uE53D\uE4D5\uE428\uE4F3\uE4BD忆停留\uE3E9末\uE40C\uE417片猩红\uE4F3天空\uE50F\uE53D。'.repeat(5);
  globalThis.fetch = async () =>
    new Response(`<html><body><article><p>${puaBody}</p></article></body></html>`, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' }
    });
  try {
    const chRes = await genericHtmlParser.downloadChapter(
      { url: 'https://pua.example/ch/1', displayTitle: 'Ch 1' },
      { onLog: (msg, lvl) => logs.push({ msg, lvl }) }
    );
    assert.equal(chRes.hasFontObfuscation, true);
    assert.ok(logs.some((l) => l.lvl === 'warn' && /PUA\/DRM/i.test(l.msg)));
  } finally {
    globalThis.fetch = origFetchFn;
  }
});

test('GenericHtmlParser expands client-side button-paginated chapter list using Latest chapter link', () => {
  const chLinks = Array.from(
    { length: 12 },
    (_, i) => `<a href="/my-novel-chapter-${i + 1}">${i + 1} Real Title ${i + 1}</a>`
  ).join('');
  const doc = new DOMParser().parseFromString(
    `<!doctype html><html><body><main>
      <div>1–12 of 622 chapters</div>
      <a href="/my-novel-chapter-1">Start reading</a>
      <a href="/my-novel-chapter-622">Latest chapter</a>
      <div class="chapter-grid">${chLinks}</div>
      <div class="novel-pagination"><button>1</button><button>2</button><button>52</button><button>Next</button></div>
    </main></body></html>`,
    'text/html'
  );
  const chapters = genericHtmlParser.collectChapterNodes(doc, 'https://novel.example/novel/my-novel/?chapterSort=oldest');
  assert.equal(chapters.length, 622);
  assert.equal(chapters[0].displayTitle, '1 Real Title 1');
  assert.equal(chapters[11].displayTitle, '12 Real Title 12');
  assert.equal(chapters[621].url, 'https://novel.example/my-novel-chapter-622');
});

test('GenericHtmlParser strips glued trailing dates and preserves spaces between span children', () => {
  const doc = new DOMParser().parseFromString(
    `<!doctype html><html><body><main>
      <div class="list">
        <a href="/book/ch-1"><span>1</span><span>God-tier Talent</span><span>31/01/2026</span></a>
        <a href="/book/ch-2"><span>2</span><span>One-sided Slaughter</span>31/01/2026</a>
      </div>
    </main></body></html>`,
    'text/html'
  );
  const chapters = genericHtmlParser.collectChapterNodes(doc, 'https://novel.example/book/');
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].displayTitle, '1 God-tier Talent');
  assert.equal(chapters[0].dateText, '31/01/2026');
  assert.equal(chapters[1].displayTitle, '2 One-sided Slaughter');
});

test('GenericHtmlParser.collectAllChapters expands SPA button-paginated lists on pageIndex 0 (oldest-first and newest-first)', async () => {
  const oldestLinks = Array.from(
    { length: 12 },
    (_, i) => `<a href="/my-novel-chapter-${i + 1}">${i + 1} Oldest Title ${i + 1}</a>`
  ).join('');
  const oldestDoc = new DOMParser().parseFromString(
    `<!doctype html><html><body><main>
      <div>1–12 of 622 chapters</div>
      <a href="/my-novel-chapter-1">Start reading</a>
      <a href="/my-novel-chapter-622">Latest chapter</a>
      <div class="chapter-grid">${oldestLinks}</div>
      <div class="novel-pagination"><button>1</button><button>2</button><button>52</button><button>Next</button></div>
    </main></body></html>`,
    'text/html'
  );
  const oldestAll = await genericHtmlParser.collectAllChapters(
    oldestDoc,
    'https://novel.example/novel/my-novel/?chapterSort=oldest'
  );
  assert.equal(oldestAll.length, 622);
  assert.equal(oldestAll[0].url, 'https://novel.example/my-novel-chapter-1');
  assert.equal(oldestAll[621].url, 'https://novel.example/my-novel-chapter-622');

  const newestLinks = Array.from(
    { length: 12 },
    (_, i) => `<a href="/my-novel-chapter-${622 - i}">${622 - i} Newest Title ${622 - i}</a>`
  ).join('');
  const newestDoc = new DOMParser().parseFromString(
    `<!doctype html><html><body><main>
      <div>1–12 of 622 chapters</div>
      <a href="/my-novel-chapter-1">Start reading</a>
      <div class="chapter-grid">${newestLinks}</div>
      <div class="novel-pagination"><button>1</button><button>2</button><button>52</button><button>Next</button></div>
    </main></body></html>`,
    'text/html'
  );
  const newestAll = await genericHtmlParser.collectAllChapters(
    newestDoc,
    'https://novel.example/novel/my-novel/'
  );
  assert.equal(newestAll.length, 622);
  assert.equal(newestAll[0].url, 'https://novel.example/my-novel-chapter-1');
  assert.equal(newestAll[621].url, 'https://novel.example/my-novel-chapter-622');
});
