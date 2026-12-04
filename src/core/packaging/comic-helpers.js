/**
 * Manga, HQ, and Webtoon domain helpers: noise/decorative image filtering, page-size heuristics,
 * reading-direction detection, EPUB 3 Fixed-Layout XHTML builders, and ComicInfo.xml v2.0 generation.
 */
import { escapeXml } from '../sanitizer/sanitizer.js';
import { normalizeBcp47Language } from './epub-frontmatter-templates.js';

const DECORATIVE_URL_RX =
  /(?:^|[/_.-])(?:favicon|avatar|gravatar|emoji|smiley|smilie|emoticon|spinner|loader|loading|placeholder|transparent|spacer|pixel|1x1|badge|patreon|ko-?fi|paypal|discord|twitter|facebook|instagram|subscribe-?btn|banner-?ad|ad-?banner|adsense)(?:[/_.-]|$)/i;

const DECORATIVE_ALT_RX =
  /^(?:avatar|emoji|smiley|icon|logo|badge|patreon|ko-?fi|discord|spinner|loading)$/i;

const WEBTOON_HINT_RX =
  /(?:^|[^\p{L}\p{N}_])(?:webtoon|manhwa|manhua|long[\s_-]*strip|vertical[\s_-]*scroll|scrolltoon)(?:$|[^\p{L}\p{N}_])/iu;

const MANGA_RTL_HINT_RX =
  /(?:^|[^\p{L}\p{N}_])(?:mang[aá]|doujinshi|tankobon|shou?nen|shou?jo|seinen|josei|kodomo|isekai|yonkoma)(?:$|[^\p{L}\p{N}_])/iu;

export const FIXED_LAYOUT_CSS = `@charset "utf-8";
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: #000000;
}
.fxl-page {
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.fxl-page img {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  margin: 0;
}
`;

export const WEBTOON_STRIP_CSS = `
/* Webtoon / Long-Strip Vertical Reader Layout */
body.wpb-webtoon, .wpb-webtoon body {
  margin: 0 auto;
  padding: 0;
  max-width: 960px;
}
.wpb-webtoon img, main img, .chapter-content img {
  display: block;
  width: 100%;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
  padding: 0;
  border: none;
  border-radius: 0;
}
.wpb-webtoon p:has(> img), .chapter-content p:has(> img) {
  margin: 0;
  padding: 0;
  text-indent: 0;
}
`;

/**
 * Identify clearly non-page decorative or tracking assets (avatars, emojis, badges, spinners)
 * without rejecting real comic/manga page filenames like `001.webp` or `ch12_p04.jpg`.
 */
export function isDecorativeOrNoiseImageUrl(url, alt = '') {
  const cleanUrl = String(url || '').trim();
  const cleanAlt = String(alt || '').trim();
  if (cleanAlt && DECORATIVE_ALT_RX.test(cleanAlt)) return true;
  if (!cleanUrl || /^data:image\/svg\+xml/i.test(cleanUrl)) return true;
  try {
    const parsed = new URL(cleanUrl, 'https://example.invalid');
    const pathAndQuery = `${parsed.pathname}${parsed.search}`;
    if (DECORATIVE_URL_RX.test(pathAndQuery)) return true;
    const wParam = parseInt(parsed.searchParams.get('w') || parsed.searchParams.get('width') || '', 10);
    const hParam = parseInt(parsed.searchParams.get('h') || parsed.searchParams.get('height') || '', 10);
    if (wParam > 0 && wParam < 96 && hParam > 0 && hParam < 96) {
      return true;
    }
  } catch {
    if (DECORATIVE_URL_RX.test(cleanUrl)) return true;
  }
  return false;
}

/**
 * Check decoded pixel dimensions against comic-page heuristics.
 * Fails open when dimensions are unknown (`null`).
 */
