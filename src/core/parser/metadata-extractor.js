/**
 * Shared metadata extraction helpers (JSON-LD, <dl> pairs, Open Graph, headings, synopsis,
 * genres, and cover URL resolution) used by BaseParser and its adapters.
 */
import {
  extractCleanSynopsis,
  normalizeAuthorName,
  normalizeSpaces,
  resolveSafeHttpUrl,
  toHighResCoverUrl
} from '../text-utils.js';

const HEADING_PERMALINK_SELECTOR =
  '.sr-only, .visually-hidden, [aria-hidden="true"], a.headerlink, a.header-anchor, a.anchor-link, a.anchorjs-link, a.hash-link, a.permalink';

const HEADING_BLOCK_CHILD_SELECTOR = 'div, p, li, section, header, footer, h1, h2, h3, h4, h5, h6';

export function extractCleanHeadingText(el) {
  if (!el) return '';
  const clone = el.cloneNode(true);
  const ownerDoc = clone.ownerDocument || globalThis.document;
  for (const noise of clone.querySelectorAll(HEADING_PERMALINK_SELECTOR)) {
    noise.remove();
  }
  for (const a of clone.querySelectorAll('a')) {
    if (/^[¶§#]+$/.test(normalizeSpaces(a.textContent))) {
      a.remove();
    }
  }
  if (ownerDoc?.createTextNode) {
    for (const br of clone.querySelectorAll('br')) {
      br.replaceWith(ownerDoc.createTextNode(' '));
    }
    for (const block of clone.querySelectorAll(HEADING_BLOCK_CHILD_SELECTOR)) {
      block.before(ownerDoc.createTextNode(' '));
      block.after(ownerDoc.createTextNode(' '));
    }
  }
  return normalizeSpaces(clone.textContent).replace(/\s*¶+$/, '').trim();
}

/**
 * Extract JSON-LD schema.org Book / Article metadata if embedded in the page.
 */
export function extractJsonLdMetadata(doc) {
  const result = {};
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(script.textContent || '{}');
      const nodes = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];
      const idLookup = new Map();
      for (const item of nodes) {
        if (item && typeof item === 'object' && typeof item['@id'] === 'string') {
          idLookup.set(item['@id'], item);
        }
      }
      const resolvePersonName = (entry) => {
        if (typeof entry === 'string') return normalizeSpaces(entry);
        if (!entry || typeof entry !== 'object') return '';
        if (typeof entry.name === 'string') return normalizeSpaces(entry.name);
        if (typeof entry['@id'] === 'string' && idLookup.has(entry['@id'])) {
          const target = idLookup.get(entry['@id']);
          if (typeof target?.name === 'string') return normalizeSpaces(target.name);
        }
        return '';
      };
      const resolveImageUrlField = (imgField) => {
        if (typeof imgField === 'string') return imgField.trim();
        if (Array.isArray(imgField)) {
          for (const entry of imgField) {
            const found = resolveImageUrlField(entry);
            if (found) return found;
          }
          return '';
        }
        if (imgField && typeof imgField === 'object') {
          const raw = imgField.url || imgField.contentUrl;
          if (typeof raw === 'string') return raw.trim();
          if (typeof imgField['@id'] === 'string' && idLookup.has(imgField['@id'])) {
            const target = idLookup.get(imgField['@id']);
            if (target && target !== imgField) return resolveImageUrlField(target);
          }
        }
        return '';
      };
      for (const item of nodes) {
        if (!item || typeof item !== 'object') continue;
        const typeStr = String(item?.['@type'] || '');
        if (/Book|Novel|CreativeWork|Article|WebPage/i.test(typeStr)) {
          if (!result.title && typeof item.name === 'string') {
            result.title = normalizeSpaces(item.name);
          }
          if (!result.author && item.author) {
            const authors = Array.isArray(item.author) ? item.author : [item.author];
            const names = authors.map(resolvePersonName).filter(Boolean);
            if (names.length) result.author = names.join(', ');
          }
          if (!result.synopsis && typeof item.description === 'string') {
            result.synopsis = normalizeSpaces(item.description);
          }
          if (!result.coverUrl && item.image) {
            const imgVal = resolveImageUrlField(item.image);
            if (imgVal) result.coverUrl = imgVal;
          }
          if (!result.status && typeof item.creativeWorkStatus === 'string') {
            result.status = normalizeSpaces(item.creativeWorkStatus);
          }
          if ((!result.genres || result.genres.length === 0) && item.genre) {
            const rawGenres = Array.isArray(item.genre) ? item.genre : [item.genre];
            const genres = rawGenres
              .filter((g) => typeof g === 'string')
              .map((g) => normalizeSpaces(g))
              .filter(Boolean);
            if (genres.length > 0) result.genres = genres;
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return result;
}

export function extractDlMetadata(doc) {
  const out = {};
  for (const dt of doc.querySelectorAll('dl dt')) {
    const label = normalizeSpaces(dt.textContent).toLowerCase();
    let dd = dt.nextElementSibling;
    if (dd && dd.tagName?.toLowerCase() !== 'dd') {
      dd = null;
    }
    if (!dd && dt.parentElement?.tagName?.toLowerCase() !== 'dl') {
      dd = dt.parentElement?.querySelector('dd') || null;
    }
    const value = normalizeSpaces(dd?.textContent);
    if (!value) continue;
    if (!out.author && /^(?:autor|author|writer|escritor)$/i.test(label)) {
      out.author = value;
    } else if (!out.status && /^(?:status|situa[çc][ãa]o|state)$/i.test(label)) {
      out.status = value;
    }
  }
  return out;
}

function extractNextRscAuthor(doc, invalidAuthorRx) {
  if (!doc?.querySelectorAll) return '';
  const scripts = doc.querySelectorAll('script');
  const limit = Math.min(scripts.length, 30);
  const RX_ESCAPED = /\\"author\\"\s*:\s*\\"([^"\\]{2,60})\\"/g;
  const RX_PLAIN = /"author"\s*:\s*"([^"\\]{2,60})"/g;
  const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (let i = 0; i < limit; i++) {
    const raw = scripts[i].textContent || '';
    if (!raw.includes('__next_f.push') || !raw.includes('author')) continue;
    for (const rx of [RX_ESCAPED, RX_PLAIN]) {
      rx.lastIndex = 0;
      let match;
      while ((match = rx.exec(raw)) !== null) {
        let candidate = match[1].trim();
        try {
          candidate = JSON.parse(`"${candidate}"`);
        } catch {
          // keep raw trimmed value
        }
        candidate = normalizeSpaces(candidate);
        if (!candidate || candidate.length < 2 || candidate.length > 60) continue;
        if (invalidAuthorRx.test(candidate)) continue;
        if (/^https?:\/\//i.test(candidate) || UUID_RX.test(candidate) || /^\d+$/.test(candidate)) continue;
        return candidate;
      }
    }
  }
  return '';
}

