/**
 * Build e-reader-friendly EPUB CSS without locking body font-family/px font-size
 * unless the user explicitly selects a font override.
 */
export function buildEpubStylesheet({
  fontFamily = 'reader-default',
  textAlign = 'justify',
  lineHeight = 1.55,
  paragraphIndent = false
} = {}) {
  const fontRule =
    fontFamily === 'serif'
      ? '  font-family: Georgia, "Times New Roman", serif;\n'
      : fontFamily === 'sans'
        ? '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;\n'
        : '';

  const pMargin = paragraphIndent ? '0.15em 0' : '0.55em 0';
  const pIndent = paragraphIndent ? '  text-indent: 1.4em;\n' : '';
  const safeLineHeight = Math.min(2.4, Math.max(1.1, Number(lineHeight) || 1.55));
  const safeAlign = textAlign === 'left' ? 'left' : 'justify';

  return `body {
  margin: 2% 4%;
  line-height: ${safeLineHeight};
${fontRule}}
h1 {
  font-size: 1.55em;
  font-weight: bold;
  text-align: center;
  margin: 1.2em 0 0.7em;
  line-height: 1.25;
}
h2, h2.chapter-title {
  font-size: 1.35em;
  font-weight: bold;
  text-align: center;
  margin: 1.1em 0 0.6em;
  line-height: 1.25;
}
h3, h4, h5, h6 {
  font-size: 1.15em;
  font-weight: bold;
  text-align: center;
  margin: 1em 0 0.5em;
  line-height: 1.3;
}
.chapter-subtitle {
  font-size: 1.05em;
  text-align: center;
  font-style: italic;
  opacity: 0.85;
  margin-top: -0.3em;
  margin-bottom: 1.4em;
}
p {
  margin: ${pMargin};
  text-align: ${safeAlign};
${pIndent}  overflow-wrap: break-word;
}
b, strong, .wpb-bold { font-weight: bold; }
i, em, .wpb-italic { font-style: italic; }
u, .wpb-underline { text-decoration: underline; }
s, del, .wpb-strike { text-decoration: line-through; }
small, .wpb-sm { font-size: 0.85em; }
.wpb-lg { font-size: 1.2em; }
.wpb-mono, code, pre { font-family: monospace; }
.wpb-center { text-align: center; text-indent: 0; }
.wpb-right { text-align: right; text-indent: 0; }
.wpb-left { text-align: left; }
blockquote {
  margin: 0.9em 1.2em;
  padding-left: 0.85em;
  border-left: 3px solid #888;
  font-style: italic;
}
code { font-size: 0.9em; }
pre {
  font-size: 0.88em;
  white-space: pre-wrap;
  margin: 0.8em 0;
  padding: 0.6em;
  border: 1px solid #999;
}
ul, ol {
  margin: 0.6em 0;
  padding-left: 1.6em;
}
li { margin: 0.25em 0; }
nav#toc ol, .toc-list, .toc-group {
  list-style-type: none;
  margin: 0.4em 0;
  padding-left: 0;
}
nav#toc ol ol {
  padding-left: 1.2em;
}
.toc-page h1 {
  margin-bottom: 0.9em;
}
.toc-item {
  margin: 0.3em 0;
  text-align: left;
  text-indent: 0;
  line-height: 1.4;
}
.toc-group {
  margin: 0.25em 0 0.9em;
  padding-left: 1em;
}
.toc-group .toc-item {
  margin: 0.22em 0;
}
.toc-volume {
  font-size: 1.15em;
  font-weight: bold;
  text-align: left;
  text-indent: 0;
  margin: 1.1em 0 0.35em;
  line-height: 1.3;
}
.toc-item a, .toc-volume a {
  text-decoration: none;
}
.volume-divider {
  text-align: center;
  margin: 35% auto 0;
  padding: 1.2em 1em;
}
.volume-divider h1 {
  margin: 0.4em 0;
}
.volume-divider-book {
  text-align: center;
  text-indent: 0;
  font-size: 0.92em;
  opacity: 0.78;
  margin: 0.4em 0 0;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin: 0.8em 0;
  font-size: 0.92em;
}
th, td {
  border: 1px solid #888;
  padding: 0.35em 0.5em;
}
img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  margin: 0.8em auto;
}
.info-box {
  border: 1px solid #999;
  padding: 0.8em 1em;
  margin: 1em 0;
}
.info-meta p {
  text-align: left;
  text-indent: 0;
  margin: 0.3em 0;
}
.end-page {
  text-align: center;
  margin: 2.5em auto 1.5em;
  padding: 1.2em 1em;
}
.end-divider {
  width: 35%;
  margin: 1.2em auto;
  border: none;
  border-top: 1px solid #888;
}
.end-message p {
  text-align: center;
  text-indent: 0;
  font-style: italic;
  margin: 0.6em 0;
}
.end-meta {
  border-top: 1px solid #999;
  border-bottom: 1px solid #999;
  padding: 0.75em 0.8em;
  margin: 1.4em auto;
}
.end-meta p {
  text-align: center;
  text-indent: 0;
  margin: 0.3em 0;
  font-size: 0.92em;
}
.end-colophon {
  text-align: center;
  text-indent: 0;
  font-size: 0.82em;
  opacity: 0.78;
  margin-top: 1.6em;
}
div.svg_outer {
  display: block;
  margin: 0;
  padding: 0;
  text-align: center;
}
div.svg_inner {
  display: block;
  text-align: center;
}
hr {
  border: none;
  border-top: 1px solid #888;
  margin: 1.2em 0;
}
`;
}

export const DEFAULT_EPUB_CSS = buildEpubStylesheet();
