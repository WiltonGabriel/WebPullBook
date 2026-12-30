import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  BaseParser,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  resolveCustomContentRoot,
  serializeSurgicalHtmlSnippet
} from '../../src/core/parser-engine.js';
import { extractCommonMetadata } from '../../src/core/parser/metadata-extractor.js';

let restoreDom;

beforeEach(() => {
  restoreDom = installDomGlobals();
});

afterEach(() => {
  restoreDom?.();
});

function parseHtml(html) {
  return new globalThis.DOMParser().parseFromString(html, 'text/html');
}

test('extractChaptersWithDeclarativeRule filters secondary /pdf/ links, strips dates via titleExcludeSelector, and respects chapterOrder', () => {
  const doc = parseHtml(`<!doctype html><html><body>
    <div class="bixbox bxcl">
      <ul>
        <li>
          <a href="/war-queen-capitulo-2/">
            <span class="epl-num">Vol. 1 Cap. 2</span>
            <span class="epl-title">Prólogo: Parte 2</span>
            <span class="epl-date">junho 21, 2026</span>
          </a>
          <a href="/war-queen-capitulo-2/pdf/"></a>
        </li>
        <li>
          <a href="/war-queen-capitulo-1/">
            <span class="epl-num">Vol. 1 Cap. 1</span>
            <span class="epl-title">Prólogo: Parte 1</span>
            <span class="epl-date">junho 21, 2026</span>
          </a>
          <a href="/war-queen-capitulo-1/pdf/"></a>
        </li>
      </ul>
    </div>
  </body></html>`);

  const res = extractChaptersWithDeclarativeRule(doc, 'https://novel.example/series/war-queen', {
    listSelector: 'div.bixbox.bxcl ul li',
    titleSelector: '.epl-num, .epl-title',
    titleExcludeSelector: '.epl-date',
    urlExcludeRegex: '/pdf/',
    chapterOrder: 'auto',
    sameOriginOnly: true
  });

  assert.equal(res.reorderedToAscending, true);
  assert.deepEqual(
    res.chapters.map((c) => ({ title: c.displayTitle, url: c.url })),
    [
      { title: 'Vol. 1 Cap. 1 Prólogo: Parte 1', url: 'https://novel.example/war-queen-capitulo-1/' },
      { title: 'Vol. 1 Cap. 2 Prólogo: Parte 2', url: 'https://novel.example/war-queen-capitulo-2/' }
    ]
  );

  // Explicit 'asc' preserves page DOM order even when descending on page
  const resAsc = extractChaptersWithDeclarativeRule(doc, 'https://novel.example/series/war-queen', {
    listSelector: 'div.bixbox.bxcl ul a[href]',
    titleExcludeSelector: '.epl-date',
    chapterOrder: 'asc'
  });
  assert.equal(resAsc.filteredNoiseCount, 2);
  assert.equal(resAsc.chapters.length, 2);
  assert.equal(resAsc.chapters[0].url, 'https://novel.example/war-queen-capitulo-2/');
  assert.equal(resAsc.chapters[0].displayTitle.includes('junho 21'), false);
});

