/**
 * Shared URL template fingerprinting, taxonomy/wiki filtering, noise-region detection,
 * and link-cluster classification heuristics for the Universal Smart Extractor.
 */
import { extractVolumeLabel, normalizeSpaces } from '../text-utils.js';

export const EXCLUDED_CONTAINER_NO_NAV_ASIDE_SELECTOR =
  'header, footer, #comments, .comments, [id*="comments" i], [id*="comentarios" i], [class*="related" i], [id*="parecidas" i], [class*="recommend" i], .pagination, .breadcrumb, .genres, .tags, .genre-list, .tag-list, .categories, .category-list, [class*="genre" i], [class*="tag-list" i], [class*="tags" i], [data-testid*="genre" i], [data-testid*="tag" i], [aria-label*="leia tamb" i], [aria-label*="relacionad" i], [aria-label*="recomend" i], [aria-label*="related" i], [aria-label*="similar" i], [aria-label*="more like" i], [aria-label*="also like" i], [aria-label*="gêneros" i], [aria-label*="generos" i], [aria-label*="genres" i], .navbox, .vertical-navbox, .sistersitebox, .catlinks, #catlinks, .mw-editsection, .hatnote, .ambox, .references, .reflist';

export const EXCLUDED_CONTAINER_SELECTOR = `nav, aside, .menu, .navbar, .sidebar, #sidebar, ${EXCLUDED_CONTAINER_NO_NAV_ASIDE_SELECTOR}`;

export const CHAPTER_HINT_RX =
  /\b(?:cap[íi]tulo|chapter|cap\.?|ch\.?|ep\.?|epis[óo]dio|episode|part|parte|volume|vol\.?|book|livro|pr[óo]logo|prologue|ep[íi]logo|epilogue|se[çc][ãa]o|section|lesson|li[çc][ãa]o|guia|guide)(?:\b|(?=\d))|(?:第\s*[0-9０-９一二三四五六七八九十百千万〇零两兩]+\s*[章話话回節节幕部卷篇編편화장]|[0-9０-９]+\s*[話话章回화])/i;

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

export const CTA_TEXT_RX =
  /^(?:[▶►▸→»•\s]*)(?:come[çc]ar\s+a\s+ler|ler\s+agora|ler\s+primeiro|continuar\s+lendo|start\s+reading|read\s+now|read\s+first|first\s+chapter|continue\s+reading)(?:\s+.{1,45})?$/i;

const RELATED_SECTION_LABEL_RX =
  /^(?:leia\s+tamb[ée]m|voc[êe]\s+tamb[ée]m(?:\s+pode\s+gostar)?|obras?\s+(?:relacionad|parecid|simil|recomend)\w*|relacionad[oa]s?|recomendad[oa]s?|similares?|parecid[oa]s?|more\s+like\s+this|you\s+may\s+also\s+like|related(?:\s+(?:series|novels|stories|titles|works))?|recommended(?:\s+(?:for\s+you|series|novels|titles))?|similar(?:\s+(?:series|novels|titles))?|read\s+also|popular(?:\s+(?:series|novels|titles))?|trending(?:\s+(?:series|novels))?)$/i;

const MEDIA_BADGE_RX = /\b(?:NOVEL|MANHWA|MANHUA|MANGA|WEBTOON|LIGHT\s*NOVEL)\b/;

export const NEXT_CHAPTER_EXACT_RX =
  /^(?:[»›→]+\s*)?(?:next(?:\s+(?:chapter|part|page|ep(?:isode)?|post|section))?|pr[óo]xim[oa](?:\s+(?:cap[íi]tulo|parte|p[áa]gina|epis[óo]dio|se[çc][ãa]o))?|cap[íi]tulo\s+seguinte|seguinte|avan[çc]ar|siguiente(?:\s+cap[íi]tulo)?|次へ|次の話|次のページ|下一章|下一页|下一頁|다음\s*화|다음)(?:\s*[»›→]+)?$|^(?:»+|›+|→)$/i;

export const NEXT_CHAPTER_PREFIX_RX =
  /^(?:[»›→]+\s*)?(?:next(?:\s+(?:chapter|part|page|ep(?:isode)?|post|section))?|pr[óo]xim[oa](?:\s+(?:cap[íi]tulo|parte|p[áa]gina|epis[óo]dio|se[çc][ãa]o))?|cap[íi]tulo\s+seguinte|siguiente(?:\s+cap[íi]tulo)?|次へ|次の話|次のページ|下一章|下一页|下一頁|다음\s*화|다음)(?:\s*[:—–-]\s*.{1,80}|\s*[»›→]+)?$/i;

export const PREV_CHAPTER_RX =
  /^(?:[«‹←]+\s*)?(?:prev(?:ious)?(?:\s+(?:chapter|part|page|ep(?:isode)?|post|section))?|anterior(?:\s+(?:cap[íi]tulo|parte|p[áa]gina|epis[óo]dio))?|cap[íi]tulo\s+anterior|voltar|前へ|前の話|前のページ|上一章|上一页|上一頁|이전\s*화|이전)(?:\s*[:—–-]\s*.{1,80}|\s*[«‹←]+)?$|^(?:«+|‹+|←)$/i;

