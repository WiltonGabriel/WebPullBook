import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  SNAPSHOTS,
  assertParserSnapshot,
  mockFetchRoutes,
  readFixture
} from '../helpers/parser-snapshot.js';
import { loadSeriesWithParser, resolveParserForChapterUrl } from '../../src/parsers/index.js';
import { mediaWikiParser } from '../../src/parsers/mediawiki.js';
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

test('Regression snapshot: mediawiki single article strips editorial noise and preserves EPUB 3 pop-up footnotes', async () => {
  const expected = SNAPSHOTS.mediawiki;
  mockFetchRoutes({
    [expected.startingUrl]: readFixture('mediawiki-article.html')
  });

  const { parser, series } = await loadSeriesWithParser(expected.startingUrl);
  assertParserSnapshot(expected, { parser, series });

  const parsedCh = await parser.downloadChapter(series.chapters[0]);
  assert.equal(parsedCh.chapterTitle, 'Ciência da Computação');
  const chXhtml = parsedCh.serialize('../styles/stylesheet.css', true, { popupFootnotes: true });
  assert.doesNotMatch(chXhtml, /Nota de desambiguação removível/);
  assert.doesNotMatch(chXhtml, /Aviso editorial removível/);
  assert.doesNotMatch(chXhtml, /Caixa de navegação removível/);
  assert.doesNotMatch(chXhtml, /\[editar\]/);
  assert.match(chXhtml, /sistemas digitais modernos/);
  assert.match(chXhtml, /<aside[^>]+epub:type="footnote"/);
  assert.match(chXhtml, /On Computable Numbers/);
});

test('MediaWikiParser detects multi-page subpage book indexes and ignores edit/navbox links', async () => {
  const indexUrl = 'https://books.example.org/wiki/Manual_de_Sistemas';
  mockFetchRoutes({
    [indexUrl]: readFixture('mediawiki-book-index.html')
  });

  const { parser, series } = await loadSeriesWithParser(indexUrl);
  assert.equal(parser.id, 'mediawiki');
  assert.equal(series.title, 'Manual de Sistemas');
  assert.deepEqual(
    series.chapters.map((c) => ({ url: c.url, displayTitle: c.displayTitle })),
    [
      { url: 'https://books.example.org/wiki/Manual_de_Sistemas/Capitulo_1', displayTitle: 'Capítulo 1 — Arquitetura' },
      { url: 'https://books.example.org/wiki/Manual_de_Sistemas/Capitulo_2', displayTitle: 'Capítulo 2 — Processos' },
      { url: 'https://books.example.org/wiki/Manual_de_Sistemas/Capitulo_3', displayTitle: 'Capítulo 3 — Memória' }
    ]
  );
});

test('Universal Smart Extractor (generic-html) treats prose-heavy wiki articles as single-page instead of false TOC', async () => {
  const articleUrl = SNAPSHOTS.mediawiki.startingUrl;
  mockFetchRoutes({
    [articleUrl]: readFixture('mediawiki-article.html')
  });

  const { parser, series } = await loadSeriesWithParser(articleUrl, { parserId: 'generic-html' });
  assert.equal(parser.id, 'generic-html');
  assert.equal(series.chapters.length, 1);
  assert.equal(series.chapters[0].url, articleUrl);
  assert.equal(series.smartDiagnostics.usedStrategy, 'single-page');
});

test('resolveParserForChapterUrl matches Wikipedia/Wikibooks URLs structurally and skips utility namespaces', () => {
  assert.equal(
    resolveParserForChapterUrl(
      'https://pt.wikipedia.org/wiki/Inform%C3%A1tica',
      genericHtmlParser,
      'auto',
      'https://tabs-anthology.local/'
    ).id,
    'mediawiki'
  );
  assert.equal(
    resolveParserForChapterUrl(
      'https://pt.wikipedia.org/wiki/Especial:Pesquisar',
      genericHtmlParser,
      'auto',
      'https://tabs-anthology.local/'
    ).id,
    'generic-html'
  );
  assert.equal(mediaWikiParser.id, 'mediawiki');
});

test('MediaWikiParser skips leading indicator .mw-parser-output and printable dump subpages', async () => {
  const indexUrl = 'https://books.example.org/wiki/Guia_Pratico';
  const html = `<!doctype html><html><head><meta name="generator" content="MediaWiki 1.43"><title>Guia Prático</title></head><body>
    <h1 id="firstHeading" class="mw-first-heading">Guia Prático</h1>
    <div id="mw-indicator-status" class="mw-indicator"><div class="mw-parser-output">Status: Complete</div></div>
    <div id="mw-content-text"><div class="mw-parser-output">
      <p>Introdução do guia prático de programação estruturada.</p>
      <ul>
        <li><a href="/wiki/Guia_Pratico/Print_version">printable version</a></li>
        <li><a href="/wiki/Guia_Pratico/Introducao">Introdução</a></li>
        <li><a href="/wiki/Guia_Pratico/Tipos">Tipos de Dados</a></li>
        <li><a href="/wiki/Guia_Pratico/Funcoes">Funções</a></li>
      </ul>
    </div></div>
  </body></html>`;
  mockFetchRoutes({ [indexUrl]: html });

  const { parser, series } = await loadSeriesWithParser(indexUrl);
  assert.equal(parser.id, 'mediawiki');
  assert.deepEqual(
    series.chapters.map((c) => c.displayTitle),
    ['Introdução', 'Tipos de Dados', 'Funções']
  );
});