function extractAuthorCandidate(doc) {
  const INVALID_AUTHOR_RX = /^(?:authors?|autores?|all\s+authors?|ongoing|completed?|hiatus|dropped|unknown|n\/?a|none|tba|-+)$/i;
  const pickClean = (el) => {
    if (!el) return '';
    const link = el.querySelector?.('a');
    if (link) {
      const linkTxt = normalizeSpaces(link.textContent || '');
      if (linkTxt && linkTxt.length <= 60) return linkTxt;
    }
    return normalizeSpaces(el.textContent || '');
  };
  const directEl = doc.querySelector('[rel="author"], [itemprop="author"], [data-testid*="author" i], .author a, .author');
  const direct = pickClean(directEl);
  if (direct && !INVALID_AUTHOR_RX.test(direct)) return direct;
  for (const el of doc.querySelectorAll('[class*="author" i]')) {
    if (el.closest('header, footer, nav, aside, #comments, .comments')) continue;
    const cls = String(el.getAttribute('class') || '').toLowerCase();
    const txt = pickClean(el);
    if (!txt || txt.length > 80 || INVALID_AUTHOR_RX.test(txt)) continue;
    if (/\b(?:bio|note|comment|avatar|img|icon|box|card|wrap|list|section)\b/.test(cls) && txt.length > 60) {
      continue;
    }
    return txt;
  }
  for (const a of doc.querySelectorAll('a[href*="/author/"], a[href*="/authors/"], a[href*="/autor/"], a[href*="/writer/"]')) {
    if (a.closest('header, footer, nav, aside, #comments, .comments, [class*="related" i]')) continue;
    const txt = normalizeSpaces(a.textContent || '');
    if (txt.length >= 2 && txt.length <= 60 && !INVALID_AUTHOR_RX.test(txt)) {
      return txt;
    }
  }
  const scope = doc.querySelector('main, article') || doc.body;
  if (scope?.querySelectorAll) {
    const EXACT_LABEL_RX = /^(?:author|autor|writer|escritor|written\s+by|authored\s+by|by|作者)\s*[:：]?$/i;
    const INLINE_LABEL_RX = /^(?:author|autor|writer|escritor|written\s+by|authored\s+by|作者)\s*[:：]\s*(.{2,60})$/i;
    const candidates = scope.querySelectorAll('span, dt, th, strong, b, label, p, div');
    const limit = Math.min(candidates.length, 140);
    for (let i = 0; i < limit; i++) {
      const el = candidates[i];
      if (el.closest('header, footer, nav, aside, #comments, .comments, [class*="related" i]')) continue;
      if (el.querySelector?.('p, div, ul, ol, table, section, article')) continue;
      const raw = normalizeSpaces(el.textContent || '');
      if (!raw || raw.length > 90) continue;
      if (EXACT_LABEL_RX.test(raw)) {
        const sibling = el.nextElementSibling;
        if (sibling) {
          const val = pickClean(sibling);
          if (val.length >= 2 && val.length <= 60 && !INVALID_AUTHOR_RX.test(val)) {
            return val;
          }
        }
        continue;
      }
      const inlineMatch = raw.match(INLINE_LABEL_RX);
      if (inlineMatch) {
        const val = normalizeSpaces(inlineMatch[1]);
        if (val.length >= 2 && val.length <= 60 && !INVALID_AUTHOR_RX.test(val)) {
          return val;
        }
      }
    }
  }
  return extractNextRscAuthor(doc, INVALID_AUTHOR_RX);
}

