/**
 * Pure XML/XHTML template builders for EPUB 2 & EPUB 3 package/navigation documents
 * (`nav.xhtml`, `toc.ncx`, `content.opf`) plus front-matter template re-exports.
 */
import { escapeXml } from '../sanitizer/sanitizer.js';
import {
  buildCoverXhtml,
  buildEndXhtml,
  buildEpub2TocXhtml,
  buildInfoXhtml,
  buildVisibleTocXhtml,
  buildVolumeDividerXhtml,
  detectFrontMatterChapterKind,
  getBookLocaleLabels,
  normalizeBcp47Language,
  normalizeChapterHrefKey,
  resolveFrontMatterModes
} from './epub-frontmatter-templates.js';

export {
  buildCoverXhtml,
  buildEndXhtml,
  buildEpub2TocXhtml,
  buildInfoXhtml,
  buildVisibleTocXhtml,
  buildVolumeDividerXhtml,
  detectFrontMatterChapterKind,
  getBookLocaleLabels,
  normalizeBcp47Language,
  normalizeChapterHrefKey,
  resolveFrontMatterModes
};

export function shouldUseVolumeGroups(tocGroups) {
  return Array.isArray(tocGroups) && tocGroups.length > 1 && tocGroups.some((g) => Boolean(g?.volume));
}

export function groupTocByVolume(chapterRecords, groupNestedVolumes) {
  if (!groupNestedVolumes) {
    return [{ volume: null, items: chapterRecords }];
  }
  const groups = [];
  let current = null;
  for (const rec of chapterRecords) {
    const vol = rec.chapter.volume || 'Volume 01';
    if (!current || current.volume !== vol) {
      current = { volume: vol, items: [] };
      groups.push(current);
    }
    current.items.push(rec);
  }
  return groups;
}

export function buildNavXhtml({
  bookTitle,
  lang,
  tocHeading = 'Sumário',
  coverLabel = 'Capa',
  startLabel = 'Início',
  infoLabel = 'Informações',
  hasEndPage = false,
  endLabel = 'Fim do Livro',
  includeTocPage = true,
  hasCoverPage,
  hasInfoPage,
  startHref = '',
  tocGroups
}) {
  const items = [];
  if (hasInfoPage) {
    items.push(`      <li><a href="text/info.xhtml">${escapeXml(infoLabel)}</a></li>`);
  }

  if (shouldUseVolumeGroups(tocGroups)) {
    for (const grp of tocGroups) {
      if (!grp.items?.length) continue;
      const volHref = grp.dividerHref || grp.items[0].href;
      items.push(`      <li><a href="${escapeXml(volHref)}">${escapeXml(grp.volume)}</a>\n        <ol>`);
      for (const rec of grp.items) {
        items.push(`          <li><a href="${escapeXml(rec.href)}">${escapeXml(rec.navTitle)}</a></li>`);
      }
      items.push('        </ol>\n      </li>');
    }
  } else {
    for (const grp of tocGroups) {
      for (const rec of grp.items) {
        items.push(`      <li><a href="${escapeXml(rec.href)}">${escapeXml(rec.navTitle)}</a></li>`);
      }
    }
  }
  if (hasEndPage) {
    items.push(`      <li><a href="text/end.xhtml">${escapeXml(endLabel)}</a></li>`);
  }

  const safeLang = normalizeBcp47Language(lang, 'pt');
  const landmarkItems = [];
  if (hasCoverPage) {
    landmarkItems.push(`      <li><a epub:type="cover" href="text/cover.xhtml">${escapeXml(coverLabel)}</a></li>`);
  }
  if (includeTocPage) {
    landmarkItems.push(`      <li><a epub:type="toc" href="text/toc.xhtml">${escapeXml(tocHeading)}</a></li>`);
  }
  const effectiveStartHref = startHref || tocGroups[0]?.items?.[0]?.href || '';
  if (effectiveStartHref) {
    landmarkItems.push(`      <li><a epub:type="bodymatter" href="${escapeXml(effectiveStartHref)}">${escapeXml(startLabel)}</a></li>`);
  }
  const landmarksBlock = landmarkItems.length > 0
    ? `\n  <nav epub:type="landmarks" id="landmarks" hidden="hidden">\n    <ol>\n${landmarkItems.join('\n')}\n    </ol>\n  </nav>`
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(tocHeading)} — ${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="styles/stylesheet.css" />
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>${escapeXml(tocHeading)}</h1>
    <ol>
${items.join('\n')}
    </ol>
  </nav>${landmarksBlock}
</body>
</html>`;
}

export function buildTocNcx({
  uuid,
  bookTitle,
  coverLabel: _coverLabel = 'Capa',
  hasCoverPage: _hasCoverPage = false,
  hasInfoPage,
  infoLabel = 'Informações',
  hasEndPage = false,
  endLabel = 'Fim do Livro',
  tocGroups
}) {
  let playOrder = 1;
  const navPoints = [];
  let maxDepth = 1;

  if (hasInfoPage) {
    navPoints.push(`    <navPoint id="nav-info" playOrder="${playOrder++}">
      <navLabel><text>${escapeXml(infoLabel)}</text></navLabel>
      <content src="text/info.xhtml"/>
    </navPoint>`);
  }

  const useGroups = shouldUseVolumeGroups(tocGroups);
  if (useGroups) {
    maxDepth = 2;
    let volIdx = 1;
    for (const grp of tocGroups) {
      if (!grp.items?.length) continue;
      const volHref = grp.dividerHref || grp.items[0].href;
      // Distinct volume divider pages get their own strictly increasing playOrder so
      // MOBI/AZW3 converters never drop the first chapter of each volume.
      const vp = grp.dividerHref ? playOrder++ : playOrder;
      const children = grp.items
        .map((rec) => {
          const p = playOrder++;
          return `      <navPoint id="${escapeXml(rec.id)}" playOrder="${p}">
        <navLabel><text>${escapeXml(rec.navTitle)}</text></navLabel>
        <content src="${escapeXml(rec.href)}"/>
      </navPoint>`;
        })
        .join('\n');
      navPoints.push(`    <navPoint id="nav-vol-${volIdx++}" playOrder="${vp}">
      <navLabel><text>${escapeXml(grp.volume)}</text></navLabel>
      <content src="${escapeXml(volHref)}"/>
${children}
    </navPoint>`);
    }
  } else {
    for (const grp of tocGroups) {
      for (const rec of grp.items) {
        navPoints.push(`    <navPoint id="${escapeXml(rec.id)}" playOrder="${playOrder++}">
      <navLabel><text>${escapeXml(rec.navTitle)}</text></navLabel>
      <content src="${escapeXml(rec.href)}"/>
    </navPoint>`);
      }
    }
  }
  if (hasEndPage) {
    navPoints.push(`    <navPoint id="nav-end" playOrder="${playOrder++}">
      <navLabel><text>${escapeXml(endLabel)}</text></navLabel>
      <content src="text/end.xhtml"/>
    </navPoint>`);
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${escapeXml(uuid)}"/>
    <meta name="dtb:depth" content="${maxDepth}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(bookTitle)}</text></docTitle>
  <navMap>
${navPoints.join('\n')}
  </navMap>
</ncx>`;
}