export function isLikelyComicPageSize(dims, { minDimensionPx = 160 } = {}) {
  if (!dims || !dims.width || !dims.height) return true;
  const { width, height } = dims;
  const minPx = Math.max(32, Math.trunc(Number(minDimensionPx) || 160));
  if (width < 48 || height < 48) return false;
  if (width < minPx && height < minPx) return false;
  if (height < 64 && width / height > 6) return false;
  return true;
}

/**
 * Filter out decorative assets and tiny icons/banners from an ordered list of chapter images,
 * gracefully falling back to the original non-empty list if filtering would drop all images.
 */
export function filterComicImagesWithFallback(
  items = [],
  { filterSmall = true, minDimensionPx = 160 } = {}
) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0 || !filterSmall) return [...list];

  const kept = list.filter((item) => {
    const url = item?.url || item?.originalUrl || '';
    const alt = item?.alt || '';
    if (isDecorativeOrNoiseImageUrl(url, alt)) return false;
    return isLikelyComicPageSize(item?.dims || null, { minDimensionPx });
  });

  return kept.length > 0 ? kept : [...list];
}

/**
 * Analyze parsed chapters to distinguish image-centric books (Manga / HQ / Webtoon)
 * from illustrated prose books (e.g. Light Novels with occasional inserts).
 */
export function detectComicChaptersProfile(parsedChapters = []) {
  const chapters = Array.isArray(parsedChapters) ? parsedChapters : [];
  let totalImages = 0;
  let totalWords = 0;
  let chaptersWithImages = 0;

  for (const pc of chapters) {
    const imgs = Array.isArray(pc?.images) ? pc.images.length : 0;
    totalImages += imgs;
    if (imgs > 0) chaptersWithImages++;
    let chText = '';
    for (const node of pc?.nodes || []) {
      chText += ` ${node?.textContent || ''}`;
    }
    const words = chText.trim().split(/\s+/).filter(Boolean).length;
    totalWords += words;
  }

  const count = chapters.length;
  const avgImagesPerChapter = count > 0 ? totalImages / count : 0;
  const wordsPerImage = totalImages > 0 ? totalWords / totalImages : Infinity;
  const isComicBook =
    count > 0 &&
    totalImages >= 4 &&
    chaptersWithImages >= Math.ceil(count * 0.5) &&
    wordsPerImage <= 15;

  return {
    isComicBook,
    totalImages,
    totalWords,
    chaptersWithImages,
    avgImagesPerChapter
  };
}

/**
 * Determine effective comic layout mode ('reflowable' | 'manga-rtl' | 'comic-ltr' | 'webtoon').
 */
export function resolveEffectiveComicLayout(options = {}, parsedChapters = [], metadata = {}) {
  const requested = String(options?.comicLayoutMode || 'auto').trim();
  if (
    requested === 'reflowable' ||
    requested === 'manga-rtl' ||
    requested === 'comic-ltr' ||
    requested === 'webtoon'
  ) {
    return requested;
  }

  const profile = detectComicChaptersProfile(parsedChapters);
  if (!profile.isComicBook) {
    return 'reflowable';
  }

  const hints = [
    metadata?.title,
    ...(Array.isArray(metadata?.genres) ? metadata.genres : []),
    metadata?.synopsis,
    metadata?.startingUrl
  ]
    .filter(Boolean)
    .join(' ');
  const lang = String(metadata?.language || '').trim().toLowerCase();

  if (WEBTOON_HINT_RX.test(hints) || /^ko(?:-|$)/i.test(lang)) {
    return 'webtoon';
  }
  if (MANGA_RTL_HINT_RX.test(hints) || /^ja(?:-|$)/i.test(lang)) {
    return 'manga-rtl';
  }
  return 'comic-ltr';
}

/**
 * Build a Fixed-Layout (pre-paginated) EPUB 3 XHTML5 page displaying a single comic/manga image.
 */
