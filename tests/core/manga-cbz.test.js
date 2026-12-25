import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { installDomGlobals } from '../helpers/dom-env.js';
import { readZipArchive } from '../helpers/zip-reader.js';
import {
  buildEpubStylesheet,
  buildComicInfoXml,
  detectComicChaptersProfile,
  filterComicImagesWithFallback,
  findSmartContentRoot,
  isDecorativeOrNoiseImageUrl,
  isLikelyComicPageSize,
  readImageDimensions,
  resolveEffectiveComicLayout
} from '../../src/core/parser-engine.js';
import { HtmlSanitizer, serializeChapterXhtml } from '../../src/core/sanitizer/sanitizer.js';
import { exporterRegistry } from '../../src/exporters/index.js';
import { genericHtmlParser } from '../../src/parsers/generic-html.js';
import { madaraThemeParser } from '../../src/parsers/madara-theme.js';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makePngBytes(width, height, fillByte = 0) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const row = Buffer.alloc(1 + width, fillByte);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: Math.min(height, 4) }, () => row));
  // For exact height scanlines when EPUBCheck isn't strictly decoding or when decoding small sizes
  const fullRaw = height <= 64 ? Buffer.concat(Array.from({ length: height }, () => row)) : raw;
  const idat = zlib.deflateSync(fullRaw);
  return new Uint8Array(Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]));
}

function makeSyntheticJpeg(width, height) {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9
  ]);
}

function makeSyntheticGif(width, height) {
  return new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    width & 0xff, (width >> 8) & 0xff,
    height & 0xff, (height >> 8) & 0xff,
    0x80, 0x00, 0x00
  ]);
}

function makeSyntheticWebpLossless(width, height) {
  const wm1 = width - 1;
  const hm1 = height - 1;
  const bits = ((wm1 & 0x3fff) | ((hm1 & 0x3fff) << 14)) >>> 0;
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
    0x0c, 0x00, 0x00, 0x00, 0x2f,
    bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff,
    0x00, 0x00, 0x00
  ]);
}

function makeSyntheticWebpVp8x(width, height) {
  const wm1 = width - 1;
  const hm1 = height - 1;
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58,
    0x0a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    wm1 & 0xff, (wm1 >> 8) & 0xff, (wm1 >> 16) & 0xff,
    hm1 & 0xff, (hm1 >> 8) & 0xff, (hm1 >> 16) & 0xff
  ]);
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

function buildParsedComicChapter(idx, htmlBody, title = `Capítulo ${idx}`, volume = 'Volume 01') {
  const doc = new DOMParser().parseFromString(`<html><body><div id="readerarea">${htmlBody}</div></body></html>`, 'text/html');
  const san = new HtmlSanitizer({ skipImages: false }).sanitize(doc.querySelector('#readerarea'), `https://manga.example.org/ch/${idx}`);
  return {
    chapter: {
      id: `ch_${idx}`,
      index: idx,
      url: `https://manga.example.org/ch/${idx}`,
      displayTitle: title,
      volume
    },
    chapterTitle: title,
    subtitle: '',
    ...san,
    serialize(stylesheetHref, epub3) {
      return serializeChapterXhtml({
        title,
        subtitle: '',
        xmlDoc: san.xmlDoc,
        nodes: san.nodes,
        stylesheetHref,
        epub3
      });
    }
  };
}

test('readImageDimensions parses PNG, JPEG, GIF, and WebP pixel dimensions accurately without canvas', () => {
  assert.deepEqual(readImageDimensions(makePngBytes(840, 1280), 'image/png'), { width: 840, height: 1280 });
  assert.deepEqual(readImageDimensions(makeSyntheticJpeg(1600, 1120), 'image/jpeg'), { width: 1600, height: 1120 });
  assert.deepEqual(readImageDimensions(makeSyntheticGif(720, 1080), 'image/gif'), { width: 720, height: 1080 });
  assert.deepEqual(readImageDimensions(makeSyntheticWebpLossless(800, 2400), 'image/webp'), { width: 800, height: 2400 });
  assert.deepEqual(readImageDimensions(makeSyntheticWebpVp8x(960, 1440), 'image/webp'), { width: 960, height: 1440 });
  assert.equal(readImageDimensions(new Uint8Array([1, 2, 3]), 'image/png'), null);
});

