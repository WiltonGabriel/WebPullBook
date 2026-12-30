import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  buildOutputPath,
  detectPuaObfuscation,
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  extractVolumeLabel,
  generateCssSelector,
  normalizeAuthorName,
  normalizeFullwidthDigits,
  sanitizePathSegment,
  stripSynopsisDisclaimer,
  toHighResCoverUrl
} from '../../src/core/parser-engine.js';

let restoreDom;

beforeEach(() => {
  restoreDom = installDomGlobals();
});

afterEach(() => {
  restoreDom();
});

test('buildOutputPath and sanitizePathSegment handle custom root folders, presets, tokens, and unsafe segments', () => {
  assert.equal(sanitizePathSegment('..'), '');
  assert.equal(sanitizePathSegment('  Nome.. '), 'Nome');
  assert.equal(sanitizePathSegment('CON'), '_CON');

  assert.equal(
    buildOutputPath({
      baseFilename: 'Crônica',
      title: 'Crônica',
      author: 'Ana',
      extension: 'epub',
      options: {}
    }),
    'WebPullBook/Crônica/Crônica.epub'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Crônica',
      title: 'Fate/Stay Night',
      author: 'Nasu',
      extension: 'epub',
      options: {
        rootFolderName: 'Biblioteca/LightNovels',
        folderLayout: 'root-author-title'
      }
    }),
    'Biblioteca/LightNovels/Nasu/Fate_Stay Night/Crônica.epub'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Livro',
      title: 'Livro',
      author: 'Autor',
      extension: 'html',
      options: { rootFolderName: 'MeusLivros', folderLayout: 'root-format-title' }
    }),
    'MeusLivros/HTML/Livro/Livro.html'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Livro',
      title: 'Livro',
      extension: 'epub',
      options: { rootFolderName: 'Leitura', folderLayout: 'root-only' }
    }),
    'Leitura/Livro.epub'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Livro',
      title: 'Livro',
      author: 'Autor',
      extension: 'epub',
      options: { folderLayout: 'title-only', rootFolderName: 'Ignored' }
    }),
    'Livro/Livro.epub'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Livro',
      title: 'Livro',
      extension: 'epub',
      options: { subfolder: false }
    }),
    'Livro.epub'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Saga',
      title: 'Saga',
      author: 'João',
      volumeLabel: 'Volume 02',
      language: 'pt',
      extension: 'epub',
      options: {
        rootFolderName: '../../Hacks',
        folderLayout: 'custom',
        customFolderTemplate: '%Language%/%Author%/%Title%/%Volume%'
      }
    }),
    'pt/João/Saga/Volume 02/Saga - Volume 02.epub'
  );

  assert.equal(
    buildOutputPath({
      baseFilename: 'Saga',
      title: 'Saga',
      author: 'João',
      volumeLabel: '',
      language: 'pt',
      extension: 'epub',
      options: {
        folderLayout: 'custom',
        customFolderTemplate: '../%Author%/%Volume%/%Title%'
      }
    }),
    'João/Saga/Saga.epub'
  );
});

test('generateCssSelector produces reusable list, content, and exclude selectors', () => {
  const doc = new DOMParser().parseFromString(
    `<html><body>
      <main id="reader-shell">
        <ul class="chapters-nav">
          <li><a href="/c1">Capítulo 1</a></li>
          <li><a href="/c2">Capítulo 2</a></li>
          <li><a href="/c3">Capítulo 3</a></li>
        </ul>
        <article class="chapter-body">
          <div class="promo-banner active">Anúncio</div>
          <p class="story-line">Era uma vez.</p>
        </article>
      </main>
    </body></html>`,
    'text/html'
  );

  const firstLink = doc.querySelector('.chapters-nav a');
  const articleEl = doc.querySelector('.chapter-body');
  const adBanner = doc.querySelector('.promo-banner');

  const listSel = generateCssSelector(firstLink, 'list');
  assert.equal(listSel, 'ul.chapters-nav a');
  assert.equal(doc.querySelectorAll(listSel).length, 3);

  const contentSel = generateCssSelector(articleEl, 'content');
  assert.equal(contentSel, 'article.chapter-body');
  assert.equal(doc.querySelectorAll(contentSel).length, 1);

  const excludeSel = generateCssSelector(adBanner, 'exclude');
  assert.equal(excludeSel, 'div.promo-banner');
  assert.equal(doc.querySelectorAll(excludeSel).length, 1);
});

test('toHighResCoverUrl unwraps Jetpack proxy and strips resize and numeric w/h query params', () => {
  assert.equal(
    toHighResCoverUrl('https://i0.wp.com/example.com/uploads/cover.jpg?resize=200,300&w=200'),
    'https://example.com/uploads/cover.jpg'
  );
  assert.equal(
    toHighResCoverUrl('https://cdn.example.org/img/cover.webp?w=300&h=450&token=abc&w=auto'),
    'https://cdn.example.org/img/cover.webp?token=abc&w=auto'
  );
  assert.equal(
    toHighResCoverUrl('https://cdn.example.org/img/cover.jpg?resize=600,900&h=900'),
    'https://cdn.example.org/img/cover.jpg'
  );
});