export function buildFixedLayoutPageXhtml({
  title,
  imageHref,
  alt = '',
  width = 1000,
  height = 1400,
  lang = 'pt',
  stylesheetHref = '../styles/fxl.css'
}) {
  const safeW = Math.max(100, Math.min(32768, Math.trunc(Number(width) || 1000)));
  const safeH = Math.max(100, Math.min(32768, Math.trunc(Number(height) || 1400)));
  const safeLang = normalizeBcp47Language(lang, 'pt');

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(safeLang)}" lang="${escapeXml(safeLang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${safeW}, height=${safeH}" />
  <title>${escapeXml(title || 'Page')}</title>
  <link rel="stylesheet" type="text/css" href="${escapeXml(stylesheetHref)}" />
</head>
<body>
  <div class="fxl-page">
    <img src="${escapeXml(imageHref)}" alt="${escapeXml(alt || title || 'Page')}" />
  </div>
</body>
</html>`;
}

/**
 * Generate a ComicInfo.xml v2.0 metadata file for CBZ comic/manga archives.
 */
export function buildComicInfoXml({
  metadata = {},
  bookTitle = 'WebPullBook',
  seriesName = '',
  seriesIndex = 1,
  pages = [],
  comicLayoutMode = 'comic-ltr'
}) {
  const safeTitle = String(bookTitle || metadata.title || 'WebPullBook').trim();
  const safeSeries = String(seriesName || metadata.title || safeTitle).trim();
  const parsedIdx = Number(seriesIndex);
  const safeNumber = Number.isFinite(parsedIdx) && parsedIdx > 0 ? String(parsedIdx) : '1';
  const writer = String(metadata.author || '').trim();
  const summary = String(metadata.synopsis || '').trim();
  const genres = Array.isArray(metadata.genres) ? metadata.genres.map((g) => String(g || '').trim()).filter(Boolean) : [];
  const webUrl = String(metadata.startingUrl || '').trim();
  const langIso = normalizeBcp47Language(metadata.language, 'pt').slice(0, 8);
  const mangaTag =
    comicLayoutMode === 'manga-rtl'
      ? 'YesAndRightToLeft'
      : comicLayoutMode === 'webtoon'
        ? 'Yes'
        : 'No';

  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<ComicInfo xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    `  <Title>${escapeXml(safeTitle)}</Title>`,
    `  <Series>${escapeXml(safeSeries)}</Series>`,
    `  <Number>${escapeXml(safeNumber)}</Number>`
  ];
  if (summary) lines.push(`  <Summary>${escapeXml(summary)}</Summary>`);
  if (writer && writer !== '<unknown>') lines.push(`  <Writer>${escapeXml(writer)}</Writer>`);
  if (genres.length > 0) lines.push(`  <Genre>${escapeXml(genres.join(', '))}</Genre>`);
  if (webUrl && /^https?:\/\//i.test(webUrl)) lines.push(`  <Web>${escapeXml(webUrl)}</Web>`);
  if (langIso) lines.push(`  <LanguageISO>${escapeXml(langIso)}</LanguageISO>`);
  lines.push(`  <PageCount>${pages.length}</PageCount>`);
  lines.push(`  <Manga>${mangaTag}</Manga>`);

  if (pages.length > 0) {
    lines.push('  <Pages>');
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const attrs = [`Image="${i}"`, `Type="${escapeXml(p.type || 'Story')}"`];
      if (p.size > 0) attrs.push(`ImageSize="${Math.trunc(p.size)}"`);
      if (p.width > 0 && p.height > 0) {
        attrs.push(`ImageWidth="${Math.trunc(p.width)}"`, `ImageHeight="${Math.trunc(p.height)}"`);
        if (p.width > p.height * 1.15 && p.type !== 'FrontCover') {
          attrs.push('DoublePage="true"');
        }
      }
      lines.push(`    <Page ${attrs.join(' ')} />`);
    }
    lines.push('  </Pages>');
  }

  lines.push('</ComicInfo>');
  return lines.join('\n');
}
