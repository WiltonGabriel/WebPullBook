/**
 * EPUB front-matter & visible XHTML page templates (cover.xhtml, info.xhtml, end.xhtml, toc.xhtml)
 * plus BCP-47 language normalization and front-matter auto-detection helpers.
 */
import { escapeXml } from '../sanitizer/sanitizer.js';

export function normalizeChapterHrefKey(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return s.replace(/\/+$/, '');
  }
}

const SITE_TOC_TITLE_RX = /^(?:sum[áa]rio|[íi]ndice|table\s+of\s+contents|toc|lista\s+de\s+cap[íi]tulos|index)$/i;
const SITE_INFO_TITLE_RX = /^(?:informa[çc][õo]es|ficha\s+t[ée]cnica|sinopse|synopsis|about(?:\s+the\s+book)?|apresenta[çc][ãa]o|introdu[çc][ãa]o\s+da\s+obra)$/i;

/**
 * Detect whether an initial chapter entry appears to be a site-authored Table of Contents ('toc')
 * or Book Info/Synopsis page ('info') so automatic front-matter mode avoids duplicating it.
 */
export function detectFrontMatterChapterKind(chapter, parsedNodes = null, chapterUrlSet = null) {
  const rawTitle = String(chapter?.titleText || chapter?.displayTitle || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (rawTitle) {
    if (SITE_TOC_TITLE_RX.test(rawTitle)) return 'toc';
    if (SITE_INFO_TITLE_RX.test(rawTitle)) return 'info';
  }

  if (Array.isArray(parsedNodes) && parsedNodes.length > 0 && chapterUrlSet?.size > 0) {
    let totalTextLen = 0;
    let anchorTextLen = 0;
    let chapterLinkCount = 0;
    const matchedTargets = new Set();

    for (const root of parsedNodes) {
      if (!root) continue;
      totalTextLen += (root.textContent || '').replace(/\s+/g, '').length;
      if (root.nodeType !== 1) continue;
      const anchors =
        root.tagName?.toLowerCase() === 'a'
          ? [root, ...Array.from(root.querySelectorAll?.('a[href]') || [])]
          : Array.from(root.querySelectorAll?.('a[href]') || []);
      for (const a of anchors) {
        const href = (a.getAttribute('href') || '').trim();
        if (!href || href.startsWith('#')) continue;
        const norm = normalizeChapterHrefKey(href);
        const isInternalCh = /^ch_\d+\.xhtml(?:#.*)?$/i.test(href);
        if (isInternalCh || (norm && chapterUrlSet.has(norm))) {
          const targetKey = isInternalCh ? href.split('#')[0] : norm;
          if (!matchedTargets.has(targetKey)) {
            matchedTargets.add(targetKey);
            chapterLinkCount++;
          }
          anchorTextLen += (a.textContent || '').replace(/\s+/g, '').length;
        }
      }
    }

    if (chapterLinkCount >= 3 && anchorTextLen / Math.max(1, totalTextLen) >= 0.5) {
      return 'toc';
    }
  }
  return null;
}

export function resolveFrontMatterModes(parsedChapters = [], options = {}) {
  const infoMode =
    options.infoPageMode === 'auto' || options.infoPageMode === 'none' || options.infoPageMode === 'always'
      ? options.infoPageMode
      : options.addInfoPage === false
        ? 'none'
        : 'always';
  const tocMode =
    options.tocPageMode === 'auto' || options.tocPageMode === 'none' || options.tocPageMode === 'always'
      ? options.tocPageMode
      : options.includeTocPage === false
        ? 'none'
        : 'always';

  const chapterUrlSet = new Set(
    parsedChapters.map((pc) => normalizeChapterHrefKey(pc?.chapter?.url)).filter(Boolean)
  );
  const leadingKinds = parsedChapters.slice(0, 2).map((pc) =>
    detectFrontMatterChapterKind(pc?.chapter, pc?.nodes, chapterUrlSet)
  );
  const hasSiteInfo = leadingKinds.includes('info');
  const hasSiteToc = leadingKinds.includes('toc');

  return {
    hasInfoPage: infoMode === 'always' || (infoMode === 'auto' && !hasSiteInfo),
    includeTocPage: tocMode === 'always' || (tocMode === 'auto' && !hasSiteToc && parsedChapters.length > 1),
    leadingKinds
  };
}

export function normalizeBcp47Language(raw, fallback = 'pt') {
  const normalized = String(raw || '')
    .trim()
    .replace(/_/g, '-');
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(normalized)) {
    return normalized;
  }
  return fallback;
}

export function getBookLocaleLabels(lang, uiLang = '') {
  const rawLang = String(lang || '').trim();
  const norm = rawLang ? normalizeBcp47Language(rawLang, '') : '';
  let isEn;
  if (/^en(?:-|$)/i.test(norm)) {
    isEn = true;
  } else if (/^pt(?:-|$)/i.test(norm)) {
    isEn = false;
  } else if (!norm) {
    isEn = /^en(?:-|$)/i.test(String(uiLang || '').trim());
  } else {
    isEn = !/^pt(?:-|$)/i.test(String(uiLang || '').trim());
  }
  return isEn
    ? {
        isEn: true,
        cover: 'Cover',
        coverOf: (t) => `Cover — ${t}`,
        author: 'Author',
        language: 'Language',
        chaptersInFile: 'Chapters in this file',
        genres: 'Genres',
        source: 'Source',
        synopsis: 'Synopsis',
        info: 'Information',
        toc: 'Table of Contents',
        start: 'Start',
        endOfBook: 'End of Book',
        thankYou: 'Thank you for reading!',
        chapterWord: (n) => (n === 1 ? 'chapter' : 'chapters'),
        generatedWith: 'Generated with WebPullBook'
      }
    : {
        isEn: false,
        cover: 'Capa',
        coverOf: (t) => `Capa — ${t}`,
        author: 'Autor',
        language: 'Idioma',
        chaptersInFile: 'Capítulos neste arquivo',
        genres: 'Gêneros',
        source: 'Fonte',
        synopsis: 'Sinopse',
        info: 'Informações',
        toc: 'Sumário',
        start: 'Início',
        endOfBook: 'Fim do Livro',
        thankYou: 'Obrigado por ler!',
        chapterWord: (n) => (n === 1 ? 'capítulo' : 'capítulos'),
        generatedWith: 'Gerado com WebPullBook'
      };
}

export function buildCoverXhtml({ title, coverHref, useSvg = false, epub3 = true, lang = '', uiLang = '' }) {
  const labels = getBookLocaleLabels(lang, uiLang);
  const safeLang = normalizeBcp47Language(lang, 'pt');
  const doctype = epub3
    ? '<!DOCTYPE html>'
    : '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  const htmlAttrs = epub3
    ? ` xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}"`
    : '';

  const bodyContent = useSvg
    ? `<div class="svg_outer"><div class="svg_inner"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" height="100%" preserveAspectRatio="xMidYMid meet" version="1.1" viewBox="0 0 1000 1400" width="100%"><image width="1000" height="1400" xlink:href="${escapeXml(coverHref)}"/></svg></div></div>`
    : `<div class="svg_outer"><div class="svg_inner"><img src="${escapeXml(coverHref)}" alt="${escapeXml(labels.coverOf(title))}" /></div></div>`;

  const metaTag = epub3
    ? '<meta charset="utf-8" />'
    : '<meta http-equiv="Content-Type" content="application/xhtml+xml; charset=utf-8" />';

  return `<?xml version="1.0" encoding="utf-8"?>
${doctype}
<html xmlns="http://www.w3.org/1999/xhtml"${htmlAttrs}>
<head>
  ${metaTag}
  <title>${escapeXml(labels.coverOf(title))}</title>
  <link rel="stylesheet" type="text/css" href="../styles/stylesheet.css" />
</head>
<body>
  ${bodyContent}
</body>
</html>`;
}

export function buildInfoXhtml({ metadata, bookTitle, chapterCount, epub3, options = {} }) {
  const labels = getBookLocaleLabels(metadata?.language, options?.uiLang);
  const safeLang = normalizeBcp47Language(metadata?.language, 'pt');
  const doctype = epub3
    ? '<!DOCTYPE html>'
    : '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  const htmlAttrs = epub3
    ? ` xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}"`
    : '';

  const showTitle = options.infoShowTitle !== false;
  const showAuthor = options.infoShowAuthor !== false;
  const showGenres = options.infoShowGenres !== false;
  const showSource = options.infoShowSource !== false;
  const showSynopsis = options.infoShowSynopsis !== false;
  const customHeading = String(options.infoPageTitle || '').trim();
  const displayHeading = customHeading || bookTitle;

  const synParas = showSynopsis
    ? (metadata.synopsis || '')
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${escapeXml(p)}</p>`)
        .join('\n    ')
    : '';

  const metaLines = [];
  if (showAuthor) {
    metaLines.push(`<p><strong>${labels.author}:</strong> ${escapeXml(metadata.author || '<unknown>')}</p>`);
    metaLines.push(`<p><strong>${labels.language}:</strong> ${escapeXml(metadata.language || 'pt')}</p>`);
    metaLines.push(`<p><strong>${labels.chaptersInFile}:</strong> ${chapterCount}</p>`);
  }
  if (showGenres && metadata.genres?.length) {
    metaLines.push(`<p><strong>${labels.genres}:</strong> ${escapeXml(metadata.genres.join(', '))}</p>`);
  }
  if (showSource && metadata.startingUrl) {
    const rawSource = String(metadata.startingUrl).trim();
    if (/^https?:\/\//i.test(rawSource)) {
      metaLines.push(
        `<p><strong>${labels.source}:</strong> <a href="${escapeXml(rawSource)}">${escapeXml(rawSource)}</a></p>`
      );
    } else {
      metaLines.push(`<p><strong>${labels.source}:</strong> ${escapeXml(rawSource)}</p>`);
    }
  }

  const metaBox = metaLines.length > 0
    ? `  <div class="info-box info-meta">\n    ${metaLines.join('\n    ')}\n  </div>\n`
    : '';
  const headingBlock = showTitle ? `  <h1>${escapeXml(displayHeading)}</h1>\n` : '';
  const synopsisBlock = synParas
    ? `  <h2>${labels.synopsis}</h2>\n  <div class="synopsis">\n    ${synParas}\n  </div>\n`
    : '';
  const fallbackBlock =
    !headingBlock && !metaBox && !synopsisBlock ? `  <p>${escapeXml(displayHeading)}</p>\n` : '';

  const metaTag = epub3
    ? '<meta charset="utf-8" />'
    : '<meta http-equiv="Content-Type" content="application/xhtml+xml; charset=utf-8" />';

  return `<?xml version="1.0" encoding="utf-8"?>
${doctype}
<html xmlns="http://www.w3.org/1999/xhtml"${htmlAttrs}>
<head>
  ${metaTag}
  <title>${escapeXml(customHeading || `${labels.info} — ${bookTitle}`)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/stylesheet.css" />
</head>
<body>
${headingBlock}${metaBox}${synopsisBlock}${fallbackBlock}</body>
</html>`;
}

export function buildEndXhtml({ metadata, bookTitle, chapterCount, epub3, options = {} }) {
  const safeLang = normalizeBcp47Language(metadata?.language, 'pt');
  const doctype = epub3
    ? '<!DOCTYPE html>'
    : '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  const htmlAttrs = epub3
    ? ` xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}"`
    : '';

  const labels = getBookLocaleLabels(metadata?.language, options?.uiLang);
  const defaultHeading = labels.endOfBook;
  const defaultMessage = labels.thankYou;

  const heading = String(options.endPageTitle || '').trim() || defaultHeading;
  const rawMessage = String(options.endPageMessage ?? '').trim();
  const messageText = rawMessage || defaultMessage;
  const showSummary = options.endShowSummary !== false;
  const showSource = options.endShowSource !== false;
  const showGenerator = options.endShowGenerator !== false;

  const messageParas = messageText
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `      <p>${escapeXml(line)}</p>`)
    .join('\n');

  const metaLines = [];
  if (showSummary) {
    const capWord = labels.chapterWord(chapterCount);
    metaLines.push(`      <p><strong>${escapeXml(bookTitle)}</strong></p>`);
    metaLines.push(
      `      <p>${labels.author}: ${escapeXml(metadata?.author || '<unknown>')} • ${chapterCount} ${capWord}</p>`
    );
  }
  if (showSource && metadata?.startingUrl && /^https?:\/\//i.test(metadata.startingUrl)) {
    metaLines.push(
      `      <p>${labels.source}: <a href="${escapeXml(metadata.startingUrl)}">${escapeXml(metadata.startingUrl)}</a></p>`
    );
  }

  const metaBlock =
    metaLines.length > 0 ? `    <div class="end-meta">\n${metaLines.join('\n')}\n    </div>\n` : '';
  const dateStr = new Date().toISOString().slice(0, 10);
  const colophonBlock = showGenerator
    ? `    <p class="end-colophon">${labels.generatedWith} • ${dateStr}</p>\n`
    : '';

  const metaTag = epub3
    ? '<meta charset="utf-8" />'
    : '<meta http-equiv="Content-Type" content="application/xhtml+xml; charset=utf-8" />';

  return `<?xml version="1.0" encoding="utf-8"?>
${doctype}
<html xmlns="http://www.w3.org/1999/xhtml"${htmlAttrs}>
<head>
  ${metaTag}
  <title>${escapeXml(heading)} — ${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/stylesheet.css" />
</head>
<body>
  <div class="end-page">
    <hr class="end-divider" />
    <h1>${escapeXml(heading)}</h1>
    <div class="end-message">
${messageParas}
    </div>
${metaBlock}${colophonBlock}    <hr class="end-divider" />
  </div>
</body>
</html>`;
}