export function extractCommonMetadata(doc, targetUrl, overrides = {}) {
  const jsonLd = overrides.jsonLd ?? extractJsonLdMetadata(doc);
  const dlMeta = overrides.dlMeta ?? extractDlMetadata(doc);
  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content');
  const isUsableBookH1 = (el) => {
    if (!el) return false;
    if (el.closest('header, nav, .menu, .navbar, [class*="menu" i]')) return false;
    const txt = extractCleanHeadingText(el);
    return Boolean(txt && !/\b(?:bar\s+menu|navigation|search)\b|^menu$/i.test(txt));
  };
  const h1El =
    Array.from(doc.querySelectorAll('main h1, article h1, h1.post-title, h1.entry-title')).find(isUsableBookH1) ||
    Array.from(doc.querySelectorAll('h1')).find(isUsableBookH1) ||
    doc.querySelector('h1');
  const h1Raw = extractCleanHeadingText(h1El);
  const h1Title = h1Raw && !/\b(?:bar\s+menu|navigation|search)\b|^menu$/i.test(h1Raw) ? h1Raw : '';
  const title = normalizeSpaces(h1Title || jsonLd.title || ogTitle || doc.title) || 'WebPullBook';

  const rawHtmlLang = (doc.documentElement?.getAttribute?.('lang') || '').trim().replace(/_/g, '-');
  const metaContentLang = (
    doc.querySelector('meta[http-equiv="content-language"]')?.getAttribute('content') ||
    doc.querySelector('meta[property="og:locale"]')?.getAttribute('content') ||
    ''
  )
    .trim()
    .replace(/_/g, '-');
  let language = (rawHtmlLang || metaContentLang).split('-')[0].toLowerCase();
  if (!language) {
    const sampleText = `${title} ${normalizeSpaces(doc.title || '')}`;
    if (/[\u3040-\u30ff]/.test(sampleText)) language = 'ja';
    else if (/[\uac00-\ud7af]/.test(sampleText)) language = 'ko';
    else if (/[\u4e00-\u9fff]/.test(sampleText)) language = 'zh';
    else language = 'pt';
  }

  const ogSiteName = normalizeSpaces(doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || '');
  const rawMetaAuthor = normalizeSpaces(doc.querySelector('meta[name="author"]')?.getAttribute('content') || '');
  const validMetaAuthor =
    rawMetaAuthor && !(ogSiteName && rawMetaAuthor.toLowerCase() === ogSiteName.toLowerCase()) ? rawMetaAuthor : '';
  const authorMetaRaw = validMetaAuthor || extractAuthorCandidate(doc) || dlMeta.author || '';
  const authorMeta = normalizeSpaces(authorMetaRaw).replace(/^(?:author|autor|writer|escritor|by|作者)\s*[:：]?\s*/i, '');
  const author = normalizeAuthorName(authorMeta || jsonLd.author) || '<unknown>';

  const status = dlMeta.status || jsonLd.status || '';

  let genres = Array.isArray(jsonLd.genres) ? [...jsonLd.genres] : [];
  if (genres.length === 0) {
    const seenGenres = new Set();
    for (const a of doc.querySelectorAll('a[rel="tag"], .tags a, .genres a')) {
      if (a.closest('#comments, .comments, footer, [class*="related" i], [id*="parecidas" i]')) continue;
      const g = normalizeSpaces(a.textContent);
      if (g && !seenGenres.has(g)) {
        seenGenres.add(g);
        genres.push(g);
      }
    }
  }

  const ogCoverRaw = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
  const ogCover = /\/(?:og-default|default-og)\./i.test(ogCoverRaw) ? '' : ogCoverRaw;
  const rawCover =
    ogCover ||
    jsonLd.coverUrl ||
    doc.querySelector('.cover img, .thumb img, .book-cover img, main img')?.getAttribute('src') ||
    '';
  let coverUrl = rawCover ? resolveSafeHttpUrl(rawCover, targetUrl) || '' : '';
  if (!coverUrl) {
    const blobCoverData = (
      doc.querySelector('img[data-wpb-blob-cover]')?.getAttribute('data-wpb-blob-cover') || ''
    ).trim();
    if (/^data:image\/(?:jpeg|png|webp);base64,/i.test(blobCoverData)) {
      coverUrl = blobCoverData;
    }
  }

  let synContainer = doc.querySelector(
    '.synopsis, .description, .summary, [itemprop="description"], [data-testid*="synopsis"], [data-testid*="description"]'
  );
  if (!synContainer) {
    const entryContent = doc.querySelector('.entry-content');
    if (entryContent) {
      if (entryContent.querySelectorAll('a[href]').length < 8) {
        synContainer = entryContent;
      } else {
        const cleanedEntry = entryContent.cloneNode(true);
        for (const rm of cleanedEntry.querySelectorAll(
          'table, ul, ol, nav, .pagination, .nav-links, .chapter-list, .eplister, form, script, style'
        )) {
          rm.remove();
        }
        const leadingPs = Array.from(cleanedEntry.querySelectorAll('p'));
        const leadingText = normalizeSpaces(leadingPs.map((p) => p.textContent || '').join(' '));
        const leadingLinkCount = leadingPs.reduce((sum, p) => sum + p.querySelectorAll('a[href]').length, 0);
        if (leadingText.length >= 40 && leadingLinkCount <= 2) {
          synContainer = cleanedEntry;
        }
      }
    }
  }
  const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content');
  const synopsis = extractCleanSynopsis(synContainer) || jsonLd.synopsis || normalizeSpaces(ogDesc);

  return {
    startingUrl: targetUrl,
    title,
    author,
    language,
    status,
    genres,
    synopsis,
    coverUrl: toHighResCoverUrl(coverUrl) || coverUrl,
    coverThumbUrl: coverUrl
  };
}