test('buildOutputPath replaces tokens single-pass and sanitizePathSegment strips separators even when removeIllegal=false', () => {
  const pathStr = buildOutputPath({
    baseFilename: 'Crônica',
    title: '%Author% Chronicles',
    author: 'Author Real',
    extension: 'epub',
    options: {
      folderLayout: 'custom',
      customFolderTemplate: '%Title%/%Author%',
      customFilename: '%Filename%'
    }
  });
  assert.equal(pathStr, '%Author% Chronicles/Author Real/Crônica.epub');
  assert.equal(sanitizePathSegment('dir/sub\\file\x00name', false), 'dir_sub_file_name');
  assert.equal(sanitizePathSegment('CON.epub', true), '_CON.epub');
  assert.equal(extractVolumeLabel('', 'Book - 03: Arrival'), 'Volume 03');
  assert.equal(extractVolumeLabel('', 'Livro - 02: Partida'), 'Volume 02');
});

test('ensureAscendingChapterOrder preserves ascending multi-digit sequences without prefix misreads', () => {
  const chs = [
    { url: 'https://e.org/c2', displayTitle: 'Chapter 2', numText: '2' },
    { url: 'https://e.org/c10', displayTitle: 'Chapter 10', numText: '10' },
    { url: 'https://e.org/c11', displayTitle: 'Chapter 11', numText: '11' }
  ];
  const reversed = [...chs].reverse();
  const ordered = ensureAscendingChapterOrder(reversed);
  assert.deepEqual(ordered.map((c) => c.numText), ['2', '10', '11']);
});

test('stripSynopsisDisclaimer and extractCleanSynopsis remove aggregator/DMCA tails without cutting story text', () => {
  const withInlineNotice =
    'Um estudante viajou para outro mundo e tornou-se rei. AVISO Esta obra foi traduzida por terceiros e divulgada sem autorização prévia. Se você possui os direitos legais sobre a obra, solicite a remoção.';
  assert.equal(
    stripSynopsisDisclaimer(withInlineNotice),
    'Um estudante viajou para outro mundo e tornou-se rei.'
  );

  const storyWithWordAviso =
    'Ele recebeu um aviso da guilda dizendo que o portal abriria ao amanhecer.';
  assert.equal(stripSynopsisDisclaimer(storyWithWordAviso), storyWithWordAviso);

  const doc = new DOMParser().parseFromString(
    `<div class="syn">
      <p>Primeiro parágrafo da sinopse.</p>
      <p>Segundo parágrafo com um aviso real da trama.</p>
      <p>AVISO Esta novel foi traduzida pela Equipe X sem autorização prévia.</p>
      <p>Texto extra depois do aviso que não deve aparecer.</p>
    </div>`,
    'text/html'
  );
  assert.equal(
    extractCleanSynopsis(doc.querySelector('.syn')),
    'Primeiro parágrafo da sinopse.\n\nSegundo parágrafo com um aviso real da trama.'
  );
});

test('normalizeAuthorName deduplicates aliases and drops pure CJK/Hangul tokens only when Latin name exists', () => {
  assert.equal(normalizeAuthorName('Ni Cang Tian, 逆苍天'), 'Ni Cang Tian');
  assert.equal(normalizeAuthorName('Chocolion, Qi Peijia, 齐佩甲'), 'Chocolion, Qi Peijia');
  assert.equal(normalizeAuthorName('Shin Noah, 신노아'), 'Shin Noah');
  assert.equal(normalizeAuthorName('Shen Tian Yi (神天衣)'), 'Shen Tian Yi');
  assert.equal(normalizeAuthorName('Author A, author a'), 'Author A');
  assert.equal(normalizeAuthorName('逆苍天'), '逆苍天');
  assert.equal(normalizeAuthorName('Alice Smith, Bob Jones'), 'Alice Smith, Bob Jones');
});

test('extractCleanSynopsis preserves line breaks for <br> tags inside paragraphs', () => {
  const doc = new DOMParser().parseFromString(
    `<div class="syn">
      <p>I saw the ending of the game.<br>But when I woke up, I was inside it.<br><br>Now I must clear it!</p>
    </div>`,
    'text/html'
  );
  assert.equal(
    extractCleanSynopsis(doc.querySelector('.syn')),
    'I saw the ending of the game.\nBut when I woke up, I was inside it.\nNow I must clear it!'
  );
});