export const MENU_TEXT_RX =
  /^(?:home|in[íi]cio|p[áa]gina\s+inicial|login|entrar|sign\s*in|sign\s*up|register|cadastr(?:o|ar)|sobre|about|contato|contact|privacidade|privacy|termos|terms|tags?|categorias?|categories|g[êe]neros?|genres?|buscar|search|ranking|populares?|popular|perfil|profile|faq|ajuda|help|discord|patreon|ko-fi|doar|donate|rss|sitemap)$/i;

const GENRE_TAG_LABEL_RX =
  /^(?:acao|action|aventura|adventure|comedia|comedy|fantasia|fantasy|drama|romance|magia|magic|demonios?|demons?|sobrenatural|supernatural|misterio|mystery|terror|horror|artes?\s+marciais?|martial\s+arts|historico|historical|escolar|vida\s+escolar|school(?:\s+life)?|slice\s+of\s+life|harem|isekai|reencarnacao|reincarnation|sistema|system|cultivo|cultivation|esportes?|sports?|psicologico|psychological|tragedia|tragedy|suspense|thriller|sci-?fi|ficcao\s+cientifica|science\s+fiction|mecha|shounen|shonen|seinen|shoujo|shojo|josei|wuxia|xianxia|xuanhuan|ecchi|adulto|maduro|mature|guerra|war|militar|military|policial|crime|monstros?|monsters?|vampiros?|vampires?|zumbis?|zombies?|jogos?|games?|litrpg|gamelit|vilao|viloes|villain(?:ess)?|em\s+andamento|completo|concluido|ongoing|completed|hiatus|hiato|dropado|dropped|novel|light\s+novel|web\s+novel|manga|manhwa|manhua|webtoon|oneshot|one-shot)$/;

export const VOLUME_HEADING_RX =
  /\b(?:vol(?:ume)?\.?\s*\d+|book\s*\d+|livro\s*\d+|tome\s*\d+|ano\s*\d+|part(?:e)?\s*(?:\d+|[ivx]+))|第?\s*[0-9０-９一二三四五六七八九十百千万]+\s*[巻卷部章篇編]/i;

export function isTaxonomyUrl(parsedUrl) {
  if (!parsedUrl) return false;
  const rawPath = parsedUrl.pathname || '';
  if (TAXONOMY_PATH_RX.test(rawPath)) return true;
  let decodedPath;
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
          return `${clean.replace(/\d+(?:[-_.]\d+)*/g, '{N}')}${ext}`;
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

export function isNoiseRegion(el, excludeSelector = EXCLUDED_CONTAINER_SELECTOR) {
  if (!el || el.nodeType !== 1) return false;
  if (el.closest(excludeSelector)) return true;
  return isRelatedOrRecommendedContainer(el);
}

export function getSpacedTextContent(el) {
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

export function extractLinkTextAndDate(a) {
  const timeEl = a.querySelector?.('time');
  let text;
  if (timeEl) {
    const clone = a.cloneNode(true);
    for (const t of clone.querySelectorAll('time')) t.remove();
    text = getSpacedTextContent(clone);
  } else {
    text = getSpacedTextContent(a);
  }
  let dateText = timeEl
    ? (timeEl.getAttribute('datetime') || '').slice(0, 10) || normalizeSpaces(timeEl.textContent)
    : '';
  const trailingDateMatch = text.match(/\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})$/);
  if (trailingDateMatch && text.length > trailingDateMatch[0].length + 1) {
    if (!dateText) dateText = trailingDateMatch[1];
    text = normalizeSpaces(text.slice(0, -trailingDateMatch[0].length));
  }
  const trailingRelativeMatch = text.match(
    /\s*(?:(?:read|leia|updated?|posted)\s+)?((?:\d+\s*(?:s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hr|hours?|d|days?|w|wk|weeks?|mo|months?|y|yr|years?|seg(?:undo)?s?|horas?|dias?|semanas?|m[êe]s(?:es)?|anos?)\s+(?:ago|atr[áa]s))|(?:h[áa]\s+\d+\s*(?:segundos?|minutos?|horas?|dias?|semanas?|m[êe]s(?:es)?|anos?))|(?:\d+[smhdwy]\s+ago)|(?:yesterday|ontem|today|hoje|just\s+now|agora\s+mesmo))$/i
  );
  if (trailingRelativeMatch && text.slice(0, -trailingRelativeMatch[0].length).trim().length >= 2) {
    if (!dateText) dateText = trailingRelativeMatch[1];
    text = normalizeSpaces(text.slice(0, -trailingRelativeMatch[0].length));
  }
  return { text, dateText };
}

export function inferVolumeFromAncestors(linkEl, stopEl, text, url) {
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