test('extractMetadataWithDeclarativeRule and BaseParser apply declarative metadata and chapterTitle overrides', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><head><title>Ignored Document Title</title></head><body>
    <div class="hero">
      <h1 class="custom-book-title">Crônicas Declarativas</h1>
      <span class="custom-author">Autora Teste</span>
      <div class="cover-box"><img data-src="/img/cover-hd.jpg" alt="Cover"></div>
      <div class="synopsis-box"><p>Uma sinopse limpa extraída por regra declarativa.</p></div>
    </div>
    <ul class="chap-items">
      <li><a href="/cap-1">Cap. 1 <time>2026-06-21</time></a></li>
      <li><a href="/cap-2">Cap. 2 <time>2026-06-22</time></a></li>
    </ul>
  </body></html>`);

  const meta = extractMetadataWithDeclarativeRule(indexDoc, 'https://site.example/book', {
    bookTitleSelector: '.custom-book-title',
    authorSelector: '.custom-author',
    coverSelector: '.cover-box img',
    synopsisSelector: '.synopsis-box'
  });
  assert.equal(meta.title, 'Crônicas Declarativas');
  assert.equal(meta.author, 'Autora Teste');
  assert.equal(meta.coverUrl, 'https://site.example/img/cover-hd.jpg');
  assert.match(meta.synopsis, /sinopse limpa/i);

  const parser = new BaseParser({ id: 'test-declarative', name: 'Test Declarative' });
  const series = await parser.loadSeries(
    'https://site.example/book',
    {
      customListSelector: '.chap-items li a',
      customTitleExcludeSelector: 'time',
      customBookTitleSelector: '.custom-book-title',
      customAuthorSelector: '.custom-author',
      customCoverSelector: '.cover-box img',
      customSynopsisSelector: '.synopsis-box'
    },
    null,
    indexDoc
  );

  assert.equal(series.title, 'Crônicas Declarativas');
  assert.equal(series.author, 'Autora Teste');
  assert.equal(series.coverUrl, 'https://site.example/img/cover-hd.jpg');
  assert.deepEqual(
    series.chapters.map((c) => c.displayTitle),
    ['Cap. 1', 'Cap. 2']
  );

  const chapterDoc = parseHtml(`<!doctype html><html><body>
    <h1>Título Genérico</h1>
    <h2 class="real-ch-title">Capítulo 1 — O Despertar</h2>
    <div class="custom-prose"><p>Conteúdo longo de teste.</p></div>
  </body></html>`);
  const chOut = parser.extractChapter(chapterDoc, series.chapters[0], {
    customContentSelector: '.custom-prose',
    customChapterTitleSelector: '.real-ch-title'
  });
  assert.equal(chOut.chapterTitle, 'Capítulo 1 — O Despertar');
  assert.equal(chOut.contentRoot.className, 'custom-prose');
});

test('serializeSurgicalHtmlSnippet removes scripts/styles/svg, preserves structure attrs, and respects maxChars', () => {
  const doc = parseHtml(`<!doctype html><html><body>
    <li class="row-item" data-chap="1">
      <script>alert('secret')</script>
      <svg><path d="M0 0"></path></svg>
      <a href="/read/1" class="chap-link" style="color:red" onclick="evil()">Capítulo 1</a>
      <span class="epl-date">junho 21, 2026</span>
      <a href="/read/1/pdf/" class="pdf-btn"></a>
    </li>
  </body></html>`);

  const snippet = serializeSurgicalHtmlSnippet(doc.querySelector('li.row-item'), { maxChars: 420 });
  assert.equal(snippet.includes('<script'), false);
  assert.equal(snippet.includes('alert('), false);
  assert.equal(snippet.includes('<svg'), false);
  assert.equal(snippet.includes('onclick'), false);
  assert.equal(snippet.includes('style='), false);
  assert.match(snippet, /class="epl-date"/);
  assert.match(snippet, /href="\/read\/1\/pdf\/"/);
  assert.equal(snippet.length <= 420, true);
});

test('resolveCustomContentRoot merges split blocks without truncating and selects dominant cell over spacer chrome', () => {
  const splitDoc = parseHtml(`<!doctype html><html><body>
    <header><p class="prose-line">Site tagline</p></header>
    <div class="chapter-wrap">
      <p class="prose-line">First paragraph of the real story chapter.</p>
      <p class="prose-line">Second paragraph continuing the plot.</p>
      <p class="prose-line">Third paragraph finishing the scene cleanly.</p>
    </div>
  </body></html>`);
  const parser = new BaseParser({ id: 'test-multi', name: 'TestMulti' });
  const extracted = parser.extractChapter(splitDoc, { url: 'https://site.example/c1', displayTitle: 'Ch 1' }, {
    customContentSelector: '.prose-line'
  });
  const text = extracted.contentRoot?.textContent || '';
  assert.equal(extracted.contentRoot?.className, 'wpb-multi-content');
  assert.match(text, /First paragraph/);
  assert.match(text, /Second paragraph/);
  assert.match(text, /Third paragraph/);
  assert.equal(text.includes('Site tagline'), false);

  const tableEssayDoc = parseHtml(`<!doctype html><html><body><table><tbody><tr>
    <td><small>Tiny menu</small></td>
    <td>${'Long essay prose paragraph sentence. '.repeat(25)}</td>
  </tr></tbody></table></body></html>`);
  const dominant = resolveCustomContentRoot(tableEssayDoc, 'td');
  assert.equal(dominant?.tagName.toLowerCase(), 'td');
  assert.equal((dominant?.textContent || '').includes('Long essay prose'), true);

  const mangaDoc = parseHtml(`<!doctype html><html><body>
    <div class="pages">
      <img src="https://cdn.example/p1.webp">
      <img src="https://cdn.example/p2.webp">
      <img src="https://cdn.example/p3.webp">
    </div>
  </body></html>`);
  const comicRoot = resolveCustomContentRoot(mangaDoc, '.pages img');
  assert.equal(comicRoot?.querySelectorAll('img').length, 3);
});

test('extractMetadataWithDeclarativeRule joins multi-node synopsisSelector and extractCommonMetadata recovers intro synopsis before chapter table', () => {
  const doc = parseHtml(`<!doctype html><html><body>
    <h1>Defense Game Novel</h1>
    <div class="entry-content">
      <p>First synopsis line.<br>Second line after break.</p>
      <p>Third synopsis line.</p>
      <table class="chapter-table"><tbody>
        ${Array.from({ length: 10 }, (_, i) => `<tr><td><a href="/ch-${i + 1}/">Chapter ${i + 1}</a></td></tr>`).join('')}
      </tbody></table>
    </div>
  </body></html>`);

  const ruleMeta = extractMetadataWithDeclarativeRule(doc, 'https://novel.example/book/', {
    synopsisSelector: '.entry-content p:nth-of-type(-n+2)'
  });
  assert.equal(ruleMeta.synopsis, 'First synopsis line.\nSecond line after break.\n\nThird synopsis line.');

  const autoMeta = extractCommonMetadata(doc, 'https://novel.example/book/');
  assert.equal(autoMeta.synopsis, 'First synopsis line.\nSecond line after break.\n\nThird synopsis line.');
});

test('extractCommonMetadata finds authors on React/Tailwind layouts without author classes and BaseParser applies customTitleStripRegex', async () => {
  const { BaseParser } = await import('../../src/core/parser/base-parser.js');

  const pairDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <h1>Cloud Novel</h1>
      <div class="grid gap-2">
        <div class="flex"><span class="text-gray-400">Author</span><span class="font-medium">Jane Writer</span></div>
      </div>
    </main>
  </body></html>`);
  assert.equal(extractCommonMetadata(pairDoc, 'https://novel.example/cloud/').author, 'Jane Writer');

  const inlineDoc = parseHtml(`<!doctype html><html><body>
    <main><h1>Inline Novel</h1><p>Written by: Ken Sato</p></main>
  </body></html>`);
  assert.equal(extractCommonMetadata(inlineDoc, 'https://novel.example/inline/').author, 'Ken Sato');

  const linkDoc = parseHtml(`<!doctype html><html><body>
    <main><h1>Linked Novel</h1><a href="/authors/mira-lin">Mira Lin</a></main>
  </body></html>`);
  assert.equal(extractCommonMetadata(linkDoc, 'https://novel.example/linked/').author, 'Mira Lin');

  const attrDoc = parseHtml(`<!doctype html><html><body>
    <main><h1>Attr Novel</h1><div data-testid="book-author">Kai Chen</div></main>
  </body></html>`);
  assert.equal(extractCommonMetadata(attrDoc, 'https://novel.example/attr/').author, 'Kai Chen');

  const tocDoc = parseHtml(`<!doctype html><html><body>
    <ul class="toc">
      <li><a href="/ch-1">Chapter 1: Awakening Read 3w ago</a></li>
      <li><a href="/ch-2">Chapter 2: Departure Read 2d ago</a></li>
    </ul>
  </body></html>`);
  const parser = new BaseParser({ id: 'test-strip', name: 'Test Strip' });
  const chapters = parser.collectChaptersByCustomSelector(tocDoc, 'https://novel.example/book/', '.toc a', {
    customTitleStripRegex: '\\s*Read\\s+\\d+[wdhm]\\s+ago$'
  });
  assert.deepEqual(
    chapters.map((c) => c.displayTitle),
    ['Chapter 1: Awakening', 'Chapter 2: Departure']
  );

  const metaDoc = parseHtml('<html><body><div class="meta-by">Author: Jane Doe View profile →</div></body></html>');
  const ruleMeta = extractMetadataWithDeclarativeRule(metaDoc, 'https://novel.example/book/', {
    authorSelector: '.meta-by'
  });
  assert.equal(ruleMeta.author, 'Jane Doe');

  // Next.js App Router RSC payload author extraction (and ignoring UUIDs/URLs)
  const rscDoc = parseHtml(`<!doctype html><html><body>
    <script>self.__next_f.push([1,"{\\"id\\":\\"66641e14-1a75-45fc-965b-e8e9b0b7173a\\",\\"author\\":\\"有人來了快跑\\"}"])</script>
    <main><h1>Demonic Beings</h1></main>
  </body></html>`);
  assert.equal(extractCommonMetadata(rscDoc, 'https://novel.example/series/x').author, '有人來了快跑');

  const rscBadDoc = parseHtml(`<!doctype html><html><body>
    <script>self.__next_f.push([1,"{\\"author\\":\\"https://evil.example/a\\"}"])</script>
    <script>self.__next_f.push([1,"{\\"author\\":\\"66641e14-1a75-45fc-965b-e8e9b0b7173a\\"}"])</script>
    <main><h1>No Valid Author</h1></main>
  </body></html>`);
  assert.equal(extractCommonMetadata(rscBadDoc, 'https://novel.example/series/y').author, '<unknown>');
});