test('comic helpers filter noise icons cleanly, fail open on all-small lists, and auto-detect manga vs webtoon', () => {
  assert.equal(isDecorativeOrNoiseImageUrl('https://cdn.example.org/images/patreon-badge.png'), true);
  assert.equal(isDecorativeOrNoiseImageUrl('https://cdn.example.org/manga/ch1/001.webp'), false);
  assert.equal(isLikelyComicPageSize({ width: 40, height: 40 }), false);
  assert.equal(isLikelyComicPageSize({ width: 800, height: 1200 }), true);
  assert.equal(isLikelyComicPageSize({ width: 800, height: 4200 }), true);

  const mixed = [
    { url: 'https://cdn.example.org/avatar.png', dims: { width: 48, height: 48 } },
    { url: 'https://cdn.example.org/pages/01.jpg', dims: { width: 900, height: 1300 } },
    { url: 'https://cdn.example.org/pages/02.jpg', dims: { width: 900, height: 1300 } }
  ];
  const kept = filterComicImagesWithFallback(mixed, { filterSmall: true });
  assert.equal(kept.length, 2);
  assert.equal(kept[0].url, 'https://cdn.example.org/pages/01.jpg');

  const onlySmall = [{ url: 'https://cdn.example.org/tiny-scan.png', dims: { width: 100, height: 100 } }];
  assert.equal(filterComicImagesWithFallback(onlySmall, { filterSmall: true }).length, 1, 'Should fail open when filtering would leave 0 pages');

  const comicChapters = [
    buildParsedComicChapter(1, '<img src="https://cdn.example.org/1.png"/><img src="https://cdn.example.org/2.png"/><img src="https://cdn.example.org/3.png"/><img src="https://cdn.example.org/4.png"/>')
  ];
  assert.equal(detectComicChaptersProfile(comicChapters).isComicBook, true);
  assert.equal(resolveEffectiveComicLayout({ comicLayoutMode: 'auto' }, comicChapters, { genres: ['Mangá', 'Ação'] }), 'manga-rtl');
  assert.equal(resolveEffectiveComicLayout({ comicLayoutMode: 'auto' }, comicChapters, { genres: ['Webtoon'] }), 'webtoon');
  assert.equal(resolveEffectiveComicLayout({ comicLayoutMode: 'auto' }, comicChapters, { genres: ['Comics'] }), 'comic-ltr');

  const xml = buildComicInfoXml({
    bookTitle: 'Teste Mangá',
    seriesName: 'Teste Mangá',
    seriesIndex: 2,
    metadata: { author: 'Autor', synopsis: 'Sinopse', genres: ['Mangá'], language: 'pt', startingUrl: 'https://manga.example.org/s' },
    pages: [
      { type: 'FrontCover', width: 800, height: 1200, size: 1024 },
      { type: 'Story', width: 1600, height: 1120, size: 2048 }
    ],
    comicLayoutMode: 'manga-rtl'
  });
  assert.match(xml, /<Manga>YesAndRightToLeft<\/Manga>/);
  assert.match(xml, /Type="FrontCover"/);
  assert.match(xml, /DoublePage="true"/);
});

