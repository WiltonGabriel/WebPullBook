import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  HtmlSanitizer,
  XHTML_NS,
  escapeXml,
  extractHiddenClassesFromStyles,
  sanitizeChapterContent,
  serializeChapterXhtml,
  stripInvalidXmlChars
} from '../../src/core/sanitizer/sanitizer.js';

let restoreDom;

beforeEach(() => {
  restoreDom = installDomGlobals();
});

afterEach(() => {
  restoreDom();
});

function parseHtmlBodyFragment(html) {
  const doc = new DOMParser().parseFromString(`<html><body><div id="root">${html}</div></body></html>`, 'text/html');
  return doc.querySelector('#root');
}

test('HtmlSanitizer preserves semantic formatting and maps inline styles to wpb-* classes', () => {
  const root = parseHtmlBodyFragment(`
    <p style="text-align: center; font-weight: bold;">Título Interno</p>
    <p style="font-style: italic; text-decoration: underline; color: #ff0000; font-size: 14px;">Texto estilizado</p>
    <p><big>Grande</big> <small>Pequeno</small> <font size="2">Legado</font></p>
    <center><p>Centralizado</p></center>
    <blockquote><p>Citação</p></blockquote>
    <table><tr><th colspan="2">Cabeçalho</th></tr><tr><td>A</td><td rowspan="2">B</td></tr></table>
  `);

  const { xmlDoc, nodes } = sanitizeChapterContent(root, 'https://example.com/cap-1');
  const xhtml = serializeChapterXhtml({
    title: 'Capítulo 1',
    subtitle: 'Subtítulo',
    xmlDoc,
    nodes,
    epub3: true
  });

  // Strict XML parse must succeed with zero parsererror
  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  assert.match(xhtml, /class="wpb-center wpb-bold"/);
  assert.match(xhtml, /class="wpb-italic wpb-underline"/);
  assert.match(xhtml, /class="wpb-lg"/);
  assert.match(xhtml, /class="wpb-sm"/);
  assert.match(xhtml, /<div class="wpb-center">/);
  assert.match(xhtml, /colspan="2"/);
  assert.match(xhtml, /rowspan="2"/);
  // Raw style attributes and fixed px/colors must NOT leak
  assert.doesNotMatch(xhtml, /style="/);
  assert.doesNotMatch(xhtml, /#ff0000/);
  assert.doesNotMatch(xhtml, /14px/);
  assert.equal(parsed.documentElement.getAttribute('xmlns'), XHTML_NS);
});

test('HtmlSanitizer strips XSS vectors, dangerous protocols, and unsafe attributes', () => {
  const root = parseHtmlBodyFragment(`
    <script>window.pwn = true;</script>
    <style>body { background: url(javascript:alert(1)); }</style>
    <iframe srcdoc="<script>alert(1)</script>"></iframe>
    <svg onload="alert(1)"><script>alert(2)</script></svg>
    <object data="evil.swf"></object>
    <embed src="evil.swf">
    <p onclick="alert(1)" onmouseover="steal()" style="background: expression(alert(1))">Texto seguro</p>
    <a href="javascript:alert(1)" onclick="alert(2)">Link malicioso</a>
    <a href="data:text/html,<script>alert(1)</script>">Link data HTML</a>
    <a href="https://example.com/ok" onclick="evil()">Link válido</a>
    <img src="javascript:alert(1)" onerror="alert(2)" alt="XSS img">
    <img data-src="data:text/html,<script>alert(1)</script>" alt="Bad data img">
    <img src="data:image/svg+xml,<svg onload=alert(1)>" alt="SVG data img">
    <img data-lazy-src="/assets/ok.png" onerror="alert(1)" alt="Imagem legítima">
  `);

  const { xmlDoc, nodes, images } = sanitizeChapterContent(root, 'https://example.com/obra/cap-1');
  const xhtml = serializeChapterXhtml({
    title: 'Teste XSS',
    xmlDoc,
    nodes,
    epub3: true
  });

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  assert.doesNotMatch(xhtml, /<script/i);
  assert.doesNotMatch(xhtml, /<iframe/i);
  assert.doesNotMatch(xhtml, /<svg/i);
  assert.doesNotMatch(xhtml, /<object/i);
  assert.doesNotMatch(xhtml, /<embed/i);
  assert.doesNotMatch(xhtml, /javascript:/i);
  assert.doesNotMatch(xhtml, /data:text\/html/i);
  assert.doesNotMatch(xhtml, /\bonclick=/i);
  assert.doesNotMatch(xhtml, /\bonerror=/i);
  assert.doesNotMatch(xhtml, /\bonload=/i);
  assert.doesNotMatch(xhtml, /\bonmouseover=/i);

  // Malicious href unwrapped to text content, safe link preserved
  assert.match(xhtml, /Link malicioso/);
  assert.match(xhtml, /Link data HTML/);
  assert.match(xhtml, /<a href="https:\/\/example\.com\/ok">Link válido<\/a>/);

  // Only the legitimate image survives
  assert.equal(images.length, 1);
  assert.equal(images[0].originalUrl, 'https://example.com/assets/ok.png');
});

test('HtmlSanitizer handles invalid excludeSelector, hidden/ad/nav elements, skipImages, and zero-width chars', () => {
  const root = parseHtmlBodyFragment(`
    <div hidden>Oculto</div>
    <p style="display: none">Escondido CSS</p>
    <div class="ads">Anúncio</div>
    <div class="naveg"><a href="/prev">Capítulo Anterior</a> | <a href="/next">Próximo Capítulo</a></div>
    <p class="author-note">Nota removida</p>
    <p>Texto\u200b com\ufeff largura zero</p>
    <img src="https://example.com/pic.jpg" alt="Foto">
  `);

  const sanitizer = new HtmlSanitizer({
    skipImages: true,
    removeNavLinks: true,
    excludeSelector: '.author-note'
  });
  const res = sanitizer.sanitize(root, 'https://example.com/cap-2');
  const text = res.nodes.map((n) => n.textContent).join(' ');

  assert.doesNotMatch(text, /Oculto/);
  assert.doesNotMatch(text, /Escondido CSS/);
  assert.doesNotMatch(text, /Anúncio/);
  assert.doesNotMatch(text, /Próximo Capítulo/);
  assert.doesNotMatch(text, /Nota removida/);
  assert.match(text, /Texto com largura zero/);
  assert.equal(res.images.length, 0);

  // Invalid CSS excludeSelector must not throw
  const invalidSelSan = new HtmlSanitizer({ excludeSelector: 'div[[[invalid' });
  const res2 = invalidSelSan.sanitize(parseHtmlBodyFragment('<p>Conteúdo resiliente</p>'), 'https://example.com/c');
  assert.equal(res2.nodes.length, 1);
  assert.equal(res2.nodes[0].textContent, 'Conteúdo resiliente');
});

test('serializeChapterXhtml emits XHTML 1.1 head meta for EPUB 2 and escapes XML chars', () => {
  const root = parseHtmlBodyFragment('<p>A &amp; B &lt; C</p>');
  const { xmlDoc, nodes } = sanitizeChapterContent(root, 'https://example.com/ch');
  const xhtml2 = serializeChapterXhtml({
    title: 'Cap <1> & "Teste"',
    xmlDoc,
    nodes,
    epub3: false
  });

  assert.match(xhtml2, /XHTML 1\.1/);
  assert.match(xhtml2, /http-equiv="Content-Type"/);
  assert.doesNotMatch(xhtml2, /<meta charset=/);
  assert.equal((xhtml2.match(/<\?xml/g) || []).length, 1);
  assert.equal(escapeXml(`a&b<c>"d"'e'`), 'a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
});

test('extractHiddenClassesFromStyles detects top-level hidden classes while ignoring @media rules', () => {
  const doc = new DOMParser().parseFromString(`
    <html><head><style>
      .decoyA { display: none; speak: never; }
      .decoyB, .decoyC { visibility: hidden; }
      @media print { .printHidden { display: none; } }
    </style></head><body>
      <div id="root">
        <p class="decoyA">Watermark A</p>
        <p class="decoyB">Watermark B</p>
        <p class="printHidden">Visible in reader</p>
      </div>
    </body></html>`, 'text/html');

  const hiddenClasses = extractHiddenClassesFromStyles(doc);
  assert.equal(hiddenClasses.has('decoyA'), true);
  assert.equal(hiddenClasses.has('decoyB'), true);
  assert.equal(hiddenClasses.has('decoyC'), true);
  assert.equal(hiddenClasses.has('printHidden'), false);

  const res = sanitizeChapterContent(doc.querySelector('#root'), 'https://example.com/ch', { hiddenClasses });
  const text = res.nodes.map((n) => n.textContent).join(' ');
  assert.doesNotMatch(text, /Watermark A/);
  assert.doesNotMatch(text, /Watermark B/);
  assert.match(text, /Visible in reader/);
});

test('HtmlSanitizer preserves referenced intra-chapter footnote anchors and drops unreferenced bookmarks', () => {
  const root = parseHtmlBodyFragment(`
    <h3><a name="_Toc452663782"></a>Seção 1</h3>
    <p>Texto com nota<a id="nota1v"></a><a href="#nota1">¹</a> e âncora órfã<a id="unused"></a>.</p>
    <hr>
    <p><a id="nota1"></a><a href="#nota1v">1</a> – Explicação da nota.</p>
  `);

  const { xmlDoc, nodes } = sanitizeChapterContent(root, 'https://example.com/cap-1');
  const xhtml = serializeChapterXhtml({
    title: 'Notas',
    xmlDoc,
    nodes,
    epub3: true
  });

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  assert.match(xhtml, /<a id="nota1v"(?:\s*\/>|><\/a>)<a href="#nota1">¹<\/a>/);
  assert.match(xhtml, /<a id="nota1"(?:\s*\/>|><\/a>)<a href="#nota1v">1<\/a>/);
  assert.doesNotMatch(xhtml, /_Toc452663782/);
  assert.doesNotMatch(xhtml, /id="unused"/);
});

test('serializeChapterXhtml converts footnote targets to EPUB 3 pop-up aside elements when popupFootnotes=true', () => {
  const root = parseHtmlBodyFragment(`
    <p>Texto principal<a id="fnref1"></a><a href="#fn1">[1]</a> com detalhes.</p>
    <p id="fn1"><a href="#fnref1">1</a> – Detalhe da nota de rodapé.</p>
  `);

  const { xmlDoc, nodes } = sanitizeChapterContent(root, 'https://example.com/cap-1');
  const xhtml = serializeChapterXhtml({
    title: 'Notas Pop-up',
    xmlDoc,
    nodes,
    epub3: true,
    popupFootnotes: true
  });

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  assert.match(xhtml, /xmlns:epub="http:\/\/www\.idpf\.org\/2007\/ops"/);
  assert.match(xhtml, /epub:type="noteref"/);
  assert.match(xhtml, /<aside\b[^>]*epub:type="footnote"[^>]*id="fn1"/);

  // Ensure ID is not duplicated on both <aside> and inner elements
  const fn1Matches = xhtml.match(/\bid="fn1"/g) || [];
  assert.equal(fn1Matches.length, 1);
});

test('serializeChapterXhtml keeps <ol>/<ul> valid by nesting EPUB 3 footnote <aside> inside <li> without nested <p>', () => {
  const root = parseHtmlBodyFragment(`
    <p>Trecho com notas<sup><a id="fnref1" href="#fn1">1</a></sup> e<sup><a id="fnref2" href="#fn2">2</a></sup>.</p>
    <ol>
      <li id="fn1">Nota inline simples <a href="#fnref1">↩</a></li>
      <li id="fn2"><p>Nota já embrulhada em parágrafo <a href="#fnref2">↩</a></p></li>
    </ol>
  `);

  const { xmlDoc, nodes } = sanitizeChapterContent(root, 'https://example.com/cap-fn');
  const xhtml = serializeChapterXhtml({
    title: 'Notas em Lista',
    xmlDoc,
    nodes,
    epub3: true,
    popupFootnotes: true
  });

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  // <ol> must contain only <li> children, never direct <aside> children
  assert.equal(parsed.querySelector('ol > aside'), null);
  const listItems = parsed.querySelectorAll('ol > li');
  assert.equal(listItems.length, 2);
  assert.equal(listItems[0].querySelector('aside[id="fn1"] > p') !== null, true);
  assert.equal(listItems[1].querySelector('aside[id="fn2"] > p') !== null, true);
  // Never nest <p> inside <p>
  assert.equal(parsed.querySelector('p p'), null);
  assert.equal((xhtml.match(/epub:type="noteref"/g) || []).length, 2);
  assert.equal((xhtml.match(/epub:type="footnote"/g) || []).length, 2);
});

test('HtmlSanitizer resolves srcset, picture sources, skips 1x1 placeholders, and keeps lazy images with hidden classes', () => {
  const root = parseHtmlBodyFragment(`
    <p>
      <img
        class="lazyload"
        src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
        data-srcset="https://cdn.example.com/art-400.jpg 400w, https://cdn.example.com/art-1600.jpg 1600w"
        alt="HiRes"
      />
    </p>
    <picture>
      <source srcset="https://cdn.example.com/pic-1x.webp 1x, https://cdn.example.com/pic-2x.webp 2x" />
      <img src="/static/blank.gif" alt="PictureArt" />
    </picture>
  `);

  const res = sanitizeChapterContent(root, 'https://example.com/ch/1', {
    hiddenClasses: new Set(['lazyload'])
  });
  assert.equal(res.images.length, 2);
  assert.equal(res.images[0].originalUrl, 'https://cdn.example.com/art-1600.jpg');
  assert.equal(res.images[1].originalUrl, 'https://cdn.example.com/pic-2x.webp');
});

test('HtmlSanitizer strips adjacent nextPrevUrls, decodes __cf_email__, converts wp-block-spacer, unwraps blocks in inline tags, deduplicates leading heading, and upgrades thumb links', () => {
  const root = parseHtmlBodyFragment(`
    <h2>Capítulo 5: A Ponte</h2>
    <p><a href="https://example.com/cap-4">← A Floresta Sombria</a> | <a href="https://example.com/cap-6">O Castelo →</a></p>
    <p>Contato: <a class="__cf_email__" data-cfemail="7a1b1e1713143a1f021b170a161f54191517">[email&#160;protected]</a></p>
    <div class="wp-block-spacer" style="height:40px"></div>
    <span aria-hidden="true">Decoy hidden icon</span>
    <span><p>Parágrafo dentro de span inválido</p></span>
    <p><a href="https://cdn.example.com/full-art.jpg"><img src="https://cdn.example.com/thumb-art-300x200.jpg" alt="Cena"/></a></p>
  `);

  const res = sanitizeChapterContent(root, 'https://example.com/cap-5', {
    nextPrevUrls: ['https://example.com/cap-4', 'https://example.com/cap-6'],
    chapterTitle: 'Capítulo 5: A Ponte'
  });

  const xhtml = serializeChapterXhtml({
    title: 'Capítulo 5: A Ponte',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true
  });

  // Duplicate leading <h2> removed (only the serialized chapter-title <h2> remains)
  assert.equal((xhtml.match(/Capítulo 5: A Ponte/g) || []).length, 2, 'Title appears only in <title> and <h2 class="chapter-title">');
  // Adjacent chapter links removed even with custom chapter-name text
  assert.doesNotMatch(xhtml, /A Floresta Sombria/);
  assert.doesNotMatch(xhtml, /O Castelo/);
  // Cloudflare obfuscated email decoded ("admin@example.com")
  assert.match(xhtml, /admin@example\.com/);
  // wp-block-spacer converted to <hr />
  assert.match(xhtml, /<hr\s*\/>/);
  // aria-hidden decoy stripped
  assert.doesNotMatch(xhtml, /Decoy hidden icon/);
  // Block <p> unwrapped out of inline <span>
  assert.doesNotMatch(xhtml, /<span>\s*<p>/);
  assert.match(xhtml, /<p>Parágrafo dentro de span inválido<\/p>/);
  // Wrapping <a href="full-art.jpg"> promoted with fallback to thumbnail
  assert.equal(res.images.length, 1);
  assert.equal(res.images[0].originalUrl, 'https://cdn.example.com/full-art.jpg');
  assert.equal(res.images[0].fallbackUrl, 'https://cdn.example.com/thumb-art-300x200.jpg');
});

test('HtmlSanitizer and serializeChapterXhtml strip invalid XML chars, parse comma srcset, map u/s, prune dangling refs, and normalize EPUB 2', () => {
  const dirtyStr = `Hello\x00\x0B\uFFFEWorld${String.fromCharCode(0xd800)}!`;
  assert.equal(stripInvalidXmlChars(dirtyStr), 'HelloWorld!');
  assert.equal(escapeXml('A\x01&\x0CB'), 'A&amp;B');

  // Encode UTF-8 string "olá@ex.org" with key 0x42 for __cf_email__
  const utf8Bytes = new TextEncoder().encode('olá@ex.org');
  const cfHex = '42' + Array.from(utf8Bytes, (b) => (b ^ 0x42).toString(16).padStart(2, '0')).join('');

  const root = parseHtmlBodyFragment(`
    <p>Text\x00with control char <u>underlined</u> <s>struck</s> and <a data-cfemail="${cfHex}">[email]</a>.</p>
    <p><a href="#kept">Kept Note</a> and <a href="#dropped-unused">Dangling Note</a></p>
    <p id="kept">Real footnote target <a href="#ref-back">↩</a></p>
    <div id="dropped-unused" style="display:none">Hidden content</div>
    <figure><img src="https://cdn.example.com/sm.jpg" srcset="https://res.cloudinary.com/demo/image/upload/w_900,f_auto/art.jpg 2x, https://res.cloudinary.com/demo/image/upload/w_300,f_auto/art.jpg 1x" alt="Art\x07" /><figcaption>Caption text</figcaption></figure>
    <blockquote>Quote inline text</blockquote>
  `);

  const res = sanitizeChapterContent(root, 'https://example.com/ch1');
  const xhtmlEpub2 = serializeChapterXhtml({
    title: '\x00',
    subtitle: '',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: false,
    popupFootnotes: false
  });
  // Calling serializeChapterXhtml twice must stay idempotent even without EPUB 3 pop-up notes
  const xhtmlEpub2Again = serializeChapterXhtml({
    title: 'Chapter',
    subtitle: '',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true,
    popupFootnotes: true
  });

  assert.doesNotMatch(xhtmlEpub2, /[\x00-\x08\x0B\x0C\x0E-\x1F]/);
  assert.match(xhtmlEpub2, /olá@ex\.org/);
  assert.match(xhtmlEpub2, /class="wpb-underline"/);
  assert.match(xhtmlEpub2, /class="wpb-strike"/);
  assert.doesNotMatch(xhtmlEpub2, /<\/?u\b|<\/?s\b/i);
  assert.match(xhtmlEpub2, /w_900,f_auto\/art\.jpg/);
  assert.match(xhtmlEpub2, /alt="Art"/);
  assert.match(xhtmlEpub2, /<a href="#kept">/);
  assert.doesNotMatch(xhtmlEpub2, /href="#dropped-unused"/);
  assert.match(xhtmlEpub2, /class="wpb-figure"/);
  assert.match(xhtmlEpub2, /class="wpb-figcaption"/);
  assert.doesNotMatch(xhtmlEpub2, /<figure|<figcaption|xmlns:epub/);
  assert.match(xhtmlEpub2, /<blockquote><p>Quote inline text<\/p><\/blockquote>/);
  assert.doesNotMatch(xhtmlEpub2Again, /<aside[^>]+id="ref-back"/);
});

test('HtmlSanitizer strips Sphinx/MkDocs heading permalink anchors while preserving footnotes and prose pilcrows', () => {
  const root = parseHtmlBodyFragment(`
    <h1>Guide Title<a class="headerlink" href="#guide-title" title="Link to this heading">¶</a></h1>
    <h2>Section One<a class="anchorjs-link" href="#section-one">#</a></h2>
    <h3>Subsection<a href="#subsection">¶</a></h3>
    <p>Keep footnote <a href="#fn1">[1]</a> and paragraph mark ¶ in prose.</p>
    <p id="fn1">Footnote body <a href="#fnref1">↩</a></p>
  `);

  const res = sanitizeChapterContent(root, 'https://docs.example.org/tutorial/');
  const xhtml = serializeChapterXhtml({
    title: 'Guide Title',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true
  });

  assert.doesNotMatch(xhtml, /headerlink|anchorjs-link/);
  assert.match(xhtml, /<h2>Section One<\/h2>/);
  assert.match(xhtml, /<h3>Subsection<\/h3>/);
  assert.match(xhtml, /href="#fn1"[^>]*>\[1\]<\/a>/);
  assert.match(xhtml, /paragraph mark ¶ in prose/);
});

test('HtmlSanitizer converts <br>-separated loose prose and giant <p> blocks into individual <p> paragraphs while preserving short poems', () => {
  const longLines = Array.from(
    { length: 6 },
    (_, i) => `Parágrafo longo número ${i + 1} com conteúdo narrativo suficiente para ultrapassar o limite de bloco único no tradutor.`
  );
  const root = parseHtmlBodyFragment(`
    <div id="loose-wrap">Primeiro bloco solto.<br><br>Segundo bloco solto com <i>ênfase</i>.<br><br>Terceiro bloco solto.</div>
    <p id="giant-p" class="wpb-left">${longLines.join('<br>')}</p>
    <p id="poem-p">Verso um curto<br>Verso dois curto<br>Verso três curto</p>
    <p id="fn-p">Texto antes.<br><br>Nota <a id="ref-br" href="#fn-br">[1]</a> depois.</p>
    <p id="fn-br">Rodapé preservado <a href="#ref-br">↩</a></p>
  `);

  const res = sanitizeChapterContent(root, 'https://example.com/br-prose');
  const xhtml = serializeChapterXhtml({
    title: 'Parágrafos Br',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true
  });

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  const pTexts = Array.from(parsed.querySelectorAll('.chapter-content p')).map((p) => p.textContent.trim());
  assert.ok(pTexts.includes('Primeiro bloco solto.'));
  assert.ok(pTexts.includes('Segundo bloco solto com ênfase.'));
  assert.ok(pTexts.includes('Terceiro bloco solto.'));
  for (const line of longLines) {
    assert.ok(pTexts.includes(line), `Expected split paragraph: ${line}`);
  }
  // Short poem stays a single <p> with <br>
  const poemEl = parsed.querySelector('#poem-p');
  assert.ok(poemEl);
  assert.equal(poemEl.querySelectorAll('br').length, 2);

  // IDs must never be duplicated on split <p> elements
  assert.equal(parsed.querySelectorAll('#loose-wrap').length, 1);
  assert.equal(parsed.querySelectorAll('#giant-p').length, 1);
  assert.equal(parsed.querySelectorAll('#fn-p').length, 1);
  assert.equal(parsed.querySelectorAll('#ref-br').length, 1);
  assert.equal(parsed.querySelectorAll('#fn-br').length, 1);
});

test('HtmlSanitizer preserves inline prose links matching nav patterns or nextPrevUrls while stripping standalone nav links', () => {
  const root = parseHtmlBodyFragment(`
    <p id="prose-nav">The <a href="https://example.com/02.html">next chapter</a> will start tying these expressions together.</p>
    <p id="prose-url">Recall from <a href="https://example.com/cap-4">earlier events</a> that the gate was sealed.</p>
    <p id="standalone-p"><a href="https://example.com/cap-6">Next Chapter</a></p>
    <div id="direct-wrap"><p>Body paragraph.</p><a href="https://example.com/cap-6">Próximo Capítulo</a></div>
  `);

  const res = sanitizeChapterContent(root, 'https://example.com/cap-5', {
    nextPrevUrls: ['https://example.com/cap-4', 'https://example.com/cap-6', 'https://example.com/02.html']
  });

  const xhtml = serializeChapterXhtml({
    title: 'Prose Nav Preservation',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true
  });

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);

  const bodyText = parsed.body?.textContent || '';
  assert.match(bodyText, /The next chapter will start tying/);
  assert.match(bodyText, /Recall from earlier events that the gate/);
  assert.doesNotMatch(bodyText, /Next Chapter/);
  assert.doesNotMatch(bodyText, /Próximo Capítulo/);
  assert.match(bodyText, /Body paragraph\./);
});

test('HtmlSanitizer preserves table <caption> elements instead of unwrapping bare text inside <table>', () => {
  const root = parseHtmlBodyFragment(`
    <table>
      <caption>Orbital periods</caption>
      <thead><tr><th>Body</th><th>Period</th></tr></thead>
      <tbody><tr><td>Earth</td><td>1 year</td></tr></tbody>
    </table>
  `);
  const res = sanitizeChapterContent(root, 'https://example.com/wiki/Solar_System');
  const xhtml = serializeChapterXhtml({
    title: 'Solar System',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true
  });
  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);
  assert.equal(parsed.querySelector('table > caption')?.textContent?.trim(), 'Orbital periods');
});

test('serializeChapterXhtml removes redundant descendant XHTML xmlns while keeping root and epub namespace', () => {
  const root = parseHtmlBodyFragment(`
    <div>
      <p>Primeiro parágrafo.</p>
      <p>Segundo parágrafo.</p>
      <p>Texto com literal xmlns="http://www.w3.org/1999/xhtml" em exemplo.</p>
    </div>
  `);
  const res = sanitizeChapterContent(root, 'https://example.com/ch-xmlns');
  const xhtml = serializeChapterXhtml({
    title: 'Namespace Test',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true,
    lang: 'pt'
  });

  const tagMatches = xhtml.match(/<[^>]*xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"[^>]*>/g) || [];
  assert.equal(tagMatches.length, 1, 'Only the root <html> element should declare XHTML xmlns');
  assert.match(tagMatches[0], /^<html\b/);
  assert.match(xhtml, /xmlns:epub="http:\/\/www\.idpf\.org\/2007\/ops"/);
  assert.match(xhtml, /xml:lang="pt"/);
  assert.match(xhtml, /literal xmlns="http:\/\/www\.w3\.org\/1999\/xhtml" em exemplo/);

  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);
});

test('HtmlSanitizer normalizes excessive non-breaking and horizontal spaces in prose but preserves pre/code', () => {
  const root = parseHtmlBodyFragment(`
    <p>Olá,\u00a0\u00a0mundo\u00a0<b>bravo</b> \u00a0<i>novo</i>.</p>
    <pre>a\u00a0\u00a0   b</pre>
    <p>Inline: <code>x\u00a0\u00a0  y</code>.</p>
  `);
  const res = sanitizeChapterContent(root, 'https://example.com/ch-nbsp');
  const xhtml = serializeChapterXhtml({
    title: 'Whitespace Test',
    xmlDoc: res.xmlDoc,
    nodes: res.nodes,
    epub3: true
  });
  const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
  assert.equal(parsed.querySelector('parsererror'), null);
  const paras = parsed.querySelectorAll('p');
  assert.equal(paras[0].textContent, 'Olá, mundo bravo novo.');
  assert.equal(parsed.querySelector('pre')?.textContent, 'a\u00a0\u00a0   b');
  assert.equal(parsed.querySelector('code')?.textContent, 'x\u00a0\u00a0  y');
});

test('HtmlSanitizer splits newline-delimited prose, handles ruby for EPUB 3/2, strips ads/watermarks, and skips bg_transparency.png', () => {
  const nlText = [
    'First paragraph of newline-separated chapter prose with enough words and clear punctuation to pass the threshold.',
    'Second paragraph continuing the narrative cleanly inside a single paragraph tag without any break tags.',
    'Third paragraph advancing the scene toward the horizon as the travelers gather their supplies for the night.',
    'Fourth closing paragraph completing the section smoothly with clear dialogue and vivid description.'
  ].join('\n');

  const root = parseHtmlBodyFragment(`
    <p data-lnt-prose="">${nlText}</p>
    <div id="novelBody">${nlText}</div>
    <p><ruby>恩恵<rp>(</rp><rt>ギフト</rt><rp>)</rp></ruby>を発動した。</p>
    <div class="ad-container" aria-label="Advertisement">Sponsored link</div>
    <div id="bookmark_save_toaster">Saved notification</div>
    <div role="dialog">Login modal</div>
    <div class="cs-reader-end-watermark" data-nosnippet="">Read this on Example.net</div>
    <img src="https://static.example.com/image/bg_transparency.png" data-url="https://cdn.example.com/page-01.jpg" alt="Page 1">
    <nav><a href="https://example.com/2/">次へ</a></nav>
  `);
  const res = sanitizeChapterContent(root, 'https://example.com/1/');
  assert.equal(res.images.length, 1);
  assert.equal(res.images[0].originalUrl, 'https://cdn.example.com/page-01.jpg');

  const xhtml3 = serializeChapterXhtml({ title: 'Test', xmlDoc: res.xmlDoc, nodes: res.nodes, epub3: true });
  const parsed3 = new DOMParser().parseFromString(xhtml3, 'application/xhtml+xml');
  assert.equal(parsed3.querySelector('parsererror'), null);
  assert.ok(parsed3.querySelector('ruby rt'), 'EPUB 3 must preserve <ruby><rt>');
  assert.ok(parsed3.querySelectorAll('p').length >= 8, 'Both single <p> and raw <div> newline blocks must split into <p>');
  assert.doesNotMatch(parsed3.body.textContent, /Sponsored link|Saved notification|Login modal|Read this on Example\.net|次へ/);

  const res2 = sanitizeChapterContent(root, 'https://example.com/1/');
  const xhtml2 = serializeChapterXhtml({ title: 'Test', xmlDoc: res2.xmlDoc, nodes: res2.nodes, epub3: false });
  const parsed2 = new DOMParser().parseFromString(xhtml2, 'application/xhtml+xml');
  assert.equal(parsed2.querySelector('parsererror'), null);
  assert.equal(parsed2.querySelector('ruby'), null, 'EPUB 2 must convert <ruby> to valid XHTML 1.1 spans');
  assert.match(parsed2.body.textContent, /恩恵\s*\(ギフト\)/);
});

test('HtmlSanitizer strips repeated leading chapter titles (3x headings, wrapped header, punctuation diffs) without touching prose', () => {
  const root = new DOMParser().parseFromString(
    `<article>
      <div class="chapter-header">
        <h1>Chapter 1: Villainous Wealth at the Start</h1>
      </div>
      <h2>Chapter 1 Villainous Wealth at the Start</h2>
      <p>Chapter 1</p>
      <p>Chapter 1: Villainous Wealth at the Start</p>
      <p>The morning bell echoed across the courtyard as the story finally began.</p>
      <p>Chapter 1: Villainous Wealth at the Start was only the beginning of his quiet ambition.</p>
    </article>`,
    'text/html'
  ).body.firstElementChild;

  const res = sanitizeChapterContent(root, 'https://novel.example/ch-1', {
    chapterTitle: 'Chapter 1: Villainous Wealth at the Start'
  });
  const texts = res.nodes.map((n) => n.textContent.trim()).filter(Boolean);
  assert.deepEqual(texts, [
    'The morning bell echoed across the courtyard as the story finally began.',
    'Chapter 1: Villainous Wealth at the Start was only the beginning of his quiet ambition.'
  ]);
});