export function buildContentOpf({
  uuid,
  bookTitle,
  seriesName,
  seriesIndex,
  author,
  language,
  genres = [],
  synopsis,
  sourceUrl,
  epub3,
  coverItem,
  hasCoverPage,
  coverUsesSvg = false,
  hasInfoPage,
  hasEndPage = false,
  includeTocPage = true,
  coverLabel = 'Capa',
  tocHeading = 'Sumário',
  startLabel = 'Início',
  startHref = '',
  fixedLayout = false,
  pageProgressionDirection = 'default',
  chapterRecords,
  spineRecords = null,
  imageRecords
}) {
  const version = epub3 ? '3.0' : '2.0';
  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const pubDate = modifiedIso.slice(0, 10);
  const activeSpineRecords = Array.isArray(spineRecords) && spineRecords.length > 0 ? spineRecords : chapterRecords;
  const isFxl = Boolean(epub3 && fixedLayout);

  const manifestItems = [
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '    <item id="css" href="styles/stylesheet.css" media-type="text/css"/>'
  ];
  if (isFxl) {
    manifestItems.push('    <item id="fxl-css" href="styles/fxl.css" media-type="text/css"/>');
  }
  if (epub3) {
    manifestItems.push('    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  }
  if (includeTocPage) {
    manifestItems.push('    <item id="toc-page" href="text/toc.xhtml" media-type="application/xhtml+xml"/>');
  }
  if (coverItem) {
    const props = epub3 ? ' properties="cover-image"' : '';
    manifestItems.push(`    <item id="cover-image" href="${escapeXml(coverItem.href)}" media-type="${escapeXml(coverItem.mime)}"${props}/>`);
  }
  if (hasCoverPage) {
    const coverPageProps = epub3 && coverUsesSvg ? ' properties="svg"' : '';
    manifestItems.push(`    <item id="cover-page" href="text/cover.xhtml" media-type="application/xhtml+xml"${coverPageProps}/>`);
  }
  if (hasInfoPage) {
    manifestItems.push('    <item id="info-page" href="text/info.xhtml" media-type="application/xhtml+xml"/>');
  }
  for (const img of imageRecords) {
    manifestItems.push(`    <item id="${escapeXml(img.id)}" href="${escapeXml(img.href)}" media-type="${escapeXml(img.mime)}"/>`);
  }
  for (const ch of activeSpineRecords) {
    manifestItems.push(`    <item id="${escapeXml(ch.id)}" href="${escapeXml(ch.href)}" media-type="application/xhtml+xml"/>`);
  }
  if (hasEndPage) {
    manifestItems.push('    <item id="end-page" href="text/end.xhtml" media-type="application/xhtml+xml"/>');
  }

  const spineItems = [];
  if (hasCoverPage) spineItems.push('    <itemref idref="cover-page"/>');
  if (hasInfoPage) {
    spineItems.push(
      isFxl ? '    <itemref idref="info-page" properties="rendition:layout-reflowable"/>' : '    <itemref idref="info-page"/>'
    );
  }
  if (includeTocPage) {
    spineItems.push(
      isFxl ? '    <itemref idref="toc-page" properties="rendition:layout-reflowable"/>' : '    <itemref idref="toc-page"/>'
    );
  }
  for (const rec of activeSpineRecords) {
    const props = [];
    if (isFxl && rec.reflowable) props.push('rendition:layout-reflowable');
    if (isFxl && rec.pageSpread) props.push(rec.pageSpread);
    const propsAttr = props.length > 0 ? ` properties="${escapeXml(props.join(' '))}"` : '';
    spineItems.push(`    <itemref idref="${escapeXml(rec.id)}"${propsAttr}/>`);
  }
  if (hasEndPage) {
    spineItems.push(
      isFxl ? '    <itemref idref="end-page" properties="rendition:layout-reflowable"/>' : '    <itemref idref="end-page"/>'
    );
  }

  const safeLang = normalizeBcp47Language(language, 'pt');
  const parsedSeriesIdx = Number(seriesIndex);
  const safeSeriesIndex = Number.isFinite(parsedSeriesIdx) && parsedSeriesIdx > 0 ? String(parsedSeriesIdx) : '1';
  const epub3SeriesMeta = epub3 && seriesName
    ? `\n    <meta property="belongs-to-collection" id="series-col">${escapeXml(seriesName)}</meta>\n    <meta refines="#series-col" property="collection-type">series</meta>\n    <meta refines="#series-col" property="group-position">${escapeXml(safeSeriesIndex)}</meta>`
    : '';

  const coverMeta = coverItem ? '\n    <meta name="cover" content="cover-image"/>' : '';
  const modifiedMeta = epub3 ? `\n    <meta property="dcterms:modified">${modifiedIso}</meta>` : '';
  const fxlMeta = isFxl
    ? '\n    <meta property="rendition:layout">pre-paginated</meta>\n    <meta property="rendition:orientation">auto</meta>\n    <meta property="rendition:spread">landscape</meta>'
    : '';
  const descTag = synopsis ? `\n    <dc:description>${escapeXml(synopsis)}</dc:description>` : '';
  const subjectTags = (genres || [])
    .map((g) => g.trim())
    .filter(Boolean)
    .map((g) => `\n    <dc:subject>${escapeXml(g)}</dc:subject>`)
    .join('');
  const creatorTag = epub3
    ? `<dc:creator id="creator">${escapeXml(author)}</dc:creator>\n    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>`
    : `<dc:creator>${escapeXml(author)}</dc:creator>`;

  const sourceTag = sourceUrl ? `\n    <dc:source>${escapeXml(sourceUrl)}</dc:source>` : '';
  const packageLangAttr = epub3 ? ` xml:lang="${escapeXml(safeLang)}"` : '';
  const ppdAttr =
    epub3 && (pageProgressionDirection === 'rtl' || pageProgressionDirection === 'ltr')
      ? ` page-progression-direction="${pageProgressionDirection}"`
      : '';

  const guideRefs = [];
  if (hasCoverPage) {
    guideRefs.push(`    <reference type="cover" title="${escapeXml(coverLabel)}" href="text/cover.xhtml"/>`);
  }
  if (includeTocPage) {
    guideRefs.push(`    <reference type="toc" title="${escapeXml(tocHeading)}" href="text/toc.xhtml"/>`);
  }
  if (startHref) {
    guideRefs.push(`    <reference type="text" title="${escapeXml(startLabel)}" href="${escapeXml(startHref)}"/>`);
  }
  const guide = guideRefs.length > 0 ? `\n  <guide>\n${guideRefs.join('\n')}\n  </guide>` : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${version}" unique-identifier="BookId"${packageLangAttr}>
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="BookId">urn:uuid:${escapeXml(uuid)}</dc:identifier>
    <dc:title>${escapeXml(bookTitle)}</dc:title>
    ${creatorTag}
    <dc:language>${escapeXml(safeLang)}</dc:language>
    <dc:date>${pubDate}</dc:date>${sourceTag}${subjectTags}${descTag}${coverMeta}${modifiedMeta}${fxlMeta}${epub3SeriesMeta}
  </metadata>
  <manifest>
${manifestItems.join('\n')}
  </manifest>
  <spine toc="ncx"${ppdAttr}>
${spineItems.join('\n')}
  </spine>${guide}
</package>`;
}