export function buildVolumeDividerXhtml({ volumeLabel, bookTitle, lang = 'pt', epub3 = true }) {
  const safeLang = normalizeBcp47Language(lang, 'pt');
  const doctype = epub3
    ? '<!DOCTYPE html>'
    : '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  const htmlAttrs = epub3
    ? ` xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}"`
    : '';
  const metaTag = epub3
    ? '<meta charset="utf-8" />'
    : '<meta http-equiv="Content-Type" content="application/xhtml+xml; charset=utf-8" />';

  return `<?xml version="1.0" encoding="utf-8"?>
${doctype}
<html xmlns="http://www.w3.org/1999/xhtml"${htmlAttrs}>
<head>
  ${metaTag}
  <title>${escapeXml(volumeLabel)} — ${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/stylesheet.css" />
</head>
<body>
  <div class="volume-divider">
    <hr class="end-divider" />
    <h1>${escapeXml(volumeLabel)}</h1>
    <p class="volume-divider-book">${escapeXml(bookTitle)}</p>
    <hr class="end-divider" />
  </div>
</body>
</html>`;
}

export function buildVisibleTocXhtml({
  bookTitle,
  lang = 'pt',
  epub3 = true,
  tocHeading,
  coverLabel: _coverLabel = 'Capa',
  hasCoverPage: _hasCoverPage = false,
  hasInfoPage,
  infoLabel,
  hasEndPage = false,
  endLabel = 'Fim do Livro',
  tocGroups
}) {
  const items = [];
  if (hasInfoPage) {
    items.push(`      <p class="toc-item"><a href="info.xhtml">${escapeXml(infoLabel)}</a></p>`);
  }

  const relHref = (href) => String(href || '').replace(/^text\//, '');
  const useGroups = Array.isArray(tocGroups) && tocGroups.length > 1 && tocGroups.some((g) => Boolean(g?.volume));
  if (useGroups) {
    for (const grp of tocGroups) {
      if (!grp.items?.length) continue;
      const volHref = relHref(grp.dividerHref || grp.items[0].href);
      items.push(`      <h2 class="toc-volume"><a href="${escapeXml(volHref)}">${escapeXml(grp.volume)}</a></h2>`);
      items.push('      <div class="toc-group">');
      for (const rec of grp.items) {
        items.push(`        <p class="toc-item"><a href="${escapeXml(relHref(rec.href))}">${escapeXml(rec.navTitle)}</a></p>`);
      }
      items.push('      </div>');
    }
  } else {
    for (const grp of tocGroups) {
      for (const rec of grp.items) {
        items.push(`      <p class="toc-item"><a href="${escapeXml(relHref(rec.href))}">${escapeXml(rec.navTitle)}</a></p>`);
      }
    }
  }
  if (hasEndPage) {
    items.push(`      <p class="toc-item"><a href="end.xhtml">${escapeXml(endLabel)}</a></p>`);
  }

  const safeLang = normalizeBcp47Language(lang, 'pt');
  const doctype = epub3
    ? '<!DOCTYPE html>'
    : '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  const htmlAttrs = epub3
    ? ` xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}"`
    : '';
  const metaTag = epub3
    ? '<meta charset="utf-8" />'
    : '<meta http-equiv="Content-Type" content="application/xhtml+xml; charset=utf-8" />';

  return `<?xml version="1.0" encoding="utf-8"?>
${doctype}
<html xmlns="http://www.w3.org/1999/xhtml"${htmlAttrs}>
<head>
  ${metaTag}
  <title>${escapeXml(tocHeading)} — ${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/stylesheet.css" />
</head>
<body>
  <div class="toc-page">
    <h1>${escapeXml(tocHeading)}</h1>
    <div class="toc-list">
${items.join('\n')}
    </div>
  </div>
</body>
</html>`;
}

export function buildEpub2TocXhtml(args) {
  return buildVisibleTocXhtml({ ...args, epub3: false });
}
