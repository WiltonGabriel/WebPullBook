import { BaseExporter } from './base-exporter.js';
import { escapeXml } from '../core/sanitizer/sanitizer.js';
import { WEBTOON_STRIP_CSS, resolveEffectiveComicLayout } from '../core/packaging/comic-helpers.js';
import { fetchImageBytes, isAnimatedImage, tryConvertImage } from '../core/packaging/image-processor.js';
import { getBookLocaleLabels, normalizeBcp47Language, resolveFrontMatterModes } from '../core/packaging/epub-templates.js';
import { toHighResCoverUrl } from '../core/parser-engine.js';

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Self-contained single-file HTML reader export with adaptive light/dark styling and TOC.
 */
export class HtmlExporter extends BaseExporter {
  constructor() {
    super({
      id: 'html',
      name: 'HTML Único',
      extension: 'html',
      mimeType: 'text/html;charset=utf-8'
    });
  }

  async exportBook({ metadata, bookTitle, parsedChapters, options = {}, signal, onLog = () => {}, onProgress = () => {} }) {
    const parsedQuality = Number(options.imageQuality);
    const customImageQuality = Number.isFinite(parsedQuality)
      ? Math.min(0.98, Math.max(0.4, parsedQuality / 100))
      : null;

    let coverDataUri = '';
    const coverCandidates = [metadata.coverUrl, metadata.coverThumbUrl].filter(Boolean);
    if (coverCandidates.length > 0) {
      onProgress({ phase: 'cover' });
    }
    for (const cUrl of coverCandidates) {
      try {
        const fetched = await fetchImageBytes(cUrl, signal, {
          refererUrl: metadata.startingUrl || ''
        });
        let { bytes, mime } = fetched;
        const isGif = /^image\/gif$/i.test(mime);
        if (Boolean(options.grayscaleImages) || (Boolean(options.compressImages) && !isGif)) {
          const conv = await tryConvertImage(
            fetched.blob,
            fetched.bytes,
            mime,
            {
              maxDim: options.compressImages ? (options.compressedResolution || 1200) : 1600,
              forceJpeg: Boolean(options.restrictCoverJpeg) || (options.compressedFormat || 'jpg') === 'jpg',
              quality: options.compressImages ? (customImageQuality ?? 0.85) : (customImageQuality ?? 0.9),
              grayscale: Boolean(options.grayscaleImages)
            },
            { onLog, label: `capa HTML (${cUrl})` }
          );
          bytes = conv.bytes;
          mime = conv.mime;
        }
        coverDataUri = `data:${mime};base64,${bytesToBase64(bytes)}`;
        break;
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    const inlineChapterImages = !options.skipImages;
    const chapterImgCache = new Map();
    const sections = [];
    let totalImages = 0;
    if (inlineChapterImages) {
      for (const p of parsedChapters) {
        for (const root of p.nodes || []) {
          if (!root || root.nodeType !== 1) continue;
          if (root.tagName?.toLowerCase() === 'img' && /^https?:\/\//i.test((root.getAttribute('src') || '').trim())) {
            totalImages++;
          }
          if (root.querySelectorAll) {
            for (const imgEl of root.querySelectorAll('img')) {
              if (/^https?:\/\//i.test((imgEl.getAttribute('src') || '').trim())) totalImages++;
            }
          }
        }
      }
    }
    let processedImages = 0;
    let lastYieldAt = Date.now();

    for (let idx = 0; idx < parsedChapters.length; idx++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const p = parsedChapters[idx];
      const title = p.chapterTitle;
      const sub = p.subtitle && p.subtitle !== title
        ? `<p class="chapter-subtitle">${escapeXml(p.subtitle)}</p>`
        : '';

      const renderNodes = (p.nodes || []).map((n) => (n?.cloneNode ? n.cloneNode(true) : n));
      if (inlineChapterImages) {
        const fallbackByUrl = new Map();
        for (const info of p.images || []) {
          if (info?.originalUrl && info?.fallbackUrl && !fallbackByUrl.has(info.originalUrl)) {
            fallbackByUrl.set(info.originalUrl, info.fallbackUrl);
          }
        }
        const imgEls = [];
        for (const root of renderNodes) {
          if (!root || root.nodeType !== 1) continue;
          if (root.tagName?.toLowerCase() === 'img') imgEls.push(root);
          if (root.querySelectorAll) {
            imgEls.push(...root.querySelectorAll('img'));
          }
        }
        for (const imgEl of imgEls) {
          const src = (imgEl.getAttribute('src') || '').trim();
          if (!/^https?:\/\//i.test(src)) continue;
          let cached = chapterImgCache.get(src);
          if (!cached) {
            const imgCandidates = [src];
            const unproxied = toHighResCoverUrl(src);
            if (unproxied && unproxied !== src) imgCandidates.push(unproxied);
            const fallbackUrl = fallbackByUrl.get(src);
            if (fallbackUrl && !imgCandidates.includes(fallbackUrl)) imgCandidates.push(fallbackUrl);

            let lastErr = null;
            for (const candidateUrl of imgCandidates) {
              try {
                const fetched = await fetchImageBytes(candidateUrl, signal, {
                  refererUrl: p.chapter?.url || metadata.startingUrl || ''
                });
                let { bytes, mime } = fetched;
                const isAnimated = /^image\/gif$/i.test(mime) || isAnimatedImage(bytes, mime);
                if (Boolean(options.grayscaleImages) || (Boolean(options.compressImages) && !isAnimated)) {
                  const forceJpeg = (options.compressedFormat || 'jpg') === 'jpg';
                  const outputMime =
                    !forceJpeg && (options.compressedFormat || '').toLowerCase() === 'png' ? 'image/png' : '';
                  const conv = await tryConvertImage(
                    fetched.blob,
                    bytes,
                    mime,
                    {
                      maxDim: options.compressImages ? (options.compressedResolution || 1200) : 0,
                      forceJpeg,
                      outputMime,
                      quality: options.compressImages ? (customImageQuality ?? 0.85) : 0.92,
                      grayscale: Boolean(options.grayscaleImages)
                    },
                    { onLog, label: `HTML Cap. ${idx + 1} (${candidateUrl})` }
                  );
                  bytes = conv.bytes;
                  mime = conv.mime;
                }
                cached = { dataUri: `data:${mime};base64,${bytesToBase64(bytes)}` };
                break;
              } catch (err) {
                if (err?.name === 'AbortError') throw err;
                lastErr = err;
              }
            }
            if (!cached) {
              cached = { failed: true };
              onLog(`[IMG] Aviso: falha ao embutir imagem no HTML (${src}): ${lastErr?.message || 'Failed to fetch'}`, 'warn');
            }
            chapterImgCache.set(src, cached);
          }
          if (cached.dataUri) {
            imgEl.setAttribute('src', cached.dataUri);
          }
          processedImages++;
          if (totalImages > 0) {
            onProgress({ phase: 'images', done: processedImages, total: totalImages });
          }
        }
      }

      const bodyHtml = this.serializeNodesToInnerHtml(renderNodes, {
        chapterScopePrefix: `ch-${idx + 1}-`
      });
      sections.push(`<article id="ch-${idx + 1}" class="chapter">
  <h2 class="chapter-title">${escapeXml(title)}</h2>
  ${sub}
  <div class="chapter-content">${bodyHtml}</div>
</article>`);

      if (Date.now() - lastYieldAt >= 32) {
        await new Promise((r) => setTimeout(r, 0));
        lastYieldAt = Date.now();
      }
    }
    chapterImgCache.clear();

    const tocLinks = parsedChapters
      .map((p, idx) => `<li><a href="#ch-${idx + 1}">${escapeXml(p.chapter.displayTitle || p.chapterTitle)}</a></li>`)
      .join('\n      ');

    const labels = getBookLocaleLabels(metadata.language, options.uiLang);
    const coverBlock = coverDataUri
      ? `<div class="cover-wrap"><img src="${escapeXml(coverDataUri)}" alt="${escapeXml(labels.cover)}"/></div>`
      : '';

    const safeLang = normalizeBcp47Language(metadata.language, 'pt');
    const safeStylesheet = String(options.stylesheet || '').replace(/<\/style/gi, '<\\/style');
    const effectiveComicMode = resolveEffectiveComicLayout(options, parsedChapters, metadata);
    const comicExtraCss =
      effectiveComicMode === 'webtoon'
        ? `\n    ${WEBTOON_STRIP_CSS.replace(/<\/style/gi, '<\\/style')}`
        : effectiveComicMode === 'manga-rtl' || effectiveComicMode === 'comic-ltr'
          ? '\n    .chapter-content img { display: block; max-width: 100%; height: auto; margin: 0.75rem auto; }'
          : '';
    const bodyClassAttr = effectiveComicMode === 'webtoon' ? ' class="wpb-webtoon"' : '';
    let endBlock = '';
    if (options.addEndPage !== false) {
      const endHeading = String(options.endPageTitle || '').trim() || labels.endOfBook;
      const endMsg = String(options.endPageMessage ?? '').trim() || labels.thankYou;
      const msgHtml = endMsg
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `<p>${escapeXml(l)}</p>`)
        .join('');
      const metaParts = [];
      if (options.endShowSummary !== false) {
        const capWord = labels.chapterWord(parsedChapters.length);
        metaParts.push(`<p><strong>${escapeXml(bookTitle)}</strong> — ${escapeXml(metadata.author || '<unknown>')} (${parsedChapters.length} ${capWord})</p>`);
      }
      if (options.endShowSource !== false && metadata.startingUrl && /^https?:\/\//i.test(metadata.startingUrl)) {
        metaParts.push(`<p>${labels.source}: <a href="${escapeXml(metadata.startingUrl)}">${escapeXml(metadata.startingUrl)}</a></p>`);
      }
      const dateStr = new Date().toISOString().slice(0, 10);
      const genHtml = options.endShowGenerator !== false
        ? `<p class="end-colophon">${labels.generatedWith} • ${dateStr}</p>`
        : '';
      endBlock = `\n  <footer class="end-page">\n    <hr class="end-divider" />\n    <h2>${escapeXml(endHeading)}</h2>\n    <div class="end-message">${msgHtml}</div>\n    ${metaParts.length ? `<div class="end-meta">${metaParts.join('')}</div>` : ''}\n    ${genHtml}\n  </footer>`;
    }

    const tocHeading = String(options.tocTitle || '').trim() || labels.toc;
    const { hasInfoPage, includeTocPage: includeToc } = resolveFrontMatterModes(parsedChapters, options);
    const tocBlock = includeToc
      ? `\n  <nav class="toc-box">\n    <h2>${escapeXml(tocHeading)} (${parsedChapters.length} ${labels.chapterWord(parsedChapters.length)})</h2>\n    <ol>\n      ${tocLinks}\n    </ol>\n  </nav>`
      : '';
    const PAGE_SIZE_CSS = { a4: 'A4', letter: 'letter', a5: 'A5' };
    const PAGE_MARGIN_CSS = { compact: '10mm 10mm', standard: '18mm 16mm', wide: '24mm 22mm' };
    const pageSizeRule = PAGE_SIZE_CSS[options.pdfPageSize] ? `size: ${PAGE_SIZE_CSS[options.pdfPageSize]}; ` : '';
    const pageMarginRule = PAGE_MARGIN_CSS[options.pdfMargins] || PAGE_MARGIN_CSS.standard;
    const pdfChapterBreak = options.pdfChapterBreak !== false;
    const chapterPrintBreakCss = pdfChapterBreak
      ? `.chapter { break-before: page; page-break-before: always; }
      .chapter-sep { display: none; }`
      : `.chapter { break-before: auto; page-break-before: auto; }
      .chapter-sep { margin: 1.5rem 0; border-top: 1px solid #cbd5e1; }`;
    const html = `<!DOCTYPE html>
<html lang="${escapeXml(safeLang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <title>${escapeXml(bookTitle)}</title>
  <style>
    :root { color-scheme: light dark; }
    body { max-width: 74ch; margin: 2rem auto; padding: 0 1.25rem; font-size: 1.05rem; }
    .cover-wrap img { max-height: 460px; margin: 0 auto 1.5rem; display: block; border-radius: 8px; }
    .toc-box { border: 1px solid #8884; padding: 1rem 1.25rem; border-radius: 10px; margin: 1.5rem 0 2.5rem; }
    .toc-box ol { max-height: 360px; overflow-y: auto; }
    .chapter-sep { margin: 3rem 0; border: none; border-top: 2px solid #8884; }
    @page { ${pageSizeRule}margin: ${pageMarginRule}; }
    @media print {
      :root { color-scheme: light; }
      body { max-width: none; margin: 0; padding: 0; color: #111; background: #fff; font-size: 11pt; }
      header { break-after: page; page-break-after: always; }
      .toc-box { border-color: #cbd5e1; break-after: page; page-break-after: always; }
      .toc-box ol { max-height: none; overflow: visible; }
      ${chapterPrintBreakCss}
      h1, h2, h3, h4 { break-after: avoid; page-break-after: avoid; }
      img, figure, blockquote, pre, table { break-inside: avoid; page-break-inside: avoid; }
      p { orphans: 3; widows: 3; }
      .end-page { break-before: page; page-break-before: always; }
      a { color: inherit; text-decoration: none; }
    }
    ${safeStylesheet}${comicExtraCss}
  </style>
</head>
<body${bodyClassAttr}>
  ${hasInfoPage ? `<header>\n    ${coverBlock}\n    <h1>${escapeXml(bookTitle)}</h1>\n    <p class="wpb-center"><strong>${labels.author}:</strong> ${escapeXml(metadata.author || '<unknown>')}</p>\n    ${metadata.synopsis ? `<div class="info-box"><p>${escapeXml(metadata.synopsis).replace(/\n+/g, '</p><p>')}</p></div>` : ''}\n  </header>` : coverBlock ? `<header>${coverBlock}</header>` : ''}${tocBlock}
  <main>
    ${sections.join('\n<hr class="chapter-sep"/>\n')}
  </main>${endBlock}
</body>
</html>`;

    onProgress({ phase: 'packaging' });

    return new Blob([html], { type: this.mimeType });
  }
}
