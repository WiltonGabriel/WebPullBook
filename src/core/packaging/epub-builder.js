import { createZipBlob } from './zip.js';
import { extractVolumeNumber, toHighResCoverUrl } from '../text-utils.js';
import {
  FIXED_LAYOUT_CSS,
  WEBTOON_STRIP_CSS,
  buildFixedLayoutPageXhtml,
  filterComicImagesWithFallback,
  resolveEffectiveComicLayout
} from './comic-helpers.js';
import {
  extFromMime,
  fetchImageBytes,
  hashImageBytes,
  isAnimatedImage,
  readImageDimensions,
  sniffImageMime,
  tryConvertImage
} from './image-processor.js';
import {
  buildContentOpf,
  buildCoverXhtml,
  buildEndXhtml,
  buildInfoXhtml,
  buildNavXhtml,
  buildTocNcx,
  buildVisibleTocXhtml,
  buildVolumeDividerXhtml,
  getBookLocaleLabels,
  groupTocByVolume,
  normalizeChapterHrefKey,
  resolveFrontMatterModes,
  shouldUseVolumeGroups
} from './epub-templates.js';

export { sniffImageMime };

function randomUuid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Assemble an EPUB Blob from parsed chapters and book metadata.
 */
export async function buildEpubBlob({
  metadata,
  bookTitle,
  seriesName = '',
  seriesIndex = 1,
  parsedChapters,
  options,
  groupNestedVolumes = false,
  onLog = () => {},
  onWarning = () => {},
  onProgress = () => {},
  signal
}) {
  const buildStartedAt = Date.now();
  const epub3 = options.createEpub3 !== false;
  const effectiveComicMode = resolveEffectiveComicLayout(options, parsedChapters, metadata);
  const fixedLayout = Boolean(
    epub3 &&
      !options.skipImages &&
      (effectiveComicMode === 'manga-rtl' || effectiveComicMode === 'comic-ltr')
  );
  const pageProgressionDirection =
    effectiveComicMode === 'manga-rtl' ? 'rtl' : fixedLayout ? 'ltr' : 'default';
  const uuid = randomUuid();
  let stylesheetText = options.stylesheet || '';
  if (effectiveComicMode === 'webtoon' && !options.skipImages) {
    stylesheetText = `${stylesheetText}\n${WEBTOON_STRIP_CSS}`;
  }
  const entries = [
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    },
    {
      name: 'OEBPS/styles/stylesheet.css',
      data: stylesheetText
    }
  ];
  if (fixedLayout) {
    entries.push({
      name: 'OEBPS/styles/fxl.css',
      data: FIXED_LAYOUT_CSS
    });
  }

  const parsedQuality = Number(options.imageQuality);
  const customImageQuality = Number.isFinite(parsedQuality)
    ? Math.min(0.98, Math.max(0.4, parsedQuality / 100))
    : null;

  const bookLabels = getBookLocaleLabels(metadata.language || '', options.uiLang || '');
  const coverLabel = bookLabels.cover;
  const startLabel = bookLabels.start;

  // Cover image
  let coverItem = null;
  let hasCoverPage = false;
  let coverUsesSvg = Boolean(options.useSvgForImages) && !fixedLayout;
  const coverCandidates = [metadata.coverUrl, metadata.coverThumbUrl].filter(Boolean);
  if (coverCandidates.length > 0) {
    onProgress({ phase: 'cover' });
  }
  for (const cUrl of coverCandidates) {
    try {
      const { blob, bytes: rawBytes, mime } = await fetchImageBytes(cUrl, signal, {
        refererUrl: metadata.startingUrl || ''
      });
      let bytes = rawBytes;
      let finalMime = mime;
      let converted = false;
      const needsCoverCompat =
        /^image\/(?:avif|bmp)$/i.test(mime) || (!epub3 && /^image\/webp$/i.test(mime));
      const isGif = /^image\/gif$/i.test(mime);
      const shouldConvertCover =
        Boolean(options.restrictCoverJpeg) ||
        needsCoverCompat ||
        Boolean(options.grayscaleImages) ||
        (Boolean(options.compressImages) && !isGif);
      if (shouldConvertCover) {
        const forceCoverJpeg = Boolean(options.restrictCoverJpeg) || needsCoverCompat;
        const conv = await tryConvertImage(
          blob,
          rawBytes,
          mime,
          {
            maxDim: options.compressImages ? (options.compressedResolution || 1200) : 1600,
            forceJpeg: forceCoverJpeg,
            quality: customImageQuality ?? 0.9,
            grayscale: Boolean(options.grayscaleImages)
          },
          { onLog, label: `capa (${cUrl})` }
        );
        bytes = conv.bytes;
        finalMime = conv.mime;
        converted = conv.converted;
      }
      const ext = extFromMime(finalMime);
      const href = `images/cover.${ext}`;
      coverItem = { href, mime: finalMime };
      entries.push({
        name: `OEBPS/${href}`,
        data: bytes,
        store: !/^image\/bmp$/i.test(finalMime)
      });
      hasCoverPage = true;
      const coverDims = readImageDimensions(bytes, finalMime);
      entries.push({
        name: 'OEBPS/text/cover.xhtml',
        data: fixedLayout
          ? buildFixedLayoutPageXhtml({
              title: bookLabels.coverOf(bookTitle),
              imageHref: `../${href}`,
              alt: bookLabels.coverOf(bookTitle),
              width: coverDims?.width || 1000,
              height: coverDims?.height || 1400,
              lang: metadata.language || '',
              stylesheetHref: '../styles/fxl.css'
            })
          : buildCoverXhtml({
              title: bookTitle,
              coverHref: `../${href}`,
              useSvg: coverUsesSvg,
              epub3,
              lang: metadata.language || '',
              uiLang: options.uiLang || ''
            })
      });
      onLog(
        `[IMG] Capa OK -> ${href} (${mime}${finalMime !== mime ? ` -> ${finalMime}` : ''}, ${(bytes.length / 1024).toFixed(1)} KB${converted ? ', otimizada' : ''}) <- ${cUrl}`,
        'debug'
      );
      break;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      const msg = `Aviso: falha ao carregar capa (${cUrl}): ${err.message}`;
      const logId = onLog(msg, 'warn');
      onWarning({
        kind: 'cover',
        severity: 'light',
        url: cUrl,
        message: err.message,
        logId
      });
    }
  }

  // Information page, TOC, and End-of-Book page
  const { hasInfoPage, includeTocPage, leadingKinds } = resolveFrontMatterModes(parsedChapters, options);
  const hasEndPage = options.addEndPage !== false;
  const tocHeading = String(options.tocTitle || '').trim() || bookLabels.toc;
  const infoLabel = String(options.infoPageTitle || '').trim() || bookLabels.info;
  const endLabel = String(options.endPageTitle || '').trim() || bookLabels.endOfBook;

  if (hasInfoPage) {
    entries.push({
      name: 'OEBPS/text/info.xhtml',
      data: buildInfoXhtml({
        metadata,
        bookTitle,
        chapterCount: parsedChapters.length,
        epub3,
        options
      })
    });
  }

  // Map every chapter's normalized source URL to its internal EPUB filename and surviving IDs
  const chapterUrlToFile = new Map();
  const chapterIdsMap = new Map();
  for (let i = 0; i < parsedChapters.length; i++) {
    const pc = parsedChapters[i];
    const targetFile = `ch_${String(i + 1).padStart(4, '0')}.xhtml`;
    const srcUrl = pc?.chapter?.url;
    if (srcUrl && /^https?:\/\//i.test(srcUrl)) {
      const norm = normalizeChapterHrefKey(srcUrl);
      if (norm && !chapterUrlToFile.has(norm)) {
        chapterUrlToFile.set(norm, targetFile);
      }
    }
    const ids = new Set();
    for (const root of pc?.nodes || []) {
      if (!root || root.nodeType !== 1) continue;
      const ownId = root.getAttribute?.('id');
      if (ownId) ids.add(ownId);
      for (const el of root.querySelectorAll?.('[id]') || []) {
        const id = el.getAttribute('id');
        if (id) ids.add(id);
      }
    }
    chapterIdsMap.set(targetFile, ids);
  }

  const rewriteInternalChapterLinks = (nodes) => {
    if (chapterUrlToFile.size === 0 || !Array.isArray(nodes)) return;
    for (const root of nodes) {
      if (!root?.querySelectorAll) continue;
      const anchors =
        root.tagName?.toLowerCase() === 'a'
          ? [root, ...Array.from(root.querySelectorAll('a[href]'))]
          : Array.from(root.querySelectorAll('a[href]'));
      for (const a of anchors) {
        const href = (a.getAttribute('href') || '').trim();
        if (!href || href.startsWith('#') || !/^https?:\/\//i.test(href)) continue;
        try {
          const u = new URL(href);
          const hash = u.hash || '';
          u.hash = '';
          const targetFile = chapterUrlToFile.get(normalizeChapterHrefKey(u.toString()));
          if (targetFile) {
            const fragId = hash.startsWith('#') ? hash.slice(1) : '';
            const validFrag = fragId && chapterIdsMap.get(targetFile)?.has(fragId) ? `#${fragId}` : '';
            a.setAttribute('href', `${targetFile}${validFrag}`);
          }
        } catch {
          // keep original href
        }
      }
    }
  };

  // Inline images + chapter XHTML files
  const imageCache = new Map();
  const imageHashCache = new Map();
  const fetchedUrlCache = new Map();
  const imageRecords = [];
  const chapterRecords = [];
  const spineRecords = [];
  let failedImagesCount = 0;

  if (options.skipImages) {
    onLog('[IMG] Imagens desativadas nas opções (skipImages=true)', 'debug');
  }
  const totalImages = options.skipImages
    ? 0
    : parsedChapters.reduce((sum, pc) => sum + (pc?.images?.length || 0), 0);
  let processedImages = 0;
  const applyComicFilter =
    !options.skipImages &&
    (fixedLayout || effectiveComicMode === 'webtoon') &&
    options.filterSmallComicImages !== false;

  const commitImageRecord = (imgInfo, data, chapterIdx) => {
    let imgRec = imageCache.get(imgInfo.originalUrl);
    if (!imgRec) {
      const hashHit = imageHashCache.get(data.contentHash);
      if (hashHit) {
        imgRec = hashHit;
        imageCache.set(imgInfo.originalUrl, imgRec);
        onLog(
          `[IMG] Cap. ${chapterIdx + 1} deduplicada por conteúdo -> ${imgRec.href} <- ${data.usedUrl}`,
          'debug'
        );
      } else {
        const idx = imageRecords.length + 1;
        const ext = extFromMime(data.finalMime);
        const href = `images/img_${String(idx).padStart(4, '0')}.${ext}`;
        imgRec = { id: `img_${idx}`, href, mime: data.finalMime, dims: data.dims };
        imageCache.set(imgInfo.originalUrl, imgRec);
        imageHashCache.set(data.contentHash, imgRec);
        imageRecords.push(imgRec);
        entries.push({
          name: `OEBPS/${href}`,
          data: data.bytes,
          store: !/^image\/bmp$/i.test(data.finalMime)
        });
        onLog(
          `[IMG] Cap. ${chapterIdx + 1} OK -> ${href} (${data.mime}${data.finalMime !== data.mime ? ` -> ${data.finalMime}` : ''}, ${(data.bytes.length / 1024).toFixed(1)} KB${data.converted ? ', otimizada' : ''}) <- ${data.usedUrl}`,
          'debug'
        );
      }
    } else {
      onLog(`[IMG] Cap. ${chapterIdx + 1} reutilizada -> ${imgRec.href} <- ${imgInfo.originalUrl}`, 'debug');
    }
    return imgRec;
  };

  let lastYieldAt = Date.now();
  for (let i = 0; i < parsedChapters.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const parsed = parsedChapters[i];
    const resolvedImgs = [];

    for (const imgInfo of parsed.images) {
      try {
        let data = fetchedUrlCache.get(imgInfo.originalUrl);
        if (!data) {
          let fetched = null;
          let usedUrl = imgInfo.originalUrl;
          const imgCandidates = [imgInfo.originalUrl];
          const unproxied = toHighResCoverUrl(imgInfo.originalUrl);
          if (unproxied && unproxied !== imgInfo.originalUrl) {
            imgCandidates.push(unproxied);
          }
          if (imgInfo.fallbackUrl && !imgCandidates.includes(imgInfo.fallbackUrl)) {
            imgCandidates.push(imgInfo.fallbackUrl);
          }
          const imgErrors = [];
          for (const candidateUrl of imgCandidates) {
            try {
              fetched = await fetchImageBytes(candidateUrl, signal, {
                refererUrl: parsed.chapter?.url || metadata.startingUrl || ''
              });
              usedUrl = candidateUrl;
              break;
            } catch (e) {
              if (e.name === 'AbortError') throw e;
              imgErrors.push(e.message);
            }
          }
          if (!fetched) {
            throw new Error(imgErrors.join(' | ') || 'Failed to fetch image');
          }
          const { blob, bytes: rawBytes, mime } = fetched;
          let bytes = rawBytes;
          let finalMime = mime;
          let converted = false;
          const needsEpub2Convert =
            /^image\/(?:avif|bmp)$/i.test(mime) || (!epub3 && /^image\/webp$/i.test(mime));
          const isAnimated = /^image\/gif$/i.test(mime) || isAnimatedImage(rawBytes, mime);
          const shouldConvertImg =
            needsEpub2Convert ||
            Boolean(options.grayscaleImages) ||
            (Boolean(options.compressImages) && !isAnimated);
          if (shouldConvertImg) {
            const forceJpeg = needsEpub2Convert || (options.compressedFormat || 'jpg') === 'jpg';
            const outputMime =
              !forceJpeg && (options.compressedFormat || '').toLowerCase() === 'png' ? 'image/png' : '';
            const conv = await tryConvertImage(
              blob,
              rawBytes,
              mime,
              {
                maxDim: options.compressImages ? (options.compressedResolution || 1080) : 0,
                forceJpeg,
                outputMime,
                quality: options.compressImages ? (customImageQuality ?? 0.85) : 0.92,
                grayscale: Boolean(options.grayscaleImages)
              },
              { onLog, label: `Cap. ${i + 1} (${usedUrl})` }
            );
            bytes = conv.bytes;
            finalMime = conv.mime;
            converted = conv.converted;
          }

          data = {
            bytes,
            mime,
            finalMime,
            converted,
            usedUrl,
            dims: readImageDimensions(bytes, finalMime),
            contentHash: `${finalMime}:${hashImageBytes(bytes)}`
          };
          fetchedUrlCache.set(imgInfo.originalUrl, data);
        }
        resolvedImgs.push({ imgInfo, data });
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        failedImagesCount++;
        const chTitle = parsed.chapter?.displayTitle || parsed.chapterTitle || `Cap. ${i + 1}`;
        const chUrl = parsed.chapter?.url || '';
        const sourceCtx = chUrl ? `página: ${chUrl} | imagem: ${imgInfo.originalUrl}` : imgInfo.originalUrl;
        const msg = `Aviso: falha ao baixar imagem do capítulo "${chTitle}" (${sourceCtx}): ${err.message}`;
        const logId = onLog(msg, 'warn', { chapterIndex: parsed.chapter?.index });
        onWarning({
          kind: 'chapter-image',
          severity: 'light',
          chapterId: parsed.chapter?.id,
          chapterIndex: parsed.chapter?.index ?? i + 1,
          chapterTitle: chTitle,
          chapterUrl: chUrl,
          url: imgInfo.originalUrl,
          message: err.message,
          logId
        });
        imgInfo.element.remove();
        const topIdx = Array.isArray(parsed.nodes) ? parsed.nodes.indexOf(imgInfo.element) : -1;
        if (topIdx !== -1) parsed.nodes.splice(topIdx, 1);
      } finally {
        processedImages++;
        if (totalImages > 0) {
          onProgress({ phase: 'images', done: processedImages, total: totalImages });
        }
      }
    }

    let survivingImgs = resolvedImgs;
    if (applyComicFilter && resolvedImgs.length > 0) {
      const kept = filterComicImagesWithFallback(
        resolvedImgs.map((r) => ({
          url: r.imgInfo.originalUrl,
          alt: r.imgInfo.element?.getAttribute?.('alt') || '',
          dims: r.data.dims,
          ref: r
        })),
        { filterSmall: true }
      );
      const keptSet = new Set(kept.map((k) => k.ref));
      for (const r of resolvedImgs) {
        if (!keptSet.has(r)) {
          r.imgInfo.element.remove();
          const topIdx = Array.isArray(parsed.nodes) ? parsed.nodes.indexOf(r.imgInfo.element) : -1;
          if (topIdx !== -1) parsed.nodes.splice(topIdx, 1);
        }
      }
      if (keptSet.size < resolvedImgs.length) {
        onLog(
          `[COMIC] Cap. ${i + 1}: ${resolvedImgs.length - keptSet.size} ícone(s)/banner(s) pequeno(s) removido(s).`,
          'debug'
        );
      }
      survivingImgs = resolvedImgs.filter((r) => keptSet.has(r));
    }

    const pageRecords = [];
    for (const r of survivingImgs) {
      const imgRec = commitImageRecord(r.imgInfo, r.data, i);
      r.imgInfo.element.setAttribute('src', `../${imgRec.href}`);
      pageRecords.push({
        imgRec,
        dims: r.data.dims,
        alt: r.imgInfo.element?.getAttribute?.('alt') || ''
      });
    }

    const chNum = String(i + 1).padStart(4, '0');
    const navTitle = parsed.chapter.displayTitle || parsed.chapterTitle;

    if (fixedLayout && pageRecords.length > 0) {
      let firstPageHref = '';
      for (let pIdx = 0; pIdx < pageRecords.length; pIdx++) {
        const pg = pageRecords[pIdx];
        const pgNum = String(pIdx + 1).padStart(4, '0');
        const pageId = `ch_${chNum}_p${pgNum}`;
        const pageHref = `text/${pageId}.xhtml`;
        if (!firstPageHref) firstPageHref = pageHref;
        const pageXhtml = buildFixedLayoutPageXhtml({
          title: pageRecords.length > 1 ? `${navTitle} (${pIdx + 1}/${pageRecords.length})` : navTitle,
          imageHref: `../${pg.imgRec.href}`,
          alt: pg.alt || navTitle,
          width: pg.dims?.width || 1000,
          height: pg.dims?.height || 1400,
          lang: metadata.language || 'pt',
          stylesheetHref: '../styles/fxl.css'
        });
        entries.push({ name: `OEBPS/${pageHref}`, data: pageXhtml });
        const pageSpread =
          pg.dims && pg.dims.width > pg.dims.height * 1.15 ? 'rendition:page-spread-center' : '';
        spineRecords.push({
          id: pageId,
          href: pageHref,
          pageSpread,
          reflowable: false
        });
      }
      chapterRecords.push({
        id: `ch_${chNum}`,
        href: firstPageHref,
        navTitle,
        chapter: parsed.chapter
      });
    } else {
      rewriteInternalChapterLinks(parsed.nodes);
      const href = `text/ch_${chNum}.xhtml`;
      const xhtml = parsed.serialize('../styles/stylesheet.css', epub3, {
        popupFootnotes: epub3 && options.popupFootnotes !== false
      });
      entries.push({ name: `OEBPS/${href}`, data: xhtml });

      chapterRecords.push({
        id: `ch_${chNum}`,
        href,
        navTitle,
        chapter: parsed.chapter
      });
      spineRecords.push({
        id: `ch_${chNum}`,
        href,
        reflowable: fixedLayout
      });
    }

    if (options?._releaseChapterDomAfterSerialize) {
      parsed.xmlDoc = null;
      parsed.nodes = null;
      parsed.images = null;
    }

    if (Date.now() - lastYieldAt >= 32) {
      await new Promise((r) => setTimeout(r, 0));
      lastYieldAt = Date.now();
    }
  }

  // End-of-Book page (Colophon / Closing)
  if (hasEndPage) {
    entries.push({
      name: 'OEBPS/text/end.xhtml',
      data: buildEndXhtml({
        metadata,
        bookTitle,
        chapterCount: parsedChapters.length,
        epub3,
        options
      })
    });
  }

  // Navigation & package manifest
  const tocGroups = groupTocByVolume(chapterRecords, groupNestedVolumes);
  if (shouldUseVolumeGroups(tocGroups) && !fixedLayout) {
    let volIdx = 1;
    for (const grp of tocGroups) {
      if (!grp.items?.length) continue;
      const dividerId = `vol_${String(volIdx++).padStart(4, '0')}`;
      const dividerHref = `text/${dividerId}.xhtml`;
      grp.dividerId = dividerId;
      grp.dividerHref = dividerHref;
      entries.push({
        name: `OEBPS/${dividerHref}`,
        data: buildVolumeDividerXhtml({
          volumeLabel: grp.volume,
          bookTitle,
          lang: metadata.language || 'pt',
          epub3
        })
      });
      const firstSpineIdx = spineRecords.findIndex((s) => s.href === grp.items[0].href);
      const dividerEntry = { id: dividerId, href: dividerHref, reflowable: false };
      if (firstSpineIdx >= 0) {
        spineRecords.splice(firstSpineIdx, 0, dividerEntry);
      } else {
        spineRecords.push(dividerEntry);
      }
    }
  }
  const firstStoryRecord =
    chapterRecords.find((_rec, idx) => idx >= 2 || !leadingKinds[idx]) || chapterRecords[0] || null;
  const bookStartMode = options.bookStartPage || 'chapter';
  let startHref = firstStoryRecord?.href || '';
  if (bookStartMode === 'cover') {
    startHref = hasCoverPage
      ? 'text/cover.xhtml'
      : hasInfoPage
        ? 'text/info.xhtml'
        : includeTocPage
          ? 'text/toc.xhtml'
          : startHref;
  } else if (bookStartMode === 'info') {
    startHref = hasInfoPage ? 'text/info.xhtml' : includeTocPage ? 'text/toc.xhtml' : startHref;
  } else if (bookStartMode === 'toc') {
    startHref = includeTocPage ? 'text/toc.xhtml' : startHref;
  }

  entries.push({
    name: 'OEBPS/toc.ncx',
    data: buildTocNcx({
      uuid,
      bookTitle,
      coverLabel,
      hasCoverPage,
      hasInfoPage,
      infoLabel,
      hasEndPage,
      endLabel,
      tocGroups
    })
  });
  if (epub3) {
    entries.push({
      name: 'OEBPS/nav.xhtml',
      data: buildNavXhtml({
        bookTitle,
        lang: metadata.language || 'pt',
        tocHeading,
        coverLabel,
        startLabel,
        infoLabel,
        hasEndPage,
        endLabel,
        includeTocPage,
        hasCoverPage,
        hasInfoPage,
        startHref,
        tocGroups
      })
    });
  }
  if (includeTocPage) {
    entries.push({
      name: 'OEBPS/text/toc.xhtml',
      data: buildVisibleTocXhtml({
        bookTitle,
        lang: metadata.language || 'pt',
        epub3,
        tocHeading,
        coverLabel,
        hasCoverPage,
        hasInfoPage,
        infoLabel,
        hasEndPage,
        endLabel,
        tocGroups
      })
    });
  }
  entries.push({
    name: 'OEBPS/content.opf',
    data: buildContentOpf({
      uuid,
      bookTitle,
      seriesName,
      seriesIndex: seriesIndex ?? extractVolumeNumber(seriesName),
      author: metadata.author || '<unknown>',
      language: metadata.language || 'pt',
      genres: metadata.genres || [],
      synopsis: metadata.synopsis || '',
      sourceUrl: metadata.startingUrl || '',
      epub3,
      coverItem,
      hasCoverPage,
      coverUsesSvg,
      hasInfoPage,
      hasEndPage,
      includeTocPage,
      coverLabel,
      tocHeading,
      startLabel,
      startHref,
      fixedLayout,
      pageProgressionDirection,
      chapterRecords,
      spineRecords,
      imageRecords
    })
  });

  fetchedUrlCache.clear();
  onProgress({ phase: 'packaging' });
  const zipBlob = await createZipBlob(entries);
  entries.length = 0;
  const buildMs = Date.now() - buildStartedAt;
  const comicTag = effectiveComicMode !== 'reflowable' ? `, layout=${effectiveComicMode}${fixedLayout ? ' (FXL)' : ''}` : '';
  onLog?.(
    `[BUILD] EPUB ${epub3 ? '3' : '2'} empacotado em ${buildMs}ms (${chapterRecords.length} caps, ${spineRecords.length} docs spine, capa=${hasCoverPage ? 'sim' : 'não'}, ${imageRecords.length} imagem(ns)${comicTag}${failedImagesCount > 0 ? `, falhasImg=${failedImagesCount}` : ''}, ${(zipBlob.size / 1024).toFixed(1)} KB)`,
    'debug'
  );
  return zipBlob;
}