test('findSmartContentRoot, MadaraThemeParser, and GenericHtmlParser extract lazy manga pages cleanly while skipping recommendation grids', async () => {
  const mangaHtml = `
    <html><body>
      <header><nav><a href="/series">Home</a></nav></header>
      <div class="chapter-reader-box">
        <div id="readerarea">
          <img data-echo="https://cdn.example.org/p01.jpg" src="https://cdn.example.org/loading.gif" />
          <img data-image-src="https://cdn.example.org/p02.jpg" />
          <img data-original="https://cdn.example.org/p03.jpg" />
          <img src="https://cdn.example.org/p04.jpg" />
        </div>
      </div>
      <div class="related-series">
        <a href="/series/other-1"><img src="https://cdn.example.org/thumb1.jpg"/><span>Other 1</span></a>
        <a href="/series/other-2"><img src="https://cdn.example.org/thumb2.jpg"/><span>Other 2</span></a>
        <a href="/series/other-3"><img src="https://cdn.example.org/thumb3.jpg"/><span>Other 3</span></a>
        <a href="/series/other-4"><img src="https://cdn.example.org/thumb4.jpg"/><span>Other 4</span></a>
      </div>
    </body></html>`;
  const mangaDoc = new DOMParser().parseFromString(mangaHtml, 'text/html');
  const root = findSmartContentRoot(mangaDoc);
  assert.equal(root?.id, 'readerarea');

  const san = new HtmlSanitizer({ skipImages: false }).sanitize(root, 'https://manga.example.org/ch/1');
  assert.deepEqual(
    san.images.map((i) => i.originalUrl),
    [
      'https://cdn.example.org/p01.jpg',
      'https://cdn.example.org/p02.jpg',
      'https://cdn.example.org/p03.jpg',
      'https://cdn.example.org/p04.jpg'
    ]
  );

  // GenericHtmlParser single-page loader should accept image-only manga chapters even with < 120 chars text
  const loaded = await genericHtmlParser.loadSeries('https://manga.example.org/ch/1', { extractionMode: 'auto' }, undefined, mangaDoc);
  assert.equal(loaded.chapters.length, 1);

  // Madara manga chapter with empty .text-left should fall back to .reading-content images
  const madaraManga = new DOMParser().parseFromString(
    '<html><body><div class="reading-content"><div class="text-left"></div><div class="page-break"><img data-src="https://cdn.example.org/m1.jpg"/></div></div></body></html>',
    'text/html'
  );
  const madaraRoot = madaraThemeParser.findChapterContentRoot(madaraManga);
  assert.equal(madaraRoot.className, 'reading-content');
});

