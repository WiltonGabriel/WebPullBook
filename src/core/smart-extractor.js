import { fetchDocumentWithOptions } from './net-fetcher.js';
import { isDescendantOf } from './parser-helpers.js';
import { buildReadableSelector, isStableCssClass } from './selector-utils.js';
import {
  ensureAscendingChapterOrder,
  extractVolumeLabel,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from './text-utils.js';

export const EXCLUDED_CONTAINER_SELECTOR =
  'nav, header, footer, aside, .menu, .navbar, .sidebar, #sidebar, #comments, .comments, [id*="comments" i], [id*="comentarios" i], [class*="related" i], [id*="parecidas" i], [class*="recommend" i], .pagination, .breadcrumb, .genres, .tags, .genre-list, .tag-list, .categories, .category-list, [class*="genre" i], [class*="tag-list" i], [class*="tags" i], [data-testid*="genre" i], [data-testid*="tag" i], [aria-label*="leia tamb" i], [aria-label*="relacionad" i], [aria-label*="recomend" i], [aria-label*="related" i], [aria-label*="similar" i], [aria-label*="more like" i], [aria-label*="also like" i], [aria-label*="gêneros" i], [aria-label*="generos" i], [aria-label*="genres" i], .navbox, .vertical-navbox, .sistersitebox, .catlinks, #catlinks, .mw-editsection, .hatnote, .ambox, .references, .reflist';

export const CHAPTER_HINT_RX =
  /\b(?:cap[íi]tulo|chapter|cap\.?|ch\.?|ep\.?|epis[óo]dio|episode|part|parte|volume|vol\.?|book|livro|pr[óo]logo|prologue|ep[íi]logo|epilogue|se[çc][ãa]o|section|lesson|li[çc][ãa]o|guia|guide)(?:\b|(?=\d))/i;

export const URL_HINT_RX =
  /(?:^|[/?&#_-])(?:cap|chapter|ch|ep|vol|parte|read|lesson|section|guide|doc|post|article)(?:[-_/\d]|$)/i;

export const TAXONOMY_PATH_RX =
  /(?:^|\/)(?:genero|generos|genre|genres|tag|tags|category|categories|categoria|categorias|author|authors|autor|autores|perfil|profile|user|users|login|register|signup|signin|account|search|busca|sobre|about|contato|contact|privacy|privacidade|terms|termos|dmca|cookie|cookies|feed|rss)(?:\/|$)/i;

export const TAXONOMY_QUERY_KEY_RX =
  /^(?:genre|genres|genero|generos|tag|tags|category|categories|categoria|categorias|filter|filters|sort|order|status|type|tipo)$/i;

const WIKI_UTILITY_ACTION_RX =
  /^(?:edit|submit|history|info|purge|raw|delete|protect|watch|unwatch)$/i;

const WIKI_UTILITY_QUERY_KEY_RX = /^(?:veaction|redlink|oldid|diff|printable)$/i;

const WIKI_UTILITY_NAMESPACE_RX =
  /(?:^|\/)(?:Special|Especial|File|Ficheiro|Arquivo|Image|Imagem|Category|Categoria|Help|Ajuda|Portal|Template|Predefini[çc][ãa]o|Talk|Discuss[ãa]o|User|Usu[áa]rio|Utilizador|Wikipedia|Wikip[ée]dia|MediaWiki|Module|M[óo]dulo|TimedText|Draft|Rascunho):/i;

export function isTaxonomyUrl(parsedUrl) {
  if (!parsedUrl) return false;
  const rawPath = parsedUrl.pathname || '';
  if (TAXONOMY_PATH_RX.test(rawPath)) return true;
  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    decodedPath = rawPath;
  }
  if (WIKI_UTILITY_NAMESPACE_RX.test(decodedPath)) return true;
  if (parsedUrl.searchParams) {
    for (const key of parsedUrl.searchParams.keys()) {
      if (TAXONOMY_QUERY_KEY_RX.test(key)) return true;
      if (WIKI_UTILITY_QUERY_KEY_RX.test(key)) return true;
      if (/^action$/i.test(key) && WIKI_UTILITY_ACTION_RX.test(parsedUrl.searchParams.get(key) || '')) {
        return true;
      }
    }
  }
  return false;
}

export const CTA_TEXT_RX =
  /^(?:[▶►▸→»•\s]*)(?:come[çc]ar\s+a\s+ler|ler\s+agora|ler\s+primeiro|continuar\s+lendo|start\s+reading|read\s+now|read\s+first|first\s+chapter|continue\s+reading)(?:\s+.{1,45})?$/i;

const RELATED_SECTION_LABEL_RX =
  /^(?:leia\s+tamb[ée]m|voc[êe]\s+tamb[ée]m(?:\s+pode\s+gostar)?|obras?\s+(?:relacionad|parecid|simil|recomend)\w*|relacionad[oa]s?|recomendad[oa]s?|similares?|parecid[oa]s?|more\s+like\s+this|you\s+may\s+also\s+like|related(?:\s+(?:series|novels|stories|titles|works))?|recommended(?:\s+(?:for\s+you|series|novels|titles))?|similar(?:\s+(?:series|novels|titles))?|read\s+also|popular(?:\s+(?:series|novels|titles))?|trending(?:\s+(?:series|novels))?)$/i;

const MEDIA_BADGE_RX = /\b(?:NOVEL|MANHWA|MANHUA|MANGA|WEBTOON|LIGHT\s*NOVEL)\b/;

const NON_LINK_CHAPTER_ROW_RX =
  /^(?:cap(?:[íi]tulo)?\.?\s*#?\s*(\d+(?:\.\d+)?)|chapter\.?\s*#?\s*(\d+(?:\.\d+)?)|ch\.?\s*#?\s*(\d+(?:\.\d+)?)|ep(?:is[óo]dio|isode)?\.?\s*#?\s*(\d+(?:\.\d+)?)|parte?\.?\s*#?\s*(\d+(?:\.\d+)?)|#\s*(\d+(?:\.\d+)?))\b(?:\s*[:—–-]\s*(.+))?/i;

const TRAILING_RELATIVE_TIME_RX =
  /\s+(?:há\s+\d+\s*[a-z]+|\d+\s*(?:d|h|min|m|s|w|y|dias?|horas?|semanas?|mes(?:es)?|anos?|days?|hours?|mins?|weeks?|months?|years?)(?:\s+ago)?|\d{2}\/\d{2}\/\d{2,4})$/i;

export const NEXT_CHAPTER_EXACT_RX =
  /^(?:[»›→]+\s*)?(?:next(?:\s+(?:chapter|part|page|ep(?:isode)?|post|section))?|pr[óo]xim[oa](?:\s+(?:cap[íi]tulo|parte|p[áa]gina|epis[óo]dio|se[çc][ãa]o))?|cap[íi]tulo\s+seguinte|seguinte|avan[çc]ar|siguiente(?:\s+cap[íi]tulo)?)(?:\s*[»›→]+)?$|^(?:»+|›+|→)$/i;

export const NEXT_CHAPTER_PREFIX_RX =
  /^(?:[»›→]+\s*)?(?:next(?:\s+(?:chapter|part|page|ep(?:isode)?|post|section))?|pr[óo]xim[oa](?:\s+(?:cap[íi]tulo|parte|p[áa]gina|epis[óo]dio|se[çc][ãa]o))?|cap[íi]tulo\s+seguinte|siguiente(?:\s+cap[íi]tulo)?)(?:\s*[:—–-]\s*.{1,80}|\s*[»›→]+)?$/i;

export const PREV_CHAPTER_RX =
  /^(?:[«‹←]+\s*)?(?:prev(?:ious)?(?:\s+(?:chapter|part|page|ep(?:isode)?|post|section))?|anterior(?:\s+(?:cap[íi]tulo|parte|p[áa]gina|epis[óo]dio))?|cap[íi]tulo\s+anterior|voltar)(?:\s*[:—–-]\s*.{1,80}|\s*[«‹←]+)?$|^(?:«+|‹+|←)$/i;

const MENU_TEXT_RX =
  /^(?:home|in[íi]cio|p[áa]gina\s+inicial|login|entrar|sign\s*in|sign\s*up|register|cadastr(?:o|ar)|sobre|about|contato|contact|privacidade|privacy|termos|terms|tags?|categorias?|categories|g[êe]neros?|genres?|buscar|search|ranking|populares?|popular|perfil|profile|faq|ajuda|help|discord|patreon|ko-fi|doar|donate|rss|sitemap)$/i;

const GENRE_TAG_LABEL_RX =
  /^(?:acao|action|aventura|adventure|comedia|comedy|fantasia|fantasy|drama|romance|magia|magic|demonios?|demons?|sobrenatural|supernatural|misterio|mystery|terror|horror|artes?\s+marciais?|martial\s+arts|historico|historical|escolar|vida\s+escolar|school(?:\s+life)?|slice\s+of\s+life|harem|isekai|reencarnacao|reincarnation|sistema|system|cultivo|cultivation|esportes?|sports?|psicologico|psychological|tragedia|tragedy|suspense|thriller|sci-?fi|ficcao\s+cientifica|science\s+fiction|mecha|shounen|shonen|seinen|shoujo|shojo|josei|wuxia|xianxia|xuanhuan|ecchi|adulto|maduro|mature|guerra|war|militar|military|policial|crime|monstros?|monsters?|vampiros?|vampires?|zumbis?|zombies?|jogos?|games?|litrpg|gamelit|vilao|viloes|villain(?:ess)?|em\s+andamento|completo|concluido|ongoing|completed|hiatus|hiato|dropado|dropped|novel|light\s+novel|web\s+novel|manga|manhwa|manhua|webtoon|oneshot|one-shot)$/;

const HIDDEN_CHAPTER_TAB_RX =
  /^(?:cap[íi]tulos|chapters?|lista\s+de\s+cap[íi]tulos|chapter\s+list|todos\s+os\s+cap[íi]tulos|ver\s+todos(?:\s+os\s+cap[íi]tulos)?|mostrar\s+todos|carregar\s+mais|show\s+all(?:\s+chapters)?|load\s+more|view\s+all|table\s+of\s+contents|sum[áa]rio|[íi]ndice)(?:\s*\(\d+\))?$/i;

const POSITIVE_PROSE_HINT_RX =
  /(?:^|[\s_-])(?:content|chapter|prose|reading|story|novel|texto|capitulo|article|entry|post-body|text-body|chapter-text|markdown-body|doc-content|正文|章节|本文)(?:$|[\s_-])/i;

const NEGATIVE_PROSE_HINT_RX =
  /(?:^|[\s_-])(?:comment|sidebar|footer|widget|recommend|related|share|social|meta|author-bio|author-note|translator-note|nav|menu|banner|promo|donate|patreon|ko-fi|ads|advert|modal|popup|cookie|newsletter|subscribe)(?:$|[\s_-])/i;

const VOLUME_HEADING_RX =
  /\b(?:vol(?:ume)?\.?\s*\d+|book\s*\d+|livro\s*\d+|tome\s*\d+|ano\s*\d+|part(?:e)?\s*(?:\d+|[ivx]+))/i;

/**
 * Normalizes a URL into a structural template so chapter URLs sharing the same pattern
 * (e.g. /book/slug/chapter-1 and /book/slug/chapter-42, or /read?id=10 and /read?id=11)
 * group together cleanly while unrelated site URLs separate out.
 */
export function computeUrlTemplate(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const rawSegs = u.pathname.split('/').filter(Boolean);
    let hasNumericToken = false;

    const normSegs = rawSegs.map((seg, idx) => {
      const clean = seg.replace(/\.(?:html?|php|aspx?)$/i, '');
      const extMatch = seg.match(/(\.(?:html?|php|aspx?))$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : '';
      const isLast = idx === rawSegs.length - 1;

      if (/^\d+$/.test(clean)) {
        hasNumericToken = true;
        return `{N}${ext}`;
      }
      if (/^[a-zA-Z_-]+\d+(?:[-_.]\d+)*$/.test(clean)) {
        hasNumericToken = true;
        return `${clean.replace(/\d+(?:[-_.]\d+)*/, '{N}')}${ext}`;
      }
      if (/^\d+[-_][a-zA-Z0-9_-]+$/.test(clean)) {
        hasNumericToken = true;
        return `{N}-{S}${ext}`;
      }
      if (isLast && clean.length >= 2) {
        if (/\d+/.test(clean)) {
          hasNumericToken = true;
          return `${clean.replace(/\d+/g, '{N}')}${ext}`;
        }
        return `{S}${ext}`;
      }
      return seg.toLowerCase();
    });

    const queryKeys = Array.from(u.searchParams.keys()).sort();
    const normQuery = queryKeys
      .map((k) => {
        const v = u.searchParams.get(k) || '';
        if (/^\d+$/.test(v)) {
          hasNumericToken = true;
          return `${k}={N}`;
        }
        return `${k}={V}`;
      })
      .join('&');

    const dirPrefix = rawSegs.length > 1 ? `/${rawSegs.slice(0, -1).join('/').toLowerCase()}/` : '/';
    const template = `${u.origin}/${normSegs.join('/')}${normQuery ? `?${normQuery}` : ''}`;

    return {
      template,
      dirPrefix,
      origin: u.origin,
      pathname: u.pathname,
      depth: rawSegs.length,
      hasNumericToken
    };
  } catch {
    return {
      template: '',
      dirPrefix: '/',
      origin: '',
      pathname: '',
      depth: 0,
      hasNumericToken: false
    };
  }
}

export function scoreUrlTemplateCoherence(urls = []) {
  if (!Array.isArray(urls) || urls.length === 0) {
    return { coherence: 0, dirCoherence: 0, dominantTemplate: '', dominantDir: '/', numericShare: 0 };
  }
  const tplCounts = new Map();
  const dirCounts = new Map();
  let numericCount = 0;

  for (const url of urls) {
    const info = computeUrlTemplate(url);
    if (!info.template) continue;
    tplCounts.set(info.template, (tplCounts.get(info.template) || 0) + 1);
    dirCounts.set(info.dirPrefix, (dirCounts.get(info.dirPrefix) || 0) + 1);
    if (info.hasNumericToken) numericCount += 1;
  }

  let dominantTemplate = '';
  let maxTpl = 0;
  for (const [tpl, count] of tplCounts.entries()) {
    if (count > maxTpl) {
      maxTpl = count;
      dominantTemplate = tpl;
    }
  }

  let dominantDir = '/';
  let maxDir = 0;
  for (const [dir, count] of dirCounts.entries()) {
    if (count > maxDir) {
      maxDir = count;
      dominantDir = dir;
    }
  }

  return {
    coherence: maxTpl / urls.length,
    dirCoherence: maxDir / urls.length,
    dominantTemplate,
    dominantDir,
    numericShare: numericCount / urls.length
  };
}

export function isMenuLikeLinkCluster(links = []) {
  if (!Array.isArray(links) || links.length === 0) return false;
  let menuMatches = 0;
  let chapterHints = 0;
  for (const l of links) {
    const text = normalizeSpaces(l.text || l.displayTitle || '');
    if (MENU_TEXT_RX.test(text)) menuMatches += 1;
    if (CHAPTER_HINT_RX.test(text) || URL_HINT_RX.test(l.url || '')) chapterHints += 1;
  }
  if (chapterHints >= 3 && menuMatches / links.length < 0.35) return false;
  return menuMatches >= 2 && menuMatches / links.length >= 0.4;
}

function normalizeTagLabel(text) {
  return normalizeSpaces(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isGenreOrTagCluster(links = [], options = {}) {
  if (!Array.isArray(links) || links.length < 2) return false;
  let chapterHints = 0;
  let urlHints = 0;
  let numericHints = 0;
  let genreMatches = 0;
  let wordCountSum = 0;
  let allShortLabels = true;
  const urls = [];

  for (const l of links) {
    const text = normalizeSpaces(l.text || l.displayTitle || '');
    const url = l.url || '';
    if (CHAPTER_HINT_RX.test(text)) chapterHints += 1;
    if (URL_HINT_RX.test(url)) urlHints += 1;
    if (/\d+/.test(text)) numericHints += 1;
    const norm = normalizeTagLabel(text);
    if (norm && GENRE_TAG_LABEL_RX.test(norm)) genreMatches += 1;
    wordCountSum += text ? text.split(/\s+/).filter(Boolean).length : 0;
    if (!text || text.length > 18) allShortLabels = false;
    if (url) urls.push(url);
  }

  if (genreMatches >= 2 && genreMatches / links.length >= 0.35 && chapterHints === 0 && urlHints === 0 && numericHints === 0) {
    return true;
  }
  if (
    genreMatches >= 3 &&
    genreMatches / links.length >= 0.45 &&
    chapterHints + urlHints < Math.max(2, Math.ceil(links.length * 0.25))
  ) {
    return true;
  }

  if (chapterHints > 0 || urlHints > 0 || numericHints > 0) {
    return false;
  }

  if (!options.isExplicit && !options.allowShortTopics && links.length >= 3 && allShortLabels) {
    const avgWordCount = wordCountSum / links.length;
    const tplStats = scoreUrlTemplateCoherence(urls);
    if (tplStats.numericShare === 0 && avgWordCount <= 1.25) {
      return true;
    }
  }

  return false;
}

export function detectHiddenChapterTab(doc) {
  if (!doc?.querySelectorAll) return null;
  const candidates = doc.querySelectorAll('button, [role="tab"], a[href^="#"], summary');
  for (const el of candidates) {
    const label = normalizeSpaces(el.textContent || el.getAttribute?.('aria-label') || '');
    if (!label || label.length > 60) continue;
    if (HIDDEN_CHAPTER_TAB_RX.test(label)) {
      const ariaSelected = el.getAttribute?.('aria-selected');
      const isExpanded = el.getAttribute?.('aria-expanded');
      if (ariaSelected === 'true' || isExpanded === 'true') continue;
      return {
        label,
        tagName: el.tagName?.toLowerCase() || 'button'
      };
    }
  }
  return null;
}

export function extractRssFeedLinks(doc, baseUrl) {
  if (!doc?.querySelectorAll || !baseUrl) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    return [];
  }
  const seen = new Set();
  const feeds = [];
  for (const link of doc.querySelectorAll('link[rel="alternate"][href]')) {
    const type = String(link.getAttribute('type') || '').toLowerCase();
    if (!type.includes('rss') && !type.includes('atom')) continue;
    const absUrl = resolveSafeHttpUrl(link.getAttribute('href'), baseUrl);
    if (!absUrl || seen.has(absUrl)) continue;
    try {
      if (new URL(absUrl).origin !== baseOrigin) continue;
    } catch {
      continue;
    }
    seen.add(absUrl);
    feeds.push({
      url: absUrl,
      title: normalizeSpaces(link.getAttribute('title') || 'RSS/Atom Feed'),
      type
    });
  }
  return feeds;
}

export function parseRssAtomFeed(xmlText, feedUrl, indexUrl = '') {
  if (!xmlText || typeof xmlText !== 'string') {
    return { chapters: [], matchesCurrentPath: false, feedTitle: '' };
  }
  let baseOrigin;
  let indexPrefix;
  try {
    const parsedBase = new URL(indexUrl || feedUrl);
    baseOrigin = parsedBase.origin;
    const segs = parsedBase.pathname.split('/').filter(Boolean);
    indexPrefix = segs.length > 0 ? `/${segs[0].toLowerCase()}/` : '/';
  } catch {
    return { chapters: [], matchesCurrentPath: false, feedTitle: '' };
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.querySelector('parsererror')) {
    return { chapters: [], matchesCurrentPath: false, feedTitle: '' };
  }

  const feedTitle = normalizeSpaces(
    xmlDoc.querySelector('channel > title, feed > title')?.textContent || ''
  );
  const items = Array.from(xmlDoc.querySelectorAll('item, entry'));
  const seen = new Set();
  const chapters = [];
  let pathMatches = 0;

  for (const item of items) {
    const title = normalizeSpaces(item.querySelector('title')?.textContent || '');
    const linkEl = item.querySelector('link[href]') || item.querySelector('link');
    const rawHref = (linkEl?.getAttribute?.('href') || linkEl?.textContent || '').trim();
    const absUrl = resolveSafeHttpUrl(rawHref, feedUrl);
    if (!absUrl || seen.has(absUrl)) continue;
    let pathname = '';
    try {
      const u = new URL(absUrl);
      if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      pathname = (u.pathname || '').toLowerCase();
    } catch {
      continue;
    }
    seen.add(absUrl);
    if (indexPrefix === '/' || pathname.startsWith(indexPrefix)) {
      pathMatches += 1;
    }
    const dateRaw = normalizeSpaces(
      item.querySelector('pubDate, published, updated')?.textContent || ''
    );
    chapters.push({
      url: absUrl,
      numText: '',
      titleText: title || absUrl,
      dateText: dateRaw.slice(0, 16),
      displayTitle: title || absUrl,
      volume: extractVolumeLabel('', title, absUrl),
      included: true
    });
  }

  // RSS/Atom feeds are usually newest-first; normalize to ascending reading order
  const ordered = ensureAscendingChapterOrder(chapters.reverse(), false);
  const matchesCurrentPath =
    ordered.length > 0 && (indexPrefix === '/' || pathMatches / ordered.length >= 0.5);

  return { chapters: ordered, matchesCurrentPath, feedTitle };
}

export function extractSelectChapters(doc, targetUrl) {
  if (!doc?.querySelectorAll || !targetUrl) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    return [];
  }

  const candidates = [];
  for (const select of doc.querySelectorAll('select')) {
    const options = Array.from(select.querySelectorAll('option[value]'));
    if (options.length < 3) continue;
    const seen = new Set();
    const links = [];

    for (const opt of options) {
      const val = (opt.getAttribute('value') || '').trim();
      if (!val || val === '#' || !/^(?:https?:\/\/|\/|\.{1,2}\/)/i.test(val)) continue;
      const absUrl = resolveSafeHttpUrl(val, targetUrl);
      if (!absUrl || seen.has(absUrl)) continue;
      try {
        const u = new URL(absUrl);
        if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      } catch {
        continue;
      }
      const text = normalizeSpaces(opt.textContent) || absUrl;
      if (text.length > 180) continue;
      seen.add(absUrl);
      links.push({ url: absUrl, text, dateText: '', el: opt });
    }

    if (links.length < 3) continue;
    if (isMenuLikeLinkCluster(links) || isGenreOrTagCluster(links)) continue;

    const coherence = scoreUrlTemplateCoherence(links.map((l) => l.url));
    if (coherence.coherence < 0.5 && coherence.dirCoherence < 0.6) continue;

    const chapters = ensureAscendingChapterOrder(
      links.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: '',
        displayTitle: l.text,
        volume: extractVolumeLabel('', l.text, l.url),
        included: true
      })),
      false
    );

    const score = 45 + Math.min(80, chapters.length * 2) + coherence.coherence * 25;
    candidates.push({
      id: `select_${candidates.length + 1}`,
      source: 'select',
      label: buildReadableSelector(select, doc) || 'select',
      selector: '',
      container: select,
      chapters,
      score,
      coherence: coherence.coherence,
      isExplicit: false,
      sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

export function extractJsonLdItemList(doc, targetUrl) {
  if (!doc?.querySelectorAll || !targetUrl) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    return [];
  }

  const seen = new Set();
  const chapters = [];

  const collectFromNode = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collectFromNode(item);
      return;
    }
    if (Array.isArray(node['@graph'])) {
      collectFromNode(node['@graph']);
    }

    const typeStr = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');
    const listItems =
      /ItemList/i.test(typeStr) && Array.isArray(node.itemListElement)
        ? node.itemListElement
        : Array.isArray(node.hasPart)
          ? node.hasPart
          : [];

    for (const entry of listItems) {
      const target = entry?.item && typeof entry.item === 'object' ? entry.item : entry;
      const rawUrl = typeof target === 'string' ? target : target?.url || target?.['@id'] || entry?.url || '';
      const absUrl = resolveSafeHttpUrl(rawUrl, targetUrl);
      if (!absUrl || seen.has(absUrl)) continue;
      try {
        const u = new URL(absUrl);
        if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      } catch {
        continue;
      }
      const title = normalizeSpaces(
        (typeof target === 'object' ? target?.name || target?.headline : '') || entry?.name || ''
      );
      seen.add(absUrl);
      chapters.push({
        url: absUrl,
        numText: '',
        titleText: title || absUrl,
        dateText: '',
        displayTitle: title || absUrl,
        volume: extractVolumeLabel('', title, absUrl),
        included: true
      });
    }
  };

  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = (script.textContent || '').trim();
    if (!raw) continue;
    try {
      collectFromNode(JSON.parse(raw));
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  if (chapters.length < 2 || isMenuLikeLinkCluster(chapters) || isGenreOrTagCluster(chapters)) return [];
  const coherence = scoreUrlTemplateCoherence(chapters.map((c) => c.url));
  const ordered = ensureAscendingChapterOrder(chapters, false);
  return [
    {
      id: 'jsonld_1',
      source: 'jsonld',
      label: 'JSON-LD ItemList',
      selector: '',
      container: null,
      chapters: ordered,
      score: 50 + Math.min(70, ordered.length * 2) + coherence.coherence * 20,
      coherence: coherence.coherence,
      isExplicit: false,
      sampleTitles: ordered.slice(0, 3).map((c) => c.displayTitle)
    }
  ];
}

export function findLowestCommonAncestor(nodeA, nodeB) {
  if (!nodeA || !nodeB) return null;
  const ancestors = new Set();
  let cur = nodeA;
  while (cur) {
    ancestors.add(cur);
    cur = cur.parentElement;
  }
  cur = nodeB;
  while (cur) {
    if (ancestors.has(cur)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

export function computeRelativeDomSignature(anchorEl, containerEl) {
  if (!anchorEl || !containerEl) return 'a';
  const parts = [];
  let cur = anchorEl;
  let guard = 0;
  while (cur && cur !== containerEl && guard < 8) {
    const tag = cur.tagName?.toLowerCase() || '';
    const rawClass = typeof cur.className === 'string' ? cur.className : cur.getAttribute?.('class') || '';
    const stableClasses = rawClass
      .trim()
      .split(/\s+/)
      .filter(isStableCssClass)
      .slice(0, 2)
      .sort()
      .join('.');
    parts.unshift(stableClasses ? `${tag}.${stableClasses}` : tag);
    cur = cur.parentElement;
    guard += 1;
  }
  return parts.join('>');
}

function inferVolumeFromAncestors(linkEl, stopEl, text, url) {
  const explicit = extractVolumeLabel('', text, url);
  if (/\b(?:vol(?:ume)?|book|livro|tome|parte?)[-_\s]*\d+/i.test(`${text} ${url}`)) {
    return explicit;
  }
  let cur = linkEl?.parentElement;
  for (let depth = 0; depth < 4 && cur && cur !== stopEl && cur !== stopEl?.parentElement; depth++) {
    let prev = cur.previousElementSibling;
    while (prev) {
      if (/^(?:h[2-5]|div|header|summary|p)$/i.test(prev.tagName) && prev.querySelectorAll('a').length === 0) {
        const headingTxt = normalizeSpaces(prev.textContent);
        if (headingTxt && headingTxt.length <= 120 && VOLUME_HEADING_RX.test(headingTxt)) {
          return extractVolumeLabel(headingTxt, '', '');
        }
      }
      prev = prev.previousElementSibling;
    }
    if (cur.tagName?.toLowerCase() === 'details') {
      const sumTxt = normalizeSpaces(cur.querySelector('summary')?.textContent);
      if (sumTxt && VOLUME_HEADING_RX.test(sumTxt)) {
        return extractVolumeLabel(sumTxt, '', '');
      }
    }
    cur = cur.parentElement;
  }
  return explicit;
}

function extractLinkTextAndDate(a) {
  const timeEl = a.querySelector?.('time');
  let text;
  if (timeEl) {
    const clone = a.cloneNode(true);
    for (const t of clone.querySelectorAll('time')) t.remove();
    text = normalizeSpaces(clone.textContent);
  } else {
    text = normalizeSpaces(a.textContent);
  }
  const dateText = timeEl
    ? (timeEl.getAttribute('datetime') || '').slice(0, 10) || normalizeSpaces(timeEl.textContent)
    : '';
  return { text, dateText };
}

function normalizePathLoose(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return {
      host: u.hostname.replace(/^www\./i, '').toLowerCase(),
      path: u.pathname.replace(/\/+$/, '') || '/',
      search: u.search || ''
    };
  } catch {
    return null;
  }
}

export function findAnchorByUrl(doc, indexUrl, seedUrl) {
  if (!doc?.querySelectorAll || !seedUrl) return null;
  const normSeed = normalizeUrl(seedUrl);
  const looseSeed = normalizePathLoose(seedUrl);
  if (!normSeed || !looseSeed) return null;

  let pathFallback = null;
  for (const el of doc.querySelectorAll('a[href], [data-href], [data-url]')) {
    const rawHref = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-url');
    const abs = resolveSafeHttpUrl(rawHref, indexUrl);
    if (!abs) continue;
    const normAbs = normalizeUrl(abs);
    if (normAbs === normSeed) {
      return { el, url: normAbs };
    }
    if (!pathFallback) {
      const looseAbs = normalizePathLoose(abs);
      if (
        looseAbs &&
        looseAbs.host === looseSeed.host &&
        looseAbs.path === looseSeed.path &&
        (!looseSeed.search || looseAbs.search === looseSeed.search)
      ) {
        pathFallback = { el, url: normAbs };
      }
    }
  }
  return pathFallback;
}

function collectSeedMatchedLinks(container, indexUrl, seedInfo, options = {}) {
  const baseOrigin = seedInfo.origin;
  const allowTemplates = new Set(seedInfo.templates || []);
  const allowDirs = new Set(seedInfo.dirs || []);
  const allowSigs = new Set(seedInfo.signatures || []);
  const requireTemplateOrSig = options.strict !== false;

  const seen = new Set();
  const matched = [];
  let totalSameOrigin = 0;

  for (const a of container.querySelectorAll('a[href]')) {
    const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
    if (!abs) continue;
    const normAbs = normalizeUrl(abs);
    if (!normAbs || normAbs === normalizeUrl(indexUrl) || seen.has(normAbs)) continue;

    let parsed;
    try {
      parsed = new URL(normAbs);
      if (parsed.origin !== baseOrigin || isTaxonomyUrl(parsed)) continue;
    } catch {
      continue;
    }
    totalSameOrigin += 1;

    const { text, dateText } = extractLinkTextAndDate(a);
    if (!text || text.length > 180 || CTA_TEXT_RX.test(text) || MENU_TEXT_RX.test(text)) continue;

    const tplInfo = computeUrlTemplate(normAbs);
    const sig = computeRelativeDomSignature(a, container);
    const templateHit = allowTemplates.has(tplInfo.template);
    const dirHit = tplInfo.dirPrefix !== '/' && allowDirs.has(tplInfo.dirPrefix);
    const sigHit = allowSigs.has(sig);

    if (requireTemplateOrSig && !templateHit && !(sigHit && (dirHit || tplInfo.depth === seedInfo.depth))) {
      continue;
    }

    seen.add(normAbs);
    matched.push({
      url: normAbs,
      numText: '',
      titleText: text,
      dateText,
      displayTitle: text,
      volume: inferVolumeFromAncestors(a, container, text, normAbs),
      included: true,
      el: a
    });
  }

  return { matched, totalSameOrigin };
}

/**
 * Infers a chapter list from a user-provided (or auto-discovered) First Chapter URL,
 * optionally refined with a Second Chapter URL via Lowest Common Ancestor (LCA).
 */
export function inferChaptersFromSeed(doc, indexUrl, firstChapterUrl, secondChapterUrl = '') {
  if (!doc || !indexUrl || !firstChapterUrl) {
    return {
      found: false,
      strategy: 'seed-invalid',
      chapters: [],
      selector: '',
      container: null,
      confidence: 'none',
      sampleTitles: []
    };
  }

  const firstHit = findAnchorByUrl(doc, indexUrl, firstChapterUrl);
  if (!firstHit) {
    return {
      found: false,
      strategy: 'seed-not-in-index',
      chapters: [],
      selector: '',
      container: null,
      confidence: 'none',
      sampleTitles: []
    };
  }

  const firstTpl = computeUrlTemplate(firstHit.url);
  const secondHit = secondChapterUrl ? findAnchorByUrl(doc, indexUrl, secondChapterUrl) : null;

  // Two-anchor LCA refinement: exact structural + URL intersection
  if (secondHit && secondHit.el !== firstHit.el) {
    const secondTpl = computeUrlTemplate(secondHit.url);
    const lca = findLowestCommonAncestor(firstHit.el, secondHit.el);
    if (lca && lca !== doc.documentElement) {
      const sig1 = computeRelativeDomSignature(firstHit.el, lca);
      const sig2 = computeRelativeDomSignature(secondHit.el, lca);
      const { matched } = collectSeedMatchedLinks(lca, indexUrl, {
        origin: firstTpl.origin,
        depth: firstTpl.depth,
        templates: [firstTpl.template, secondTpl.template].filter(Boolean),
        dirs: [firstTpl.dirPrefix, secondTpl.dirPrefix].filter(Boolean),
        signatures: [sig1, sig2]
      });
      if (matched.length >= 2) {
        const cleanChapters = ensureAscendingChapterOrder(
          matched.map(({ el: _el, ...rest }) => rest),
          false
        );
        const selector = buildReadableSelector(lca, doc, 'a[href]');
        return {
          found: true,
          strategy: 'seed-lca',
          chapters: cleanChapters,
          selector,
          container: lca,
          confidence: 'high',
          sampleTitles: cleanChapters.slice(0, 3).map((c) => c.displayTitle)
        };
      }
    }
  }

  // Single-anchor upward walk: find tightest repeating ancestor preserving matching URL/DOM structure
  let cur = firstHit.el.parentElement;
  let best = null;
  for (let depth = 0; depth < 6 && cur && cur !== doc.documentElement; depth++) {
    const sig = computeRelativeDomSignature(firstHit.el, cur);
    const { matched, totalSameOrigin } = collectSeedMatchedLinks(cur, indexUrl, {
      origin: firstTpl.origin,
      depth: firstTpl.depth,
      templates: [firstTpl.template],
      dirs: [firstTpl.dirPrefix],
      signatures: [sig]
    });

    if (matched.length >= 2) {
      const purity = totalSameOrigin > 0 ? matched.length / totalSameOrigin : 0;
      const isBody = cur.tagName?.toLowerCase() === 'body';
      const score = matched.length * 3 + purity * 40 - depth * 4 - (isBody ? 25 : 0);
      if (
        !best ||
        (matched.length > best.matched.length * 1.25 && purity >= 0.45) ||
        (score > best.score && purity >= best.purity - 0.15)
      ) {
        best = { container: cur, matched, purity, score };
      }
      if (purity >= 0.85 && matched.length >= 5 && !isBody && depth >= 2 && best.matched.length === matched.length) {
        break;
      }
    }
    cur = cur.parentElement;
  }

  if (!best) {
    const { text, dateText } = extractLinkTextAndDate(firstHit.el);
    return {
      found: true,
      strategy: 'seed-single',
      chapters: [
        {
          url: firstHit.url,
          numText: '1',
          titleText: text || firstHit.url,
          dateText,
          displayTitle: text || firstHit.url,
          volume: inferVolumeFromAncestors(firstHit.el, firstHit.el.parentElement, text, firstHit.url),
          included: true
        }
      ],
      selector: '',
      container: firstHit.el.parentElement,
      confidence: 'ambiguous',
      sampleTitles: [text || firstHit.url]
    };
  }

  const cleanChapters = ensureAscendingChapterOrder(
    best.matched.map(({ el: _el, ...rest }) => rest),
    false
  );
  const selector = buildReadableSelector(best.container, doc, 'a[href]');
  return {
    found: true,
    strategy: 'seed-anchor',
    chapters: cleanChapters,
    selector,
    container: best.container,
    confidence: best.purity >= 0.55 ? 'high' : 'ambiguous',
    sampleTitles: cleanChapters.slice(0, 3).map((c) => c.displayTitle)
  };
}

/**
 * Opt-in numeric sequence generator: only succeeds when firstUrl and lastUrl share the exact same
 * origin, path, and query structure differing strictly by a single integer token.
 */
export function generateNumericUrlRange(firstUrl, lastUrl, maxItems = 500) {
  const safeFirst = resolveSafeHttpUrl(firstUrl);
  const safeLast = resolveSafeHttpUrl(lastUrl);
  if (!safeFirst || !safeLast) {
    return { valid: false, reason: 'invalid_url', chapters: [] };
  }

  let u1;
  let u2;
  try {
    u1 = new URL(safeFirst);
    u2 = new URL(safeLast);
  } catch {
    return { valid: false, reason: 'invalid_url', chapters: [] };
  }
  if (u1.origin !== u2.origin) {
    return { valid: false, reason: 'origin_mismatch', chapters: [] };
  }

  const s1 = u1.toString();
  const s2 = u2.toString();
  if (s1 === s2) {
    return { valid: false, reason: 'identical_urls', chapters: [] };
  }

  const tokens1 = s1.match(/\d+|\D+/g) || [];
  const tokens2 = s2.match(/\d+|\D+/g) || [];
  if (tokens1.length !== tokens2.length) {
    return { valid: false, reason: 'pattern_mismatch', chapters: [] };
  }

  let diffIdx = -1;
  for (let i = 0; i < tokens1.length; i++) {
    if (tokens1[i] === tokens2[i]) continue;
    if (!/^\d+$/.test(tokens1[i]) || !/^\d+$/.test(tokens2[i])) {
      return { valid: false, reason: 'pattern_mismatch', chapters: [] };
    }
    if (diffIdx !== -1) {
      return { valid: false, reason: 'multiple_numbers_changed', chapters: [] };
    }
    diffIdx = i;
  }

  if (diffIdx === -1) {
    return { valid: false, reason: 'pattern_mismatch', chapters: [] };
  }

  const startRaw = tokens1[diffIdx];
  const endRaw = tokens2[diffIdx];
  const startNum = parseInt(startRaw, 10);
  const endNum = parseInt(endRaw, 10);
  const step = endNum >= startNum ? 1 : -1;
  const count = Math.abs(endNum - startNum) + 1;

  if (count < 2 || count > maxItems) {
    return { valid: false, reason: count > maxItems ? 'range_too_large' : 'pattern_mismatch', chapters: [] };
  }

  const padWidth = startRaw.length > 1 && startRaw.startsWith('0') ? startRaw.length : 0;
  const prefix = tokens1.slice(0, diffIdx).join('');
  const suffix = tokens1.slice(diffIdx + 1).join('');
  const chapters = [];

  for (let i = 0; i < count; i++) {
    const val = startNum + i * step;
    const formatted = padWidth ? String(val).padStart(padWidth, '0') : String(val);
    const url = normalizeUrl(`${prefix}${formatted}${suffix}`);
    const title = `Capítulo ${val}`;
    chapters.push({
      url,
      numText: String(val),
      titleText: title,
      dateText: '',
      displayTitle: title,
      volume: extractVolumeLabel('', title, url),
      included: true
    });
  }

  return { valid: true, count: chapters.length, chapters };
}

export function isRelatedOrRecommendedContainer(el) {
  if (!el || el.nodeType !== 1) return false;
  let cur = el;
  for (let depth = 0; depth < 4 && cur && cur.nodeType === 1; depth++) {
    const tag = cur.tagName?.toLowerCase() || '';
    if (tag === 'main' || tag === 'article' || tag === 'body' || tag === 'html') break;
    const aria = normalizeSpaces(cur.getAttribute?.('aria-label') || '');
    if (aria && RELATED_SECTION_LABEL_RX.test(aria)) return true;

    if (
      (tag === 'section' ||
        tag === 'aside' ||
        (tag === 'div' &&
          cur.querySelectorAll('h2, h3, h4').length === 1 &&
          !cur.querySelector('h1, [role="tabpanel"], .chapter-list, .chapters, #chapter-list'))) &&
      !cur.matches?.('.chapter-list, .chapters, #chapter-list, .toc, [class*="chapter"], [id*="chapter"]')
    ) {
      const heading = cur.firstElementChild?.matches?.('h2, h3, h4')
        ? cur.firstElementChild
        : cur.firstElementChild?.querySelector?.('h2, h3, h4');
      const headingText = normalizeSpaces(heading?.textContent || '');
      if (headingText && headingText.length <= 60 && RELATED_SECTION_LABEL_RX.test(headingText)) {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

export function isRelatedSeriesCardCluster(links = [], targetUrl = '') {
  if (!Array.isArray(links) || links.length < 2 || !targetUrl) return false;
  let targetUrlObj;
  try {
    targetUrlObj = new URL(targetUrl);
  } catch {
    return false;
  }
  const targetPath = (targetUrlObj.pathname || '/').replace(/\/+$/, '') || '/';
  const targetSegs = targetPath.split('/').filter(Boolean).map((s) => s.toLowerCase());
  const targetDepth = targetSegs.length;
  const targetDir = targetSegs.length > 1 ? `/${targetSegs.slice(0, -1).join('/')}/` : '/';
  if (targetDir === '/' || targetDepth < 2) return false;

  let chapterHints = 0;
  let urlHints = 0;
  let siblingCatalogCount = 0;
  let imgCardCount = 0;
  let mediaBadgeCount = 0;

  for (const l of links) {
    const text = normalizeSpaces(l.text || l.displayTitle || '');
    const url = l.url || '';
    if (CHAPTER_HINT_RX.test(text) || /^(?:cap|ch|ep|#)\s*\d+/i.test(text)) chapterHints += 1;
    if (URL_HINT_RX.test(url)) urlHints += 1;
    if (l.el?.querySelector?.('img')) imgCardCount += 1;
    if (MEDIA_BADGE_RX.test(text)) mediaBadgeCount += 1;

    try {
      const u = new URL(url);
      const p = (u.pathname || '/').replace(/\/+$/, '') || '/';
      const segs = p.split('/').filter(Boolean).map((s) => s.toLowerCase());
      const dir = segs.length > 1 ? `/${segs.slice(0, -1).join('/')}/` : '/';
      if (segs.length === targetDepth && dir === targetDir && p !== targetPath && !p.startsWith(`${targetPath}/`)) {
        siblingCatalogCount += 1;
      }
    } catch {
      // ignore
    }
  }

  if (chapterHints > 0 || urlHints > 0) return false;
  const siblingShare = siblingCatalogCount / links.length;
  const imgShare = imgCardCount / links.length;
  const badgeShare = mediaBadgeCount / links.length;
  return siblingShare >= 0.6 && (imgShare >= 0.5 || badgeShare >= 0.5);
}

function isNoiseRegion(el, excludeSelector = EXCLUDED_CONTAINER_SELECTOR) {
  if (!el || el.nodeType !== 1) return false;
  if (el.closest(excludeSelector)) return true;
  return isRelatedOrRecommendedContainer(el);
}

function extractSameOriginLinksFrom(container, targetUrl, baseOrigin, { ignoreNavAside = false } = {}) {
  const links = [];
  const seen = new Set();
  const excludeSel = ignoreNavAside
    ? 'header, footer, #comments, .comments, [id*="comments" i], [id*="comentarios" i], [class*="related" i], [id*="parecidas" i], [class*="recommend" i], .pagination, .breadcrumb, .genres, .tags, .genre-list, .tag-list, .categories, .category-list, [class*="genre" i], [class*="tag-list" i], [class*="tags" i], [data-testid*="genre" i], [data-testid*="tag" i], [aria-label*="leia tamb" i], [aria-label*="relacionad" i], [aria-label*="recomend" i], [aria-label*="related" i], [aria-label*="similar" i], [aria-label*="more like" i], [aria-label*="also like" i], [aria-label*="gêneros" i], [aria-label*="generos" i], [aria-label*="genres" i], .navbox, .vertical-navbox, .sistersitebox, .catlinks, #catlinks, .mw-editsection, .hatnote, .ambox, .references, .reflist'
    : EXCLUDED_CONTAINER_SELECTOR;

  for (const a of container.querySelectorAll('a[href]')) {
    if (isNoiseRegion(a, excludeSel)) continue;
    const relTokens = String(a.getAttribute('rel') || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (relTokens.includes('tag')) continue;
    const absUrl = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
    if (!absUrl) continue;

    try {
      const u = new URL(absUrl);
      if (u.origin !== baseOrigin) continue;
      if (isTaxonomyUrl(u)) continue;
    } catch {
      continue;
    }
    const normAbs = normalizeUrl(absUrl);
    if (!normAbs || normAbs === normalizeUrl(targetUrl) || seen.has(normAbs)) continue;

    const { text, dateText } = extractLinkTextAndDate(a);
    const spacedText = getSpacedTextContent(a);
    if (!text || text.length > 180 || CTA_TEXT_RX.test(text) || CTA_TEXT_RX.test(spacedText)) continue;

    seen.add(normAbs);
    links.push({ url: normAbs, text, dateText, el: a });
  }
  return links;
}

function findAutoSeedCtaUrl(doc, targetUrl, baseOrigin) {
  if (!doc?.querySelectorAll) return '';
  for (const a of doc.querySelectorAll('a[href]')) {
    if (a.closest('#comments, .comments, footer')) continue;
    const text = normalizeSpaces(a.textContent);
    const spaced = getSpacedTextContent(a);
    if (!CTA_TEXT_RX.test(text) && !CTA_TEXT_RX.test(spaced)) continue;
    const abs = resolveSafeHttpUrl(a.getAttribute('href'), targetUrl);
    if (!abs) continue;
    try {
      const u = new URL(abs);
      if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
      const norm = normalizeUrl(abs);
      if (norm && norm !== normalizeUrl(targetUrl)) return norm;
    } catch {
      // ignore
    }
  }
  return '';
}

function scoreMainListCandidate(container, targetUrl, baseOrigin, context = {}) {
  if (isNoiseRegion(container)) return { score: -999, links: [], coherence: 0, hasChapterSignals: false };
  const links = extractSameOriginLinksFrom(container, targetUrl, baseOrigin);
  if (links.length === 0) return { score: -1, links, coherence: 0, hasChapterSignals: false };
  if (isMenuLikeLinkCluster(links)) return { score: -50, links, coherence: 0, hasChapterSignals: false };
  const isExplicitClass = container.matches('.chapter-list, .chapters, #chapter-list, .toc, [class*="chapter"], [id*="chapter"]');
  if (isGenreOrTagCluster(links, { isExplicit: isExplicitClass })) {
    return { score: -60, links, coherence: 0, hasChapterSignals: false };
  }
  if (!isExplicitClass && isRelatedSeriesCardCluster(links, targetUrl)) {
    return { score: -70, links, coherence: 0, hasChapterSignals: false };
  }

  const knownPrefixes = context?.knownPrefixes || new Set();
  let matchesKnownPrefix = false;
  let chapterHints = 0;
  let urlHints = 0;
  let numericHints = 0;
  const prefixCounts = new Map();

  for (const l of links) {
    if (CHAPTER_HINT_RX.test(l.text)) chapterHints += 1;
    if (URL_HINT_RX.test(l.url)) urlHints += 1;
    if (/\d+/.test(l.text)) numericHints += 1;
    try {
      const parts = new URL(l.url).pathname.split('/').filter(Boolean);
      const prefix = parts.length > 1 ? `/${parts[0]}/` : '/';
      if (knownPrefixes.has(prefix)) matchesKnownPrefix = true;
      prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
    } catch {
      // ignore
    }
  }

  if (links.length < 2 && !matchesKnownPrefix && chapterHints === 0 && urlHints === 0) {
    return { score: -1, links, coherence: 0, hasChapterSignals: false };
  }

  const tplStats = scoreUrlTemplateCoherence(links.map((l) => l.url));
  const hasChapterSignals =
    chapterHints > 0 || urlHints > 0 || numericHints > 0 || tplStats.numericShare >= 0.25 || matchesKnownPrefix || isExplicitClass;
  const maxPrefixShare = Math.max(0, ...prefixCounts.values()) / links.length;
  const rawTextLen = normalizeSpaces(container.textContent).length;
  let timeChars = 0;
  for (const t of container.querySelectorAll('time')) {
    timeChars += normalizeSpaces(t.textContent).length;
  }
  const textChars = Math.max(1, rawTextLen - timeChars);
  const linkChars = links.reduce((sum, l) => sum + l.text.length, 0);
  const linkCoverage = linkChars / textChars;

  let inlineProseLinks = 0;
  const paragraphStatsCache = new Map();
  for (const l of links) {
    const p = l.el?.closest?.('p');
    if (!p || !container.contains(p)) continue;
    let pStats = paragraphStatsCache.get(p);
    if (!pStats) {
      const pTotalLen = normalizeSpaces(p.textContent).length;
      let pLinkLen = 0;
      for (const a of p.querySelectorAll('a[href]')) {
        pLinkLen += normalizeSpaces(a.textContent).length;
      }
      pStats = { pTotalLen, pLinkLen };
      paragraphStatsCache.set(p, pStats);
    }
    if (pStats.pTotalLen >= 120 && pStats.pLinkLen / pStats.pTotalLen < 0.45) {
      inlineProseLinks += 1;
    }
  }
  const inlineProseShare = inlineProseLinks / links.length;
  if (
    !isExplicitClass &&
    inlineProseShare >= 0.45 &&
    linkCoverage < 0.3 &&
    textChars >= 1000 &&
    chapterHints / links.length < 0.25
  ) {
    return { score: -80, links, coherence: tplStats.coherence, hasChapterSignals: false };
  }

  let score = links.length * 2.5;
  score += chapterHints * 3;
  score += urlHints * 2;
  score += numericHints * 1.2;
  if (matchesKnownPrefix) score += 20;
  if (maxPrefixShare > 0.7 && links.length >= 2) score += 15;
  if (tplStats.coherence >= 0.7 && links.length >= 2) score += 18;
  else if (tplStats.coherence < 0.35 && links.length >= 4 && chapterHints === 0) score -= 18;
  if (linkCoverage > 0.45) score += 10;
  if (linkCoverage < 0.2) score -= 15;
  if (container.querySelector('h1, form, .synopsis, .description, [data-testid*="synopsis"]')) {
    score -= 40;
  }
  if (isExplicitClass) {
    score += 30;
  }

  return { score, links, coherence: tplStats.coherence, hasChapterSignals };
}

function discoverDocsSidebarCandidates(doc, targetUrl, baseOrigin) {
  let targetSegs = [];
  try {
    targetSegs = new URL(targetUrl).pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
  } catch {
    return [];
  }
  const primaryPrefix = targetSegs.length > 0 ? `/${targetSegs[0]}/` : '';

  const sidebars = Array.from(
    doc.querySelectorAll(
      'aside, nav.sidebar, nav[aria-label*="doc" i], nav[aria-label*="sidebar" i], nav[aria-label*="toc" i], nav[aria-label*="menu" i], .docs-sidebar, .sidebar-nav, .wy-menu'
    )
  );
  const results = [];

  for (const box of sidebars) {
    if (box.closest('header, footer, #comments, .comments')) continue;
    const links = extractSameOriginLinksFrom(box, targetUrl, baseOrigin, { ignoreNavAside: true });
    if (links.length < 3 || isMenuLikeLinkCluster(links) || isGenreOrTagCluster(links, { allowShortTopics: true })) {
      continue;
    }

    const matchingPrefix = primaryPrefix
      ? links.filter((l) => {
          try {
            return new URL(l.url).pathname.toLowerCase().startsWith(primaryPrefix);
          } catch {
            return false;
          }
        })
      : [];

    const effectiveLinks = matchingPrefix.length >= 3 ? matchingPrefix : links;
    const prefixRatio = primaryPrefix ? matchingPrefix.length / links.length : 0;
    const coherence = scoreUrlTemplateCoherence(effectiveLinks.map((l) => l.url));
    const hasNestedList = Boolean(box.querySelector('ul ul, ol ol'));
    const isExplicitDocsBox = box.matches(
      'nav.sidebar, nav[aria-label*="doc" i], nav[aria-label*="toc" i], .docs-sidebar, .sidebar-nav, .wy-menu'
    );

    // Guardrail: never trust a generic sidebar unless it has strong prefix affinity or explicit multi-level docs structure
    if (prefixRatio < 0.5 && !(coherence.dirCoherence >= 0.7 && (hasNestedList || isExplicitDocsBox))) continue;

    const chapters = ensureAscendingChapterOrder(
      effectiveLinks.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: l.dateText || '',
        displayTitle: l.text,
        volume: inferVolumeFromAncestors(l.el, box, l.text, l.url),
        included: true
      })),
      false
    );

    const score =
      28 +
      Math.min(55, chapters.length * 1.8) +
      prefixRatio * 25 +
      coherence.dirCoherence * 15 +
      (hasNestedList ? 8 : 0);

    results.push({
      id: `sidebar_${results.length + 1}`,
      source: 'sidebar-docs',
      label: buildReadableSelector(box, doc, 'a[href]') || 'aside a[href]',
      selector: buildReadableSelector(box, doc, 'a[href]'),
      container: box,
      chapters,
      score,
      coherence: Math.max(coherence.coherence, coherence.dirCoherence),
      prefixRatio,
      isExplicit: false,
      sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
    });
  }

  return results.sort((a, b) => b.score - a.score);
}

function overlapRatio(chaptersA, chaptersB) {
  if (!chaptersA.length || !chaptersB.length) return 0;
  const setA = new Set(chaptersA.map((c) => normalizeUrl(c.url)));
  let shared = 0;
  for (const c of chaptersB) {
    if (setA.has(normalizeUrl(c.url))) shared += 1;
  }
  return shared / Math.min(setA.size, chaptersB.length);
}

/**
 * Discovers ranked chapter-list candidates across multiple safe strategies and classifies
 * overall confidence ('high' | 'ambiguous' | 'none') so the UI stays silent on high-confidence
 * matches and asks the user quickly when uncertain.
 */
export function discoverListCandidates(doc, targetUrl, options = {}, context = {}) {
  const hiddenTabHint = detectHiddenChapterTab(doc);
  const rssFeeds = extractRssFeedLinks(doc, targetUrl);

  let baseOrigin = '';
  try {
    baseOrigin = new URL(targetUrl).origin;
  } catch {
    return {
      confidence: 'none',
      candidates: [],
      bestCandidate: null,
      reason: 'invalid_url',
      hiddenTabHint,
      rssFeeds,
      autoSeedUrl: ''
    };
  }

  const autoSeedUrl = findAutoSeedCtaUrl(doc, targetUrl, baseOrigin);
  const rawCandidates = [];

  // 1. Explicit chapter list container
  const explicit = doc?.querySelector?.('.chapter-list, .chapters, #chapter-list, .toc');
  if (explicit) {
    const directLinks = extractSameOriginLinksFrom(explicit, targetUrl, baseOrigin);
    if (directLinks.length > 0 && !isMenuLikeLinkCluster(directLinks)) {
      const coherence = scoreUrlTemplateCoherence(directLinks.map((l) => l.url));
      const chapters = directLinks.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: l.dateText || '',
        displayTitle: l.text,
        volume: inferVolumeFromAncestors(l.el, explicit, l.text, l.url),
        included: true
      }));
      rawCandidates.push({
        id: 'explicit_1',
        source: 'explicit',
        label: buildReadableSelector(explicit, doc, 'a[href]'),
        selector: buildReadableSelector(explicit, doc, 'a[href]'),
        container: explicit,
        chapters: context?.pageIndex !== undefined ? chapters : ensureAscendingChapterOrder(chapters, false),
        score: 999,
        coherence: Math.max(coherence.coherence, coherence.dirCoherence),
        isExplicit: true,
        sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
      });
    }
  }

  // 2. Main content DOM cluster scoring
  const root = doc?.querySelector?.('main, article') || doc?.body;
  if (root) {
    const elements = Array.from(root.querySelectorAll('ul, ol, table, div, section'));
    const scoredDom = [];
    for (const el of elements) {
      const evaluated = scoreMainListCandidate(el, targetUrl, baseOrigin, context);
      if (evaluated.score >= 12 && evaluated.links.length > 0) {
        scoredDom.push({ ...evaluated, container: el });
      }
    }

    scoredDom.sort((a, b) => b.score - a.score);
    const keptDom = [];
    for (const item of scoredDom) {
      let replaced = false;
      for (let i = 0; i < keptDom.length; i++) {
        const existing = keptDom[i];
        if (
          isDescendantOf(item.container, existing.container) &&
          item.links.length >= Math.max(2, Math.ceil(existing.links.length * 0.85)) &&
          item.score >= existing.score * 0.8
        ) {
          keptDom[i] = item;
          replaced = true;
          break;
        }
        if (isDescendantOf(item.container, existing.container) || isDescendantOf(existing.container, item.container)) {
          replaced = true;
          break;
        }
      }
      if (!replaced) {
        keptDom.push(item);
        if (keptDom.length >= 4) break;
      }
    }

    for (let i = 0; i < keptDom.length; i++) {
      const domItem = keptDom[i];
      const chapters = domItem.links.map((l) => ({
        url: l.url,
        numText: '',
        titleText: l.text,
        dateText: l.dateText || '',
        displayTitle: l.text,
        volume: inferVolumeFromAncestors(l.el, domItem.container, l.text, l.url),
        included: true
      }));
      const ordered = context?.pageIndex !== undefined ? chapters : ensureAscendingChapterOrder(chapters, false);
      const sel = buildReadableSelector(domItem.container, doc, 'a[href]');
      rawCandidates.push({
        id: `dom_${i + 1}`,
        source: 'dom-cluster',
        label: sel || domItem.container.tagName.toLowerCase(),
        selector: sel,
        container: domItem.container,
        chapters: ordered,
        score: domItem.score,
        coherence: domItem.coherence,
        hasChapterSignals: Boolean(domItem.hasChapterSignals),
        isExplicit: false,
        sampleTitles: ordered.slice(0, 3).map((c) => c.displayTitle)
      });
    }
  }

  // 3. Auto-seed from "Start Reading" / "Começar a ler" CTA button
  if (autoSeedUrl) {
    const seedRes = inferChaptersFromSeed(doc, targetUrl, autoSeedUrl);
    if (seedRes.found && seedRes.chapters.length >= 2) {
      rawCandidates.push({
        id: 'cta_seed_1',
        source: 'cta-seed',
        label: seedRes.selector || 'Start Reading Anchor',
        selector: seedRes.selector,
        container: seedRes.container,
        chapters: seedRes.chapters,
        score: 75 + Math.min(80, seedRes.chapters.length * 2),
        coherence: 0.9,
        isExplicit: false,
        sampleTitles: seedRes.sampleTitles
      });
    }
  }

  // 4. <select> chapter dropdowns & JSON-LD ItemList
  rawCandidates.push(...extractSelectChapters(doc, targetUrl));
  rawCandidates.push(...extractJsonLdItemList(doc, targetUrl));

  // 5. Docs Sidebar fallback (<aside> / <nav>) when enabled
  if (options.smartIncludeSidebar !== false) {
    const sidebarCandidates = discoverDocsSidebarCandidates(doc, targetUrl, baseOrigin);
    const hasStrongMain = rawCandidates.some((c) => c.isExplicit || (c.score >= 55 && c.chapters.length >= 3));
    for (const sc of sidebarCandidates) {
      rawCandidates.push({
        ...sc,
        score: hasStrongMain ? Math.min(sc.score, 40) : sc.score
      });
    }
  }

  rawCandidates.sort((a, b) => b.score - a.score);
  const candidates = [];
  for (const cand of rawCandidates) {
    if (!cand.chapters || cand.chapters.length === 0) continue;
    const isDuplicate = candidates.some((kept) => overlapRatio(kept.chapters, cand.chapters) >= 0.78);
    if (!isDuplicate) {
      candidates.push(cand);
      if (candidates.length >= 4) break;
    }
  }

  // Last-resort loose chapter-hint links inside main root (low confidence)
  if (candidates.length === 0 && root) {
    const fallbackLinks = extractSameOriginLinksFrom(root, targetUrl, baseOrigin).filter(
      (l) => CHAPTER_HINT_RX.test(l.text) || URL_HINT_RX.test(l.url)
    );
    if (fallbackLinks.length > 0 && !isMenuLikeLinkCluster(fallbackLinks)) {
      const chapters = ensureAscendingChapterOrder(
        fallbackLinks.map((l) => ({
          url: l.url,
          numText: '',
          titleText: l.text,
          dateText: l.dateText || '',
          displayTitle: l.text,
          volume: inferVolumeFromAncestors(l.el, root, l.text, l.url),
          included: true
        })),
        false
      );
      const coherence = scoreUrlTemplateCoherence(chapters.map((c) => c.url));
      candidates.push({
        id: 'fallback_1',
        source: 'loose-hints',
        label: 'Links com padrão de capítulo',
        selector: '',
        container: root,
        chapters,
        score: 10,
        coherence: coherence.coherence,
        isExplicit: false,
        sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
      });
    }
  }

  const best = candidates[0] || null;
  if (!best || best.chapters.length === 0) {
    return {
      confidence: 'none',
      candidates: [],
      bestCandidate: null,
      reason: hiddenTabHint ? 'hidden_chapter_tab' : 'no_list_found',
      hiddenTabHint,
      rssFeeds,
      autoSeedUrl
    };
  }

  let confidence = 'high';
  let reason = best.source;

  if (best.isExplicit && best.chapters.length >= 2) {
    confidence = 'high';
  } else if (best.chapters.length < 2) {
    confidence = 'none';
    reason = 'single_link_only';
  } else if (
    candidates.length >= 2 &&
    candidates[1].chapters.length >= 2 &&
    candidates[1].score >= best.score * 0.6 &&
    !best.isExplicit
  ) {
    confidence = 'ambiguous';
    reason = 'multiple_candidate_lists';
  } else if (best.source === 'loose-hints') {
    confidence = 'ambiguous';
    reason = 'loose_link_hints';
  } else if (best.source === 'sidebar-docs' && (best.prefixRatio ?? 0) < 0.75) {
    confidence = 'ambiguous';
    reason = 'sidebar_weak_prefix';
  } else if (best.source === 'dom-cluster' && !best.hasChapterSignals) {
    confidence = 'ambiguous';
    reason = 'no_chapter_signals';
  } else if (best.coherence < 0.45 && best.score < 65) {
    confidence = 'ambiguous';
    reason = 'low_url_coherence';
  }

  return {
    confidence,
    candidates,
    bestCandidate: best,
    reason,
    hiddenTabHint,
    rssFeeds,
    autoSeedUrl
  };
}

/**
 * Locates a candidate Next Chapter link using custom selector, <link rel="next">,
 * explicit nav classes, or safe textual patterns.
 */
export function findNextChapterCandidate(doc, currentUrl, baseOrigin, customNextSelector = '') {
  if (!doc || !currentUrl || !baseOrigin) return null;
  const normCurrent = normalizeUrl(currentUrl);
  const validateHref = (href) => {
    const abs = resolveSafeHttpUrl(href, currentUrl);
    if (!abs) return null;
    try {
      const u = new URL(abs);
      if (u.origin !== baseOrigin || TAXONOMY_PATH_RX.test(u.pathname || '')) return null;
      const norm = normalizeUrl(abs);
      return norm && norm !== normCurrent ? norm : null;
    } catch {
      return null;
    }
  };

  // 1. User-specified custom Next selector
  if (customNextSelector && customNextSelector.trim()) {
    try {
      const customEl = doc.querySelector(customNextSelector.trim());
      const anchor = customEl?.tagName?.toLowerCase() === 'a' ? customEl : customEl?.querySelector?.('a[href]');
      const customUrl = validateHref(anchor?.getAttribute?.('href'));
      if (customUrl) {
        return {
          url: customUrl,
          label: normalizeSpaces(anchor.textContent || anchor.getAttribute('aria-label') || 'Next'),
          selector: customNextSelector.trim(),
          viaExplicit: true
        };
      }
    } catch {
      // Ignore invalid custom next selector
    }
  }

  // 2. Explicit <link rel="next"> or standard chapter navigation selectors
  const headNext = doc.querySelector?.('link[rel="next"][href]');
  const headUrl = validateHref(headNext?.getAttribute?.('href'));
  if (headUrl) {
    return { url: headUrl, label: 'rel="next"', selector: 'link[rel="next"]', viaExplicit: true };
  }

  const explicit = doc.querySelector?.(
    'a[rel="next"], .chapter-nav a.next, .nav-links a.next, .post-navigation .nav-next a, a[data-next-chapter]'
  );
  const explicitUrl = validateHref(explicit?.getAttribute?.('href'));
  if (explicitUrl) {
    return {
      url: explicitUrl,
      label: normalizeSpaces(explicit.textContent || explicit.getAttribute('aria-label') || 'Next'),
      selector: buildReadableSelector(explicit, doc),
      viaExplicit: true
    };
  }

  // 3. Textual / aria-label / title match outside noisy areas
  for (const a of doc.querySelectorAll?.('a[href]') || []) {
    if (a.closest('#comments, .comments, footer, .sidebar, #sidebar')) continue;
    const label = normalizeSpaces(a.textContent);
    const aria = normalizeSpaces(a.getAttribute('aria-label') || a.getAttribute('title') || '');
    const isExact = NEXT_CHAPTER_EXACT_RX.test(label) || (aria && NEXT_CHAPTER_EXACT_RX.test(aria));
    const isPrefixed = !isExact && (NEXT_CHAPTER_PREFIX_RX.test(label) || (aria && NEXT_CHAPTER_PREFIX_RX.test(aria)));
    if (isExact || isPrefixed) {
      const abs = validateHref(a.getAttribute('href'));
      if (abs) {
        return {
          url: abs,
          label: label || aria || 'Next',
          selector: buildReadableSelector(a, doc),
          viaExplicit: isExact && !/^[»›→]+$/.test(label)
        };
      }
    }
  }

  return null;
}

export function findPrevChapterUrl(doc, currentUrl, baseOrigin) {
  if (!doc || !currentUrl || !baseOrigin) return null;
  const normCurrent = normalizeUrl(currentUrl);
  const validateHref = (href) => {
    const abs = resolveSafeHttpUrl(href, currentUrl);
    if (!abs) return null;
    try {
      const u = new URL(abs);
      if (u.origin !== baseOrigin || TAXONOMY_PATH_RX.test(u.pathname || '')) return null;
      const norm = normalizeUrl(abs);
      return norm && norm !== normCurrent ? norm : null;
    } catch {
      return null;
    }
  };

  const headPrev = doc.querySelector?.('link[rel="prev"][href]');
  const headUrl = validateHref(headPrev?.getAttribute?.('href'));
  if (headUrl) return headUrl;

  const explicit = doc.querySelector?.(
    'a[rel="prev"], .chapter-nav a.prev, .nav-links a.prev, .post-navigation .nav-previous a, a[data-prev-chapter]'
  );
  const explicitUrl = validateHref(explicit?.getAttribute?.('href'));
  if (explicitUrl) return explicitUrl;

  for (const a of doc.querySelectorAll?.('a[href]') || []) {
    if (a.closest('#comments, .comments, footer, .sidebar, #sidebar')) continue;
    const label = normalizeSpaces(a.textContent);
    const aria = normalizeSpaces(a.getAttribute('aria-label') || a.getAttribute('title') || '');
    if (PREV_CHAPTER_RX.test(label) || (aria && PREV_CHAPTER_RX.test(aria))) {
      const abs = validateHref(a.getAttribute('href'));
      if (abs) return abs;
    }
  }
  return null;
}

/**
 * Performs a 1-hop lookahead on a candidate Next Chapter URL (caching the fetched DOM in pageDomCache):
 * verifies readable prose, reciprocal Previous link back to startUrl or a matching Next link on the
 * target page, and extracts real title + excerpt so the user can see what is about to be crawled.
 */
export async function verifyNextChapterCandidate(startDoc, startUrl, candidate, options = {}, signal) {
  if (!candidate?.url || !startUrl) {
    return { verified: false, reason: 'no_candidate' };
  }
  const baseOrigin = new URL(startUrl).origin;
  const normStart = normalizeUrl(startUrl);

  let nextDoc;
  try {
    nextDoc = await fetchDocumentWithOptions(candidate.url, options, signal);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      verified: false,
      reason: 'fetch_failed',
      error: err.message,
      nextUrl: candidate.url,
      label: candidate.label
    };
  }

  if (nextDoc && options.pageDomCache) {
    options.pageDomCache.set(candidate.url, nextDoc);
  }

  const contentRoot = findSmartContentRoot(nextDoc);
  const proseText = contentRoot ? normalizeSpaces(contentRoot.textContent) : '';
  const proseChars = proseText.length;
  const excerpt = proseText.length > 150 ? `${proseText.slice(0, 147).trimEnd()}...` : proseText;

  const h1 =
    nextDoc.querySelector?.('h1.entry-title, article h1, main h1, h1') ||
    nextDoc.querySelector?.('title');
  const nextTitle = normalizeSpaces(h1?.textContent || '') || candidate.label || candidate.url;

  const prevOnNext = findPrevChapterUrl(nextDoc, candidate.url, baseOrigin);
  const hasReciprocalPrev = Boolean(prevOnNext && normalizeUrl(prevOnNext) === normStart);

  const nextOnNext = findNextChapterCandidate(nextDoc, candidate.url, baseOrigin, options.customNextSelector || '');
  const hasNextNext = Boolean(nextOnNext && normalizeUrl(nextOnNext.url) !== normStart);

  const tplStart = computeUrlTemplate(normStart);
  const tplNext = computeUrlTemplate(candidate.url);
  const sameUrlStructure =
    Boolean(tplStart.template && tplStart.template === tplNext.template) ||
    (tplStart.dirPrefix !== '/' && tplStart.dirPrefix === tplNext.dirPrefix);

  const verified =
    proseChars >= 120 && (hasReciprocalPrev || hasNextNext || (candidate.viaExplicit && sameUrlStructure));

  return {
    verified,
    nextUrl: candidate.url,
    label: candidate.label,
    selector: candidate.selector,
    viaExplicit: Boolean(candidate.viaExplicit),
    nextTitle,
    excerpt,
    proseChars,
    hasReciprocalPrev,
    hasNextNext,
    nextNextUrl: nextOnNext?.url || '',
    sameUrlStructure,
    nextDoc
  };
}

function scoreProseElement(el) {
  if (!el || isNoiseRegion(el)) return null;
  const blocks = Array.from(el.querySelectorAll('p, blockquote, li')).filter((b) => !isNoiseRegion(b));
  const brCount = el.querySelectorAll('br').length;
  let directTextLen = 0;
  for (const child of el.childNodes) {
    if (child.nodeType === 3) {
      directTextLen += normalizeSpaces(child.nodeValue).length;
    }
  }

  if (blocks.length === 0 && brCount < 3 && directTextLen < 70) return null;

  let pTextLen = 0;
  let commaCount = 0;
  if (blocks.length > 0) {
    for (const blk of blocks) {
      const txt = normalizeSpaces(blk.textContent);
      pTextLen += txt.length;
      commaCount += (txt.match(/[,.;!?—。，！？]/g) || []).length;
    }
  } else {
    const txt = normalizeSpaces(el.textContent);
    pTextLen = txt.length;
    commaCount = (txt.match(/[,.;!?—。，！？]/g) || []).length;
    if (brCount < 3 && commaCount < 2) return null;
  }
  if (pTextLen < 40) return null;

  const totalLen = normalizeSpaces(el.textContent).length || 1;
  const linkLen = Array.from(el.querySelectorAll('a')).reduce(
    (sum, a) => sum + normalizeSpaces(a.textContent).length,
    0
  );
  const linkDensity = linkLen / totalLen;
  if (linkDensity > 0.35) return null;

  const nonProseOverhead = Math.max(0, totalLen - pTextLen);
  const brBonus = blocks.length === 0 ? Math.min(40, brCount * 4) : 0;
  const proseScore =
    pTextLen * 0.1 + commaCount * 2 + brBonus - linkDensity * 200 - nonProseOverhead * 0.05;
  let score = proseScore;
  const tag = el.tagName.toLowerCase();
  if (tag === 'article') score += 40;
  if (tag === 'main') score += 25;

  const idAndClass = `${el.getAttribute('id') || ''} ${typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''}`;
  if (POSITIVE_PROSE_HINT_RX.test(idAndClass)) score += 35;
  if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) score -= 50;

  return { el, score, proseScore, pTextLen, linkDensity };
}

function isCleanProseSibling(sib, refTag) {
  if (!sib || sib.nodeType !== 1) return false;
  if (sib.tagName.toLowerCase() !== refTag) return false;
  if (isNoiseRegion(sib)) return false;
  const idAndClass = `${sib.getAttribute('id') || ''} ${typeof sib.className === 'string' ? sib.className : sib.getAttribute('class') || ''}`;
  if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) return false;
  if (sib.querySelector('form, input, button, nav, aside, iframe')) return false;

  const txt = normalizeSpaces(sib.textContent);
  if (txt.length < 80) return false;
  const linkLen = Array.from(sib.querySelectorAll('a')).reduce(
    (sum, a) => sum + normalizeSpaces(a.textContent).length,
    0
  );
  if (linkLen / txt.length > 0.15) return false;
  const punct = (txt.match(/[,.;!?—。，！？]/g) || []).length;
  return punct >= 2;
}

/**
 * Safer prose container scorer: validates explicit containers against deceptive link-heavy
 * wrappers, runs Readability-inspired scoring with Innermost Node Wins, and conservatively
 * merges clean adjacent prose siblings when a chapter body is split across sibling divs.
 */
export function findSmartContentRoot(doc, { allowSiblingMerge = true } = {}) {
  if (!doc?.querySelector) return null;

  const explicitCandidates = Array.from(
    doc.querySelectorAll('.epcontent, .chapter-content, #chapter-content, .reading-content, .entry-content')
  );
  let bestExplicit = null;
  let bestShortExplicit = null;
  for (const el of explicitCandidates) {
    if (isNoiseRegion(el)) continue;
    const totalLen = normalizeSpaces(el.textContent).length;
    const hasImg = Boolean(el.querySelector('img'));
    const linkLen = Array.from(el.querySelectorAll('a')).reduce(
      (sum, a) => sum + normalizeSpaces(a.textContent).length,
      0
    );
    const linkDensity = totalLen > 0 ? linkLen / totalLen : 0;
    // Reject deceptive .entry-content containers that are actually link lists/TOCs
    if (linkDensity > 0.45 && !hasImg) continue;
    if (totalLen < 40 && !hasImg) {
      if (totalLen > 0 && (!bestShortExplicit || totalLen > bestShortExplicit.totalLen)) {
        bestShortExplicit = { el, totalLen, linkDensity };
      }
      continue;
    }
    if (!bestExplicit || totalLen > bestExplicit.totalLen) {
      bestExplicit = { el, totalLen, linkDensity };
    }
  }

  const candidates = Array.from(doc.querySelectorAll('article, main, div, section'));
  const scored = [];
  for (const el of candidates) {
    const res = scoreProseElement(el);
    if (res) scored.push(res);
  }

  if (bestExplicit) {
    const topScored = scored.length > 0 ? scored.reduce((a, b) => (b.pTextLen > a.pTextLen ? b : a)) : null;
    if (!topScored || bestExplicit.totalLen >= 180 || bestExplicit.totalLen >= topScored.pTextLen * 0.4) {
      return bestExplicit.el;
    }
  }

  if (scored.length === 0) {
    if (bestShortExplicit) {
      return bestShortExplicit.el;
    }
    const fallbackLandmark = doc.querySelector('article, main');
    if (
      fallbackLandmark &&
      (normalizeSpaces(fallbackLandmark.textContent).length > 0 || Boolean(fallbackLandmark.querySelector('img')))
    ) {
      return fallbackLandmark;
    }

    const shortScored = [];
    for (const el of candidates) {
      if (!el || isNoiseRegion(el)) continue;
      const idAndClass = `${el.getAttribute('id') || ''} ${typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''}`;
      if (NEGATIVE_PROSE_HINT_RX.test(idAndClass)) continue;
      const blocks = Array.from(el.querySelectorAll('p, blockquote')).filter((b) => !isNoiseRegion(b));
      if (blocks.length === 0) continue;
      let pTextLen = 0;
      for (const blk of blocks) {
        pTextLen += normalizeSpaces(blk.textContent).length;
      }
      if (pTextLen < 1) continue;
      const totalLen = normalizeSpaces(el.textContent).length || 1;
      const linkLen = Array.from(el.querySelectorAll('a')).reduce(
        (sum, a) => sum + normalizeSpaces(a.textContent).length,
        0
      );
      if (linkLen / totalLen > 0.35) continue;
      shortScored.push({
        el,
        pTextLen,
        hasHint: POSITIVE_PROSE_HINT_RX.test(idAndClass) ? 1 : 0
      });
    }
    if (shortScored.length > 0) {
      shortScored.sort((a, b) => b.hasHint - a.hasHint || b.pTextLen - a.pTextLen);
      let shortBest = shortScored[0];
      for (let i = 1; i < shortScored.length; i++) {
        const challenger = shortScored[i];
        if (!isDescendantOf(challenger.el, shortBest.el)) continue;
        if (challenger.pTextLen >= shortBest.pTextLen * 0.85) {
          shortBest = challenger;
        }
      }
      return shortBest.el;
    }

    return fallbackLandmark;
  }

  scored.sort((a, b) => b.score - a.score);
  let best = scored[0];
  for (let i = 1; i < scored.length; i++) {
    const challenger = scored[i];
    if (!isDescendantOf(challenger.el, best.el)) continue;
    if (
      challenger.pTextLen >= best.pTextLen * 0.85 &&
      challenger.linkDensity <= best.linkDensity + 0.05 &&
      challenger.proseScore >= best.proseScore * 0.85
    ) {
      best = challenger;
    }
  }

  if (allowSiblingMerge && best.el.tagName.toLowerCase() === 'div' && best.el.parentElement) {
    const siblingsToMerge = [best.el];
    let prev = best.el.previousElementSibling;
    while (prev && isCleanProseSibling(prev, 'div')) {
      siblingsToMerge.unshift(prev);
      prev = prev.previousElementSibling;
    }
    let next = best.el.nextElementSibling;
    while (next && isCleanProseSibling(next, 'div')) {
      siblingsToMerge.push(next);
      next = next.nextElementSibling;
    }
    if (siblingsToMerge.length > 1) {
      const wrapper = doc.createElement('div');
      wrapper.className = 'wpb-merged-prose';
      for (const node of siblingsToMerge) {
        wrapper.appendChild(node.cloneNode(true));
      }
      return wrapper;
    }
  }

  return best.el;
}

function getSpacedTextContent(el) {
  if (!el) return '';
  const parts = [];
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      const val = (node.nodeValue || '').trim();
      if (val) parts.push(val);
      return;
    }
    if (node.nodeType === 1) {
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(el);
  return normalizeSpaces(parts.join(' '));
}

function cleanNonLinkRowTitle(rawText) {
  let clean = normalizeSpaces(rawText || '');
  while (TRAILING_RELATIVE_TIME_RX.test(clean)) {
    clean = clean.replace(TRAILING_RELATIVE_TIME_RX, '').trim();
  }
  return clean;
}

/**
 * Detects JS/SPA chapter rows rendered as non-link elements (e.g. <div>, <button>, <li>
 * with text like "CAP. 274", "CAP. 273", ...) that lack clickable <a href> URLs.
 */
export function detectNonLinkChapterRows(doc) {
  const empty = {
    found: false,
    container: null,
    selector: '',
    count: 0,
    minNum: null,
    maxNum: null,
    rows: [],
    sampleTitles: []
  };
  if (!doc?.querySelectorAll) return empty;
  const root = doc.querySelector('main') || doc.body;
  if (!root) return empty;

  const rawMatches = [];
  for (const el of root.querySelectorAll('button, li, [role="button"], [role="listitem"], div, tr')) {
    if (isNoiseRegion(el)) continue;
    if (el.closest('a[href]') || el.querySelector('a[href]')) continue;
    const text = getSpacedTextContent(el);
    if (!text || text.length > 140) continue;
    const cleanTitle = cleanNonLinkRowTitle(text);
    const m = cleanTitle.match(NON_LINK_CHAPTER_ROW_RX);
    if (!m) continue;
    const rawNum = m[1] || m[2] || m[3] || m[4] || m[5] || m[6] || '';
    const num = parseFloat(rawNum);
    if (!Number.isFinite(num)) continue;
    rawMatches.push({ el, num, rawNum, title: cleanTitle || text });
  }

  if (rawMatches.length < 3) return empty;

  // Keep only tightest row nodes (discard outer containers wrapping an already-matched child row)
  const leafMatches = rawMatches.filter(
    (cand) =>
      !rawMatches.some(
        (other) => other !== cand && isDescendantOf(other.el, cand.el)
      )
  );
  if (leafMatches.length < 3) return empty;

  const getDepth = (el) => {
    let d = 0;
    let c = el;
    while (c && c.parentElement && c !== doc.body) {
      d += 1;
      c = c.parentElement;
    }
    return d;
  };

  const groups = new Map();
  for (const item of leafMatches) {
    let cur = item.el.parentElement;
    for (let up = 0; up < 5 && cur && cur !== doc.body && cur !== doc.documentElement; up++) {
      if (cur === root && up > 0) break;
      if (!groups.has(cur)) {
        groups.set(cur, { depth: getDepth(cur), byNum: new Map() });
      }
      const grp = groups.get(cur);
      if (!grp.byNum.has(item.num)) {
        grp.byNum.set(item.num, { num: item.num, rawNum: item.rawNum, title: item.title });
      }
      cur = cur.parentElement;
    }
  }

  let bestContainer = null;
  let bestDepth = -1;
  let bestRows = [];
  for (const [container, grp] of groups.entries()) {
    if (grp.byNum.size > bestRows.length || (grp.byNum.size === bestRows.length && grp.depth > bestDepth)) {
      bestContainer = container;
      bestDepth = grp.depth;
      bestRows = Array.from(grp.byNum.values());
    }
  }

  if (!bestContainer || bestRows.length < 3) return empty;
  bestRows.sort((a, b) => a.num - b.num);

  return {
    found: true,
    container: bestContainer,
    selector: buildReadableSelector(bestContainer, doc),
    count: bestRows.length,
    minNum: bestRows[0].num,
    maxNum: bestRows[bestRows.length - 1].num,
    rows: bestRows,
    sampleTitles: bestRows.slice(0, 3).map((r) => r.title)
  };
}

/**
 * Combines JS non-link chapter rows detected on an index page (e.g. CAP. 274 .. CAP. 1)
 * with a user-supplied 1st-chapter reference URL to build the complete chapter list.
 */
export function inferChaptersFromNonLinkRowsAndSeed(doc, firstChapterUrl) {
  const safeFirst = resolveSafeHttpUrl(firstChapterUrl);
  if (!safeFirst) {
    return { found: false, strategy: 'invalid-seed-url', chapters: [] };
  }

  const nonLink = detectNonLinkChapterRows(doc);
  if (!nonLink.found) {
    return { found: false, strategy: 'no-nonlink-rows', chapters: [] };
  }

  let parsed;
  try {
    parsed = new URL(safeFirst);
  } catch {
    return { found: false, strategy: 'invalid-seed-url', chapters: [], nonLink };
  }

  const pathAndSearch = `${parsed.pathname}${parsed.search}`;
  const tokens = [];
  const numRx = /\d+(?:\.\d+)?/g;
  let m;
  while ((m = numRx.exec(pathAndSearch)) !== null) {
    const raw = m[0];
    const intDigits = raw.split('.')[0].length;
    if (intDigits >= 7 && nonLink.minNum < 1e6) continue;
    tokens.push({
      raw,
      num: parseFloat(raw),
      start: m.index,
      end: m.index + raw.length
    });
  }

  if (tokens.length === 0) {
    return { found: false, strategy: 'seed-url-non-numeric', chapters: [], nonLink };
  }

  const rowNums = new Set(nonLink.rows.map((r) => r.num));
  const chapterPrefixRx = /(?:cap(?:itulo)?|chapter|ch|ep(?:isodio|isode)?|parte?|read|ler|c)[-_=/]?$/i;

  const matchingTokens = tokens.filter(
    (tok) => tok.num === nonLink.minNum || tok.num === 1 || rowNums.has(tok.num)
  );
  const pool = matchingTokens.length > 0 ? matchingTokens : [tokens[tokens.length - 1]];
  let chosenTok = pool[pool.length - 1];
  for (let i = pool.length - 1; i >= 0; i--) {
    const prefix = pathAndSearch.slice(Math.max(0, pool[i].start - 16), pool[i].start);
    if (chapterPrefixRx.test(prefix)) {
      chosenTok = pool[i];
      break;
    }
  }

  const prefixStr = pathAndSearch.slice(0, chosenTok.start);
  const suffixStr = pathAndSearch.slice(chosenTok.end);
  const padWidth =
    !chosenTok.raw.includes('.') && chosenTok.raw.length > 1 && chosenTok.raw.startsWith('0')
      ? chosenTok.raw.length
      : 0;
  const formatNum = (val) => {
    const s = String(val);
    if (!padWidth || s.includes('.')) return s;
    return s.padStart(padWidth, '0');
  };
  const buildUrlFor = (val) => normalizeUrl(`${parsed.origin}${prefixStr}${formatNum(val)}${suffixStr}`);

  const rowByNum = new Map(nonLink.rows.map((r) => [r.num, r]));
  const seedNum = chosenTok.num;
  const isVirtualizedRange =
    !rowByNum.has(seedNum) &&
    nonLink.minNum > seedNum &&
    Number.isInteger(seedNum) &&
    Number.isInteger(nonLink.maxNum) &&
    nonLink.maxNum - seedNum + 1 <= 2000;

  const entries = isVirtualizedRange
    ? Array.from({ length: nonLink.maxNum - seedNum + 1 }, (_, i) => {
        const n = seedNum + i;
        const row = rowByNum.get(n);
        return { num: n, title: row ? row.title : `Capítulo ${n}` };
      })
    : nonLink.rows;

  const chapters = entries.map((entry) => {
    const url = buildUrlFor(entry.num);
    return {
      url,
      numText: String(entry.num),
      titleText: entry.title,
      dateText: '',
      displayTitle: entry.title,
      volume: extractVolumeLabel('', entry.title, url),
      included: true
    };
  });

  return {
    found: chapters.length >= 2,
    strategy: 'nonlink-rows-seed',
    chapters,
    selector: nonLink.selector,
    container: nonLink.container,
    confidence: 'high',
    sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle)
  };
}

const CHAPTER_HEADING_BOILERPLATE_RX =
  /^(?:cap[íi]tulo|chapter|ch\.?|cap\.?|ep\.?|parte|part|prol[oó]go|prologue|ep[íi]logo|epilogue)\s*\d*[\s:.\-–—]*$/i;

/**
 * Compares leading and trailing text blocks across >=2 sampled chapters to detect
 * identical repeated headers, footers, or translator notices suitable for text filtering.
 */
export function detectRepeatedChapterBoilerplate(chapterNodeArrays, { existingPatterns = '' } = {}) {
  if (!Array.isArray(chapterNodeArrays) || chapterNodeArrays.length < 2) return [];
  const existingSet = new Set(
    String(existingPatterns || '')
      .split(/\r?\n/)
      .map((s) => normalizeSpaces(s).toLowerCase())
      .filter(Boolean)
  );

  const edgeCounts = {
    start: new Map(),
    end: new Map()
  };

  for (const rawNodes of chapterNodeArrays) {
    if (!Array.isArray(rawNodes) || rawNodes.length === 0) continue;
    const blocks = rawNodes
      .map((node) => normalizeSpaces(typeof node === 'string' ? node : node?.textContent || ''))
      .filter((txt) => txt.length >= 16 && txt.length <= 240 && !/^[\d\s\W]+$/.test(txt));
    if (blocks.length < 3) continue;

    const extractEdge = (slice, targetMap) => {
      const seenInChap = new Set();
      for (const text of slice) {
        if (CHAPTER_HEADING_BOILERPLATE_RX.test(text)) continue;
        const key = text.toLowerCase();
        if (existingSet.has(key) || seenInChap.has(key)) continue;
        seenInChap.add(key);
        const cur = targetMap.get(key);
        if (cur) {
          cur.count += 1;
        } else {
          targetMap.set(key, { text, count: 1 });
        }
      }
    };

    extractEdge(blocks.slice(0, 3), edgeCounts.start);
    extractEdge(blocks.slice(-3), edgeCounts.end);
  }

  const hits = [];
  const seenOutput = new Set();
  for (const position of ['start', 'end']) {
    for (const [key, entry] of edgeCounts[position].entries()) {
      if (entry.count >= 2 && !seenOutput.has(key)) {
        seenOutput.add(key);
        hits.push({ text: entry.text, position, count: entry.count });
      }
    }
  }
  return hits.slice(0, 4);
}
