import { BaseExporter } from './base-exporter.js';
import {
  buildComicInfoXml,
  filterComicImagesWithFallback,
  resolveEffectiveComicLayout
} from '../core/packaging/comic-helpers.js';
import {
  extFromMime,
  fetchAndPrepareImage,
  isAnimatedImage,
  readImageDimensions,
  tryConvertImage
} from '../core/packaging/image-processor.js';
import { createZipBlob } from '../core/packaging/zip.js';
import { toHighResCoverUrl } from '../core/text-utils.js';

/**
 * CBZ (Comic Book Archive) exporter preserving strict DOM image ordering,
 * optional decorative/icon filtering, and ComicInfo.xml v2.0 metadata.
 */
export class CbzExporter extends BaseExporter {
  constructor() {
    super({
      id: 'cbz',
      name: 'CBZ',
      extension: 'cbz',
      mimeType: 'application/vnd.comicbook+zip'
    });
  }

  async exportBook({
    metadata = {},
    bookTitle = 'WebPullBook',
    seriesName = '',
    seriesIndex = 1,
    parsedChapters = [],
    options = {},
    onLog = () => {},
    onWarning = () => {},
    onProgress = () => {},
    signal
  }) {
    const startedAt = Date.now();
    const parsedQuality = Number(options.imageQuality);
    const customImageQuality = Number.isFinite(parsedQuality)
      ? Math.min(0.98, Math.max(0.4, parsedQuality / 100))
      : null;

    const entries = [];
    const comicPages = [];
    let storyPageCount = 0;
    let failedImagesCount = 0;

    // 1. Optional FrontCover entry (0000_cover.<ext>)
    const coverCandidates = [metadata.coverUrl, metadata.coverThumbUrl].filter(Boolean);
    if (coverCandidates.length > 0) {
      onProgress({ phase: 'cover' });
      for (const cUrl of coverCandidates) {
        try {
          const prepared = await fetchAndPrepareImage({
            candidates: [cUrl],
            refererUrl: metadata.startingUrl || '',
            convert: Boolean(options.compressImages || options.restrictCoverJpeg || options.grayscaleImages),
            convertOpts: {
              maxDim: options.compressImages ? (options.compressedResolution || 1200) : 1600,
              forceJpeg: Boolean(options.restrictCoverJpeg),
              quality: customImageQuality ?? 0.9,
              grayscale: Boolean(options.grayscaleImages)
            },
            signal,
            onLog,
            label: 'CBZ capa'
          });
          const coverName = `0000_cover.${prepared.ext}`;
          entries.push({ name: coverName, data: prepared.bytes, store: true });
          comicPages.push({
            type: 'FrontCover',
            width: prepared.dims?.width || 0,
            height: prepared.dims?.height || 0,
            size: prepared.bytes.length
          });
          onLog(
            `[CBZ] Capa OK -> ${coverName} (${prepared.dims ? `${prepared.dims.width}x${prepared.dims.height}` : 'dim=?'}, ${(prepared.bytes.length / 1024).toFixed(1)} KB)`,
            'debug'
          );
          break;
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          onLog(`[CBZ] Aviso: falha ao baixar capa (${cUrl}): ${err.message}`, 'warn');
        }
      }
    }

    // 2. Chapter images in exact DOM order
    const totalImages = parsedChapters.reduce((sum, pc) => sum + (pc?.images?.length || 0), 0);
    let processedImages = 0;
    const urlFetchCache = new Map();
    const filterSmall = options.filterSmallComicImages !== false;

    for (let i = 0; i < parsedChapters.length; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const parsed = parsedChapters[i];
      const chapterItems = Array.isArray(parsed?.images) ? parsed.images : [];
      const fetchedForChapter = [];

      for (const imgInfo of chapterItems) {
        try {
          let itemData = urlFetchCache.get(imgInfo.originalUrl);
          if (!itemData) {
            const candidates = [imgInfo.originalUrl];
            const unproxied = toHighResCoverUrl(imgInfo.originalUrl);
            if (unproxied && unproxied !== imgInfo.originalUrl) candidates.push(unproxied);
            if (imgInfo.fallbackUrl && !candidates.includes(imgInfo.fallbackUrl)) candidates.push(imgInfo.fallbackUrl);

            const rawFetch = await fetchAndPrepareImage({
              candidates,
              refererUrl: parsed.chapter?.url || metadata.startingUrl || '',
              convert: false,
              signal,
              onLog,
              label: `CBZ Cap. ${i + 1}`
            });
            const isAnimated =
              /^image\/gif$/i.test(rawFetch.mime) || isAnimatedImage(rawFetch.bytes, rawFetch.mime);
            let finalItem = rawFetch;
            if ((options.compressImages && !isAnimated) || options.grayscaleImages) {
              const forceJpeg = (options.compressedFormat || 'jpg') === 'jpg';
              const outputMime =
                !forceJpeg && (options.compressedFormat || '').toLowerCase() === 'png' ? 'image/png' : '';
              const conv = await tryConvertImage(
                new Blob([rawFetch.bytes], { type: rawFetch.mime }),
                rawFetch.bytes,
                rawFetch.mime,
                {
                  maxDim: options.compressImages ? (options.compressedResolution || 1200) : 0,
                  forceJpeg,
                  outputMime,
                  quality: options.compressImages ? (customImageQuality ?? 0.85) : 0.92,
                  grayscale: Boolean(options.grayscaleImages)
                },
                { onLog, label: `CBZ Cap. ${i + 1}` }
              );
              finalItem = {
                ...rawFetch,
                bytes: conv.bytes,
                mime: conv.mime,
                ext: extFromMime(conv.mime),
                dims: readImageDimensions(conv.bytes, conv.mime)
              };
            }
            itemData = finalItem;
            urlFetchCache.set(imgInfo.originalUrl, itemData);
          }

          fetchedForChapter.push({
            url: imgInfo.originalUrl,
            alt: imgInfo.element?.getAttribute?.('alt') || '',
            ...itemData
          });
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          failedImagesCount++;
          const chTitle = parsed.chapter?.displayTitle || parsed.chapterTitle || `Cap. ${i + 1}`;
          const msg = `Aviso: falha ao baixar imagem do capítulo "${chTitle}" (${imgInfo.originalUrl}): ${err.message}`;
          const logId = onLog(msg, 'warn', { chapterIndex: parsed.chapter?.index });
          onWarning({
            kind: 'chapter-image',
            severity: 'light',
            chapterId: parsed.chapter?.id,
            chapterIndex: parsed.chapter?.index ?? i + 1,
            chapterTitle: chTitle,
            chapterUrl: parsed.chapter?.url || '',
            url: imgInfo.originalUrl,
            message: err.message,
            logId
          });
        } finally {
          processedImages++;
          if (totalImages > 0) {
            onProgress({ phase: 'images', done: processedImages, total: totalImages });
          }
        }
      }

      const filtered = filterComicImagesWithFallback(fetchedForChapter, { filterSmall });
      const droppedCount = fetchedForChapter.length - filtered.length;
      if (droppedCount > 0) {
        onLog(`[CBZ] Cap. ${i + 1}: ${droppedCount} ícone(s)/banner(s) pequeno(s) filtrado(s).`, 'debug');
      }

      const chPad = String(i + 1).padStart(4, '0');
      for (let p = 0; p < filtered.length; p++) {
        const page = filtered[p];
        const pagePad = String(p + 1).padStart(4, '0');
        const fileName = `${chPad}_${pagePad}.${page.ext}`;
        entries.push({ name: fileName, data: page.bytes, store: true });
        comicPages.push({
          type: 'Story',
          width: page.dims?.width || 0,
          height: page.dims?.height || 0,
          size: page.bytes.length
        });
        storyPageCount++;
      }
    }

    if (storyPageCount === 0) {
      throw new Error('Nenhuma imagem de capítulo encontrada para empacotar em CBZ.');
    }

    if (options.cbzIncludeComicInfo !== false) {
      const effectiveMode = resolveEffectiveComicLayout(
        options,
        parsedChapters.map((pc) => ({ ...pc, images: pc.images || [] })),
        metadata
      );
      entries.push({
        name: 'ComicInfo.xml',
        data: buildComicInfoXml({
          metadata,
          bookTitle,
          seriesName,
          seriesIndex,
          pages: comicPages,
          comicLayoutMode: effectiveMode
        })
      });
    }

    urlFetchCache.clear();
    onProgress({ phase: 'packaging' });
    const blob = await createZipBlob(entries);
    entries.length = 0;
    const buildMs = Date.now() - startedAt;
    onLog(
      `[BUILD] CBZ empacotado em ${buildMs}ms (${parsedChapters.length} caps, ${comicPages.length} páginas${failedImagesCount > 0 ? `, falhasImg=${failedImagesCount}` : ''}, ${(blob.size / 1024).toFixed(1)} KB)`,
      'debug'
    );
    return blob;
  }
}
