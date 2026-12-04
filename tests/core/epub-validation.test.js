import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { installDomGlobals } from '../helpers/dom-env.js';
import { resolveEpubCheckRunner, runEpubCheck } from '../helpers/epubcheck.js';
import { loadSeriesWithParser } from '../../src/parsers/index.js';
import { exporterRegistry } from '../../src/exporters/index.js';
import { buildEpubStylesheet } from '../../src/core/parser-engine.js';
import { sanitizeChapterContent, serializeChapterXhtml } from '../../src/core/sanitizer/sanitizer.js';

const FIXTURES_DIR = path.resolve('tests/fixtures');
const PNG_1X1 = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),
  (c) => c.charCodeAt(0)
);

function readFixture(name) {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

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

test('Generated EPUB 3 (nested volumes + SVG cover) and EPUB 2 pass W3C EPUBCheck validation', async (t) => {
  const runner = resolveEpubCheckRunner();
  if (!runner) {
    if (process.env.REQUIRE_EPUBCHECK === '1') {
      assert.fail('REQUIRE_EPUBCHECK=1 is set, but EPUBCheck was not found.');
    }
    t.skip('EPUBCheck not installed locally (install to .tools/epubcheck or set EPUBCHECK_JAR)');
    return;
  }

  const routes = {
    'https://novel.example.org/series/torre-cinzenta/': readFixture('wp-lightnovel-index.html'),
    'https://novel.example.org/series/torre-cinzenta/cap-01/': readFixture('wp-lightnovel-chapter.html'),
    'https://novel.example.org/series/torre-cinzenta/cap-02/': readFixture('wp-lightnovel-chapter.html'),
    'https://novel.example.org/series/torre-cinzenta/cap-03/': readFixture('wp-lightnovel-chapter.html'),
    'https://novel.example.org/series/torre-cinzenta/cap-04/': readFixture('wp-lightnovel-chapter.html')
  };

  globalThis.fetch = async (url) => {
    const key = String(url);
    if (routes[key]) {
      return new Response(routes[key], { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (/\.(png|jpg|webp)(\?|$)/i.test(key)) {
      return new Response(PNG_1X1, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response('Not Found', { status: 404 });
  };

  const { parser, series } = await loadSeriesWithParser('https://novel.example.org/series/torre-cinzenta/');

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wpb-epubcheck-suite-'));
  try {
    const scenarios = [
      {
        name: 'epub3-nested.epub',
        createEpub3: true,
        useSvgForImages: false,
        groupNestedVolumes: true
      },
      {
        name: 'epub3-svg-flat.epub',
        createEpub3: true,
        useSvgForImages: true,
        groupNestedVolumes: false
      },
      {
        name: 'epub2-nested.epub',
        createEpub3: false,
        useSvgForImages: false,
        groupNestedVolumes: true
      }
    ];

    for (const sc of scenarios) {
      // Re-parse chapters cleanly per scenario because buildEpubBlob mutates img src in-place
      const freshChapters = [];
      for (const ch of series.chapters) {
        freshChapters.push(await parser.downloadChapter(ch));
      }

      const blob = await exporterRegistry.get('epub').exportBook({
        metadata: series,
        bookTitle: series.title,
        seriesName: series.title,
        seriesIndex: 1,
        parsedChapters: freshChapters,
        options: {
          createEpub3: sc.createEpub3,
          restrictCoverJpeg: false,
          compressImages: false,
          useSvgForImages: sc.useSvgForImages,
          addInfoPage: true,
          stylesheet: buildEpubStylesheet()
        },
        groupNestedVolumes: sc.groupNestedVolumes
      });

      const epubFile = path.join(outDir, sc.name);
      fs.writeFileSync(epubFile, Buffer.from(await blob.arrayBuffer()));
      const result = runEpubCheck(epubFile);
      assert.equal(result.ok, true, `EPUBCheck failed for ${sc.name}:\n${result.output}`);
    }

    // Validate EPUB 3 pop-up footnotes across both <p id="fn"> and <ol><li id="fn"> structures
    const footnoteHtml = `
      <html><body><div id="ch-root">
        <p>Main narrative with paragraph note<sup><a id="ref-p" href="#fn-p">1</a></sup>,
           inline list note<sup><a id="ref-li1" href="#fn-li1">2</a></sup>, and
           block list note<sup><a id="ref-li2" href="#fn-li2">3</a></sup>.</p>
        <p id="fn-p"><a href="#ref-p">1</a> — Standalone paragraph footnote.</p>
        <ol>
          <li id="fn-li1">Inline list footnote <a href="#ref-li1">↩</a></li>
          <li id="fn-li2"><p>Block-wrapped list footnote <a href="#ref-li2">↩</a></p></li>
        </ol>
      </div></body></html>`;
    const fnDoc = new DOMParser().parseFromString(footnoteHtml, 'text/html');
    const fnSanitized = sanitizeChapterContent(fnDoc.querySelector('#ch-root'), 'https://novel.example.org/fn-ch');
    const fnParsedChapter = {
      chapter: {
        id: 'ch_fn',
        index: 1,
        url: 'https://novel.example.org/fn-ch',
        displayTitle: 'Chapter with Footnotes',
        volume: 'Volume 01'
      },
      chapterTitle: 'Chapter with Footnotes',
      subtitle: '',
      ...fnSanitized,
      serialize(stylesheetHref, epub3, { popupFootnotes = false } = {}) {
        return serializeChapterXhtml({
          title: 'Chapter with Footnotes',
          subtitle: '',
          xmlDoc: fnSanitized.xmlDoc,
          nodes: fnSanitized.nodes,
          stylesheetHref,
          epub3,
          popupFootnotes
        });
      }
    };

    const fnBlob = await exporterRegistry.get('epub').exportBook({
      metadata: { ...series, coverUrl: '', coverThumbUrl: '' },
      bookTitle: 'Footnote Validation Book',
      seriesName: '',
      seriesIndex: 1,
      parsedChapters: [fnParsedChapter],
      options: {
        createEpub3: true,
        popupFootnotes: true,
        restrictCoverJpeg: false,
        compressImages: false,
        addInfoPage: true,
        stylesheet: buildEpubStylesheet()
      },
      groupNestedVolumes: false
    });
    const fnEpubFile = path.join(outDir, 'epub3-popup-footnotes.epub');
    fs.writeFileSync(fnEpubFile, Buffer.from(await fnBlob.arrayBuffer()));
    const fnResult = runEpubCheck(fnEpubFile);
    assert.equal(fnResult.ok, true, `EPUBCheck failed for epub3-popup-footnotes.epub:\n${fnResult.output}`);

    // Validate EPUB 3 Fixed-Layout RTL Manga (pre-paginated pages + double-page spread + reflowable front-matter)
    const buildValidPng = (w, h, shade = 128) => {
      const crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
      const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        let c = 0xffffffff;
        for (const b of typeBuf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
        for (const b of data) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
        return Buffer.concat([len, typeBuf, data, crc]);
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = 0;
      const row = Buffer.alloc(1 + w, shade);
      row[0] = 0;
      const idat = zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)));
      return new Uint8Array(
        Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          chunk('IHDR', ihdr),
          chunk('IDAT', idat),
          chunk('IEND', Buffer.alloc(0))
        ])
      );
    };

    const fxlPortrait = buildValidPng(180, 260, 200);
    const fxlSpread = buildValidPng(360, 240, 120);
    globalThis.fetch = async (url) =>
      new Response(String(url).includes('spread') ? fxlSpread : fxlPortrait, {
        status: 200,
        headers: { 'content-type': 'image/png' }
      });

    const mkMangaChapter = (idx, imgsHtml) => {
      const d = new DOMParser().parseFromString(`<html><body><div id="readerarea">${imgsHtml}</div></body></html>`, 'text/html');
      const s = sanitizeChapterContent(d.querySelector('#readerarea'), `https://manga.example.org/ch-${idx}`);
      return {
        chapter: {
          id: `mch_${idx}`,
          index: idx,
          url: `https://manga.example.org/ch-${idx}`,
          displayTitle: `Capítulo ${idx}`,
          volume: 'Volume 01'
        },
        chapterTitle: `Capítulo ${idx}`,
        subtitle: '',
        ...s,
        serialize(stylesheetHref, epub3) {
          return serializeChapterXhtml({
            title: `Capítulo ${idx}`,
            subtitle: '',
            xmlDoc: s.xmlDoc,
            nodes: s.nodes,
            stylesheetHref,
            epub3
          });
        }
      };
    };

    const fxlEpubBlob = await exporterRegistry.get('epub').exportBook({
      metadata: {
        startingUrl: 'https://manga.example.org/series/fxl',
        title: 'Mangá FXL Validado',
        author: 'Mangaka Teste',
        language: 'pt',
        genres: ['Mangá'],
        coverUrl: 'https://manga.example.org/cover.png'
      },
      bookTitle: 'Mangá FXL Validado',
      seriesName: 'Mangá FXL Validado',
      seriesIndex: 1,
      parsedChapters: [
        mkMangaChapter(1, '<img src="https://manga.example.org/p1.png"/><img src="https://manga.example.org/p2-spread.png"/>'),
        mkMangaChapter(2, '<img src="https://manga.example.org/p3.png"/>')
      ],
      options: {
        createEpub3: true,
        comicLayoutMode: 'manga-rtl',
        filterSmallComicImages: true,
        restrictCoverJpeg: false,
        compressImages: false,
        addInfoPage: true,
        stylesheet: buildEpubStylesheet()
      }
    });
    const fxlEpubFile = path.join(outDir, 'epub3-fxl-manga-rtl.epub');
    fs.writeFileSync(fxlEpubFile, Buffer.from(await fxlEpubBlob.arrayBuffer()));
    const fxlResult = runEpubCheck(fxlEpubFile);
    assert.equal(fxlResult.ok, true, `EPUBCheck failed for epub3-fxl-manga-rtl.epub:\n${fxlResult.output}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