test('CbzExporter packages ordered comic pages, filters decorative icons, and embeds valid ComicInfo.xml', async () => {
  const pageA = makePngBytes(800, 1200, 10);
  const spreadB = makePngBytes(1600, 1120, 20);
  const smallIcon = makePngBytes(40, 40, 30);

  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.includes('avatar.png') || s.includes('tiny-icon.png')) {
      return new Response(smallIcon, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (s.includes('spread')) {
      return new Response(spreadB, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response(pageA, { status: 200, headers: { 'content-type': 'image/png' } });
  };

  const ch1 = buildParsedComicChapter(
    1,
    '<img src="https://cdn.example.org/ch1/001.png"/><img src="https://cdn.example.org/avatar.png"/><img src="https://cdn.example.org/ch1/002-spread.png"/>',
    'Cap. 1'
  );
  const ch2 = buildParsedComicChapter(
    2,
    '<img src="https://cdn.example.org/ch2/001.png"/><img src="https://cdn.example.org/tiny-icon.png" alt="badge"/>',
    'Cap. 2'
  );

  const blob = await exporterRegistry.get('cbz').exportBook({
    metadata: {
      startingUrl: 'https://manga.example.org/obra',
      title: 'Mangá Exemplo',
      author: 'Mangaka',
      language: 'pt',
      genres: ['Mangá'],
      coverUrl: 'https://cdn.example.org/cover.png'
    },
    bookTitle: 'Mangá Exemplo',
    seriesName: 'Mangá Exemplo',
    seriesIndex: 1,
    parsedChapters: [ch1, ch2],
    options: {
      comicLayoutMode: 'manga-rtl',
      filterSmallComicImages: true,
      cbzIncludeComicInfo: true,
      restrictCoverJpeg: false,
      compressImages: false
    }
  });

  const zip = await readZipArchive(blob);
  const names = zip.entries.map((e) => e.name);
  assert.deepEqual(names, ['0000_cover.png', '0001_0001.png', '0001_0002.png', '0002_0001.png', 'ComicInfo.xml']);

  const comicInfo = zip.files.get('ComicInfo.xml').text();
  const parsedXml = new DOMParser().parseFromString(comicInfo, 'application/xml');
  assert.equal(parsedXml.querySelector('parsererror'), null);
  assert.match(comicInfo, /<PageCount>4<\/PageCount>/);
  assert.match(comicInfo, /<Manga>YesAndRightToLeft<\/Manga>/);
  assert.match(comicInfo, /Image="2" Type="Story"[^>]*ImageWidth="1600" ImageHeight="1120" DoublePage="true"/);
});

test('EpubExporter and HtmlExporter support Fixed-Layout RTL/LTR EPUB 3 and gapless Webtoon strip CSS', async () => {
  const pagePng = makePngBytes(800, 1200, 12);
  const spreadPng = makePngBytes(1600, 1100, 24);
  globalThis.fetch = async (url) =>
    new Response(String(url).includes('spread') ? spreadPng : pagePng, {
      status: 200,
      headers: { 'content-type': 'image/png' }
    });

  const ch1 = buildParsedComicChapter(
    1,
    '<img src="https://cdn.example.org/p1.png"/><img src="https://cdn.example.org/p2-spread.png"/>',
    'Chapter 1'
  );
  const fxlBlob = await exporterRegistry.get('epub').exportBook({
    metadata: {
      startingUrl: 'https://manga.example.org/s',
      title: 'FXL Manga',
      author: 'Artist',
      language: 'en',
      genres: ['Manga'],
      coverUrl: 'https://cdn.example.org/cover.png'
    },
    bookTitle: 'FXL Manga',
    parsedChapters: [ch1],
    options: {
      createEpub3: true,
      comicLayoutMode: 'manga-rtl',
      restrictCoverJpeg: false,
      compressImages: false,
      stylesheet: buildEpubStylesheet()
    }
  });
  const fxlZip = await readZipArchive(fxlBlob);
  const opf = fxlZip.files.get('OEBPS/content.opf').text();
  assert.match(opf, /<meta property="rendition:layout">pre-paginated<\/meta>/);
  assert.match(opf, /<meta property="rendition:spread">landscape<\/meta>/);
  assert.match(opf, /<spine toc="ncx" page-progression-direction="rtl">/);
  assert.match(opf, /<itemref idref="info-page" properties="rendition:layout-reflowable"\/>/);
  assert.match(opf, /<itemref idref="toc-page" properties="rendition:layout-reflowable"\/>/);
  assert.match(opf, /<itemref idref="ch_0001_p0002" properties="rendition:page-spread-center"\/>/);
  assert.ok(fxlZip.files.has('OEBPS/styles/fxl.css'));

  const page1Xhtml = fxlZip.files.get('OEBPS/text/ch_0001_p0001.xhtml').text();
  assert.match(page1Xhtml, /<meta name="viewport" content="width=800, height=1200" \/>/);

  // Webtoon gapless strip in HTML
  const wtCh = buildParsedComicChapter(1, '<img src="https://cdn.example.org/wt1.png"/>', 'Ep 1');
  const htmlBlob = await exporterRegistry.get('html').exportBook({
    metadata: { title: 'WT', author: 'A', language: 'pt', genres: ['Webtoon'], coverUrl: '' },
    bookTitle: 'WT',
    parsedChapters: [wtCh],
    options: { comicLayoutMode: 'webtoon', stylesheet: buildEpubStylesheet() }
  });
  const htmlText = await htmlBlob.text();
  assert.match(htmlText, /class="wpb-webtoon"/);
  assert.match(htmlText, /Webtoon \/ Long-Strip Vertical Reader Layout/);
});

test('CbzExporter fetches each chapter image URL only once even with compressImages and grayscaleImages enabled', async () => {
  const page = makePngBytes(800, 1200, 12);
  const fetchCounts = new Map();

  globalThis.fetch = async (url) => {
    const key = String(url);
    fetchCounts.set(key, (fetchCounts.get(key) || 0) + 1);
    return new Response(page, { status: 200, headers: { 'content-type': 'image/png' } });
  };

  const ch1 = buildParsedComicChapter(
    1,
    '<img src="https://cdn.example.org/once/001.png"/><img src="https://cdn.example.org/once/002.png"/>',
    'Cap. 1'
  );

  const blob = await exporterRegistry.get('cbz').exportBook({
    metadata: {
      startingUrl: 'https://manga.example.org/once',
      title: 'Single Fetch Manga',
      author: 'Author',
      language: 'en',
      genres: ['Manga'],
      coverUrl: ''
    },
    bookTitle: 'Single Fetch Manga',
    parsedChapters: [ch1],
    options: {
      comicLayoutMode: 'manga-rtl',
      compressImages: true,
      grayscaleImages: true,
      filterSmallComicImages: false,
      cbzIncludeComicInfo: true
    }
  });

  const zip = await readZipArchive(blob);
  assert.ok(zip.files.has('0001_0001.png'));
  assert.ok(zip.files.has('0001_0002.png'));
  assert.equal(fetchCounts.get('https://cdn.example.org/once/001.png'), 1);
  assert.equal(fetchCounts.get('https://cdn.example.org/once/002.png'), 1);
});