test('CJK helpers handle fullwidth digits, chapter/URL ordering, volume labels, and PUA obfuscation', () => {
  assert.equal(normalizeFullwidthDigits('０話・１２３'), '0話・123');
  assert.equal(extractVolumeLabel('第一巻：試練'), 'Volume 01');
  assert.equal(extractVolumeLabel('第2巻'), 'Volume 02');
  assert.equal(extractVolumeLabel('１０巻'), 'Volume 10');

  const cjkDesc = [
    { url: 'https://e.org/1416262_10.html', displayTitle: '第10章 Ten' },
    { url: 'https://e.org/1416262_2.html', displayTitle: '第2章 Two' },
    { url: 'https://e.org/1416262_1.html', displayTitle: '第1章 One' }
  ];
  assert.deepEqual(
    ensureAscendingChapterOrder(cjkDesc).map((c) => c.url),
    ['https://e.org/1416262_1.html', 'https://e.org/1416262_2.html', 'https://e.org/1416262_10.html']
  );

  const jpFullwidth = [
    { url: 'https://e.org/n/3/', displayTitle: '２話 Two' },
    { url: 'https://e.org/n/2/', displayTitle: '１話 One' },
    { url: 'https://e.org/n/1/', displayTitle: '０話 Zero' }
  ];
  assert.deepEqual(
    ensureAscendingChapterOrder(jpFullwidth).map((c) => c.displayTitle),
    ['０話 Zero', '１話 One', '２話 Two']
  );

  const queryEpisodes = [
    { url: 'https://e.org/list?title_no=1&episode_no=12', displayTitle: 'Ep' },
    { url: 'https://e.org/list?title_no=1&episode_no=2', displayTitle: 'Ep' },
    { url: 'https://e.org/list?title_no=1&episode_no=1', displayTitle: 'Ep' }
  ];
  assert.deepEqual(
    ensureAscendingChapterOrder(queryEpisodes).map((c) => c.url),
    [
      'https://e.org/list?title_no=1&episode_no=1',
      'https://e.org/list?title_no=1&episode_no=2',
      'https://e.org/list?title_no=1&episode_no=12'
    ]
  );

  const obfuscated = '陈舟\uE50F\uE53D\uE4D5\uE428\uE4F3\uE4BD忆，停留\uE3E9末\uE40C\uE417片猩红\uE4F3天空\uE50F\uE53D。';
  const puaRes = detectPuaObfuscation(obfuscated);
  assert.equal(puaRes.isObfuscated, true);
  assert.ok(puaRes.puaCount >= 10);

  const clean = detectPuaObfuscation('天启历1455年，神龙帝国，东海市第一中学。');
  assert.equal(clean.isObfuscated, false);
  assert.equal(clean.puaCount, 0);
});

test('cleanChapterDisplayTitle un-glues badge/label spans, deduplicates numbers, and adds URL number when missing', async () => {
  const { cleanChapterDisplayTitle, normalizeAuthorName } = await import('../../src/core/parser-engine.js');
  const { extractChaptersWithDeclarativeRule } = await import('../../src/core/parser/declarative-rule.js');

  assert.equal(
    cleanChapterDisplayTitle('1Chapter 1Villainous Wealth at the Start', 'https://novel.example/chapter-1/'),
    'Chapter 1 Villainous Wealth at the Start'
  );
  assert.equal(
    cleanChapterDisplayTitle('10 Chapter 10 Wear Your Green Hat Well', 'https://novel.example/chapter-10/'),
    'Chapter 10 Wear Your Green Hat Well'
  );
  assert.equal(
    cleanChapterDisplayTitle('Villainous Wealth at the Start', 'https://novel.example/chapter-1/'),
    '1 — Villainous Wealth at the Start'
  );
  assert.equal(cleanChapterDisplayTitle('Prologue', 'https://novel.example/chapter-0/'), 'Prologue');
  assert.equal(
    cleanChapterDisplayTitle('12 One-sided Slaughter', 'https://novel.example/chapter-12/'),
    '12 One-sided Slaughter'
  );
  assert.equal(normalizeAuthorName('Xerzxesxs View profile →'), 'Xerzxesxs');
  assert.equal(normalizeAuthorName('Autor Teste Ver perfil »'), 'Autor Teste');

  const doc = new DOMParser().parseFromString(
    `<html><body><ul><li><a href="/novel/book/chapter-1/"><span>1</span><span>Chapter 1</span><span>Villainous Wealth at the Start</span></a></li><li><a href="/novel/book/chapter-2/"><span>Awakening the Villain System</span></a></li></ul></body></html>`,
    'text/html'
  );
  const res = extractChaptersWithDeclarativeRule(doc, 'https://novel.example/novel/book/', {
    listSelector: 'ul li a'
  });
  assert.equal(res.chapters[0].displayTitle, 'Chapter 1 Villainous Wealth at the Start');
  assert.equal(res.chapters[1].displayTitle, '2 — Awakening the Villain System');
});
