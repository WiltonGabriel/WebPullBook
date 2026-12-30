/**
 * Pure text, URL, path, volume, cover, and synopsis helpers shared across parsers and exporters.
 */

export function normalizeSpaces(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * Resolve a relative or absolute URL against `baseUrl` and allow only HTTP(S) protocols.
 */
export function resolveSafeHttpUrl(rawHref, baseUrl = '') {
  const trimmed = String(rawHref ?? '').trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  try {
    const u = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

export function normalizeFullwidthDigits(str) {
  return String(str ?? '').replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

export function detectPuaObfuscation(text) {
  const s = String(text ?? '');
  let totalChars = 0;
  let puaCount = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x20 || code === 0xa0) continue;
    totalChars++;
    if (code >= 0xe000 && code <= 0xf8ff) {
      puaCount++;
    }
  }
  const ratio = totalChars > 0 ? puaCount / totalChars : 0;
  return {
    isObfuscated: puaCount >= 10 && ratio >= 0.08,
    puaCount,
    totalChars,
    ratio: Number(ratio.toFixed(4))
  };
}

function parseChapterOrderNum(ch) {
  const candidates = [ch?.numText, ch?.displayTitle, ch?.titleText];
  for (const rawText of candidates) {
    if (!rawText) continue;
    const text = normalizeFullwidthDigits(rawText);
    const m =
      text.match(/(?:\b(?:cap(?:[íi]tulo)?|chapter|ch\.?|ep\.?|parte)|#)\s*(\d+(?:\.\d+)?)/i) ||
      text.match(/第\s*(\d+(?:\.\d+)?)\s*[章話话回節节幕]/) ||
      text.match(/^\s*(\d+(?:\.\d+)?)\s*[話话章回화]/) ||
      text.match(/^\s*(\d+(?:\.\d+)?)\b/);
    if (m) return parseFloat(m[1]);
  }
  const url = String(ch?.url || '');
  const queryMatch = url.match(/[?&](?:episode_no|chapter_no|chapter|ch|ep|cid)=(\d+(?:\.\d+)?)/i);
  if (queryMatch) return parseFloat(queryMatch[1]);
  const urlMatch = url.match(/(\d+(?:\.\d+)?)(?:\.(?:html?|php|aspx?))?\/?(?:[?#].*)?$/i);
  return urlMatch ? parseFloat(urlMatch[1]) : null;
}

export function ensureAscendingChapterOrder(chapters, defaultReversed = false) {
  if (!Array.isArray(chapters) || chapters.length < 2) return chapters;
  const nums = chapters.map(parseChapterOrderNum).filter((n) => n !== null && Number.isFinite(n));
  if (nums.length >= 2) {
    let ascSteps = 0;
    let descSteps = 0;
    for (let i = 1; i < nums.length; i++) {
      if (nums[i] > nums[i - 1]) ascSteps++;
      else if (nums[i] < nums[i - 1]) descSteps++;
    }
    if (descSteps > ascSteps) {
      chapters.reverse();
      return chapters;
    }
    if (ascSteps > descSteps) {
      return chapters;
    }
    if (nums[0] > nums[nums.length - 1]) {
      chapters.reverse();
      return chapters;
    }
    if (nums[0] < nums[nums.length - 1]) {
      return chapters;
    }
  }
  if (defaultReversed) chapters.reverse();
  return chapters;
}

export function sanitizeFilename(name, removeIllegal = true) {
  let out = normalizeSpaces(name);
  if (removeIllegal) {
    out = out.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  }
  return out || 'webpullbook-ebook';
}

export const FOLDER_LAYOUT_TEMPLATES = {
  'root-title': '%Root%/%Title%',
  'root-author-title': '%Root%/%Author%/%Title%',
  'root-format-title': '%Root%/%Format%/%Title%',
  'root-only': '%Root%',
  'title-only': '%Title%',
  'author-title': '%Author%/%Title%',
  flat: ''
};

/**
 * Sanitizes a single relative path segment (file stem or directory name) for Chrome Downloads and File System Access API.
 */
export function sanitizePathSegment(name, removeIllegal = true) {
  let out = normalizeSpaces(name);
  if (removeIllegal) {
    // eslint-disable-next-line no-control-regex
    out = out.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  } else {
    // Always strip path separators and control characters even when removeIllegal=false to prevent traversal
    // eslint-disable-next-line no-control-regex
    out = out.replace(/[/\\\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  }
  out = out.replace(/^[\s.]+|[\s.]+$/g, '');
  if (!out || out === '.' || out === '..') return '';
  if (removeIllegal && /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(out)) {
    out = `_${out}`;
  }
  if (out.length > 160) {
    out = out.slice(0, 160).replace(/[\s.]+$/g, '');
  }
  return out;
}

function replacePathTokens(template, tokenMap) {
  return String(template || '').replace(
    /%(Filename|Title|Author|Volume|Root|Format|Language)%/gi,
    (full, key) => {
      const k = key.toLowerCase();
      return Object.prototype.hasOwnProperty.call(tokenMap, k) ? tokenMap[k] : full;
    }
  );
}

/**
 * Builds the relative output file path (folders + sanitized filename + extension) from metadata and user folder options.
 */
export function buildOutputPath({
  baseFilename = '',
  title = '',
  author = '',
  volumeLabel = '',
  suffix = '',
  extension = 'epub',
  language = '',
  options = {}
} = {}) {
  const removeIllegal = options.removeIllegal !== false;
  const filenameTemplate = options.customFilename || '%Filename%';
  let rawFile = replacePathTokens(filenameTemplate, {
    filename: baseFilename || title || 'webpullbook-ebook',
    title: title || baseFilename || 'WebPullBook',
    author: author || '',
    volume: volumeLabel || ''
  });

  if (volumeLabel && !/%Volume%/i.test(filenameTemplate)) {
    rawFile = `${rawFile} - ${volumeLabel}`;
  }
  if (suffix) {
    rawFile = `${rawFile} ${suffix}`;
  }

  const cleanFile = sanitizePathSegment(rawFile, removeIllegal) || 'webpullbook-ebook';
  const cleanExt = String(extension || 'epub').replace(/^\.+/, '').toLowerCase() || 'epub';
  const filePart = `${cleanFile}.${cleanExt}`;

  const layout =
    options.folderLayout != null
      ? options.folderLayout
      : options.subfolder === false
        ? 'flat'
        : 'root-title';

  if (layout === 'flat') {
    return filePart;
  }

  const folderTemplate =
    layout === 'custom'
      ? String(options.customFolderTemplate || '')
      : FOLDER_LAYOUT_TEMPLATES[layout] ?? FOLDER_LAYOUT_TEMPLATES['root-title'];

  if (!folderTemplate.trim()) {
    return filePart;
  }

  const rawRoot = options.rootFolderName !== undefined ? String(options.rootFolderName) : 'WebPullBook';
  const rootSegments = rawRoot
    .split(/[/\\]+/)
    .map((seg) => sanitizePathSegment(seg, true))
    .filter(Boolean);

  const safeTitle = sanitizePathSegment(title || baseFilename || '', true);
  const safeFilename = sanitizePathSegment(baseFilename || title || '', true);
  const safeAuthor = sanitizePathSegment(author || '', true);
  const safeVolume = sanitizePathSegment(volumeLabel || '', true);
  const safeFormat = sanitizePathSegment(cleanExt.toUpperCase(), true);
  const safeLang = sanitizePathSegment(language || '', true);

  const folderTokenMap = {
    root: rootSegments.join('_'),
    title: safeTitle,
    filename: safeFilename,
    author: safeAuthor,
    volume: safeVolume,
    format: safeFormat,
    language: safeLang
  };

  const folderSegments = [];
  for (const part of folderTemplate.split(/[/\\]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^%Root%$/i.test(trimmed)) {
      folderSegments.push(...rootSegments);
      continue;
    }
    const expanded = replacePathTokens(trimmed, folderTokenMap);

    const cleanSeg = sanitizePathSegment(expanded, true);
    if (cleanSeg) {
      folderSegments.push(cleanSeg);
    }
  }

  return folderSegments.length > 0 ? `${folderSegments.join('/')}/${filePart}` : filePart;
}

export function toHighResCoverUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (/^i\d+\.wp\.com$/i.test(u.hostname)) {
      const strippedPath = u.pathname.replace(/^\/+/, '');
      return new URL(`https://${strippedPath}`).toString();
    }
    if (u.searchParams.has('resize')) {
      u.searchParams.delete('resize');
    }
    for (const key of ['w', 'h']) {
      const vals = u.searchParams.getAll(key);
      if (vals.length === 0) continue;
      const kept = vals.filter((v) => !/^\d+$/.test(v));
      if (kept.length !== vals.length) {
        u.searchParams.delete(key);
        for (const v of kept) u.searchParams.append(key, v);
      }
    }
    return u.toString();
  } catch {
    return url;
  }
}

const CJK_DIGIT_MAP = { '〇': 0, '零': 0, '一': 1, '二': 2, '两': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

function parseCjkSmallInt(raw) {
  const s = String(raw || '').trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [tens, ones] = s.split('十');
    const t = tens ? CJK_DIGIT_MAP[tens] : 1;
    const o = ones ? CJK_DIGIT_MAP[ones] : 0;
    if (t != null && o != null) return t * 10 + o;
  }
  if (s.length === 1 && CJK_DIGIT_MAP[s] != null) return CJK_DIGIT_MAP[s];
  return NaN;
}

export function extractVolumeLabel(rawLabel, numText = '', href = '') {
  const sources = [rawLabel, numText, href];
  for (const src of sources) {
    if (!src) continue;
    const normSrc = normalizeFullwidthDigits(src);
    const match =
      normSrc.match(/(?:\bvol(?:ume)?[.\s_-]*|\blivro[.\s_-]*|\bbook[.\s_-]*|\btome[.\s_-]*|[-/]volume-)(\d+)/i) ||
      normSrc.match(/第?\s*(\d+|[〇零一二两兩三四五六七八九十]{1,3})\s*[巻卷部]/);
    if (match) {
      const n = parseCjkSmallInt(match[1]);
      if (!Number.isNaN(n)) {
        return `Volume ${String(n).padStart(2, '0')}`;
      }
    }
  }
  if (rawLabel && normalizeSpaces(rawLabel)) {
    const clean = normalizeSpaces(rawLabel);
    if (
      !/^(?:(?:todos\s+os\s+|lista\s+de\s+)?cap[íi]tulos?|(?:all\s+|list\s+of\s+)?chapters?|sum[áa]rio|[íi]ndice|table\s+of\s+contents|toc|epis[óo]dios?|episodes?)$/i.test(
        clean
      )
    ) {
      return clean;
    }
  }
  return 'Volume 01';
}

export function extractVolumeNumber(volumeLabel) {
  const m = String(volumeLabel ?? '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 1;
}

const CHAPTER_LABEL_WORD_RX =
  /(?:Chapter|Cap[íi]tulo|Cap\.?|Episode|Epis[óo]dio|Ep\.?|Ch\.?)/i;
const SPECIAL_TITLE_RX =
  /^(?:prologue|epilogue|extra|interlude|side\s+story|afterword|preface|pr[óo]logo|ep[íi]logo|interl[úu]dio|posf[áa]cio|pref[áa]cio)\b/i;

/**
 * Cleans glued badge/label/title tokens in extracted chapter titles (e.g.
 * "1Chapter 1Villainous Wealth" -> "Chapter 1 — Villainous Wealth") and prepends
 * the URL chapter number when a title has no number at all (never duplicating).
 */
export function cleanChapterDisplayTitle(rawTitle, chapterUrl = '') {
  let title = normalizeSpaces(rawTitle);
  if (!title) return '';

  // Un-glue badge number directly before Chapter/Cap label ("1Chapter 1" -> "1 Chapter 1")
  title = title.replace(new RegExp(`^(\\d+(?:\\.\\d+)?)(${CHAPTER_LABEL_WORD_RX.source})`, 'i'), '$1 $2');

  // Un-glue chapter label number directly before title word ("1 Chapter 1Villainous" -> "1 Chapter 1 Villainous")
  title = title.replace(
    new RegExp(`^((?:\\d+(?:\\.\\d+)?\\s+)?${CHAPTER_LABEL_WORD_RX.source}\\s*\\d+(?:\\.\\d+)?)([A-Za-zÀ-ÖØ-öø-ÿ])`, 'i'),
    '$1 $2'
  );

  // Deduplicate redundant leading badge number before the same chapter number ("1 Chapter 1 ..." -> "Chapter 1 ...")
  title = title.replace(
    new RegExp(`^(\\d+(?:\\.\\d+)?)\\s+(${CHAPTER_LABEL_WORD_RX.source}\\s*\\1\\b)`, 'i'),
    '$2'
  );

  // If title has no number at all and isn't a prologue/epilogue/etc., prepend chapter number from URL
  if (!/\d/.test(title) && !SPECIAL_TITLE_RX.test(title) && chapterUrl) {
    let urlPath = '';
    try {
      urlPath = new URL(chapterUrl).pathname;
    } catch {
      urlPath = String(chapterUrl);
    }
    const urlNumMatch =
      urlPath.match(/(?:chapter|capitulo|cap|episode|episodio|ep|ch)[-_]?(\d+(?:\.\d+)?)(?:\/|$|[^a-z0-9])/i) ||
      null;
    if (urlNumMatch) {
      title = `${urlNumMatch[1]} — ${title}`;
    }
  }

  return normalizeSpaces(title);
}

const LATIN_LETTER_RX = /[A-Za-zÀ-ÖØ-öø-ÿ]/;
const CJK_HANGUL_KANA_RX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

/**
 * Deduplicate repeated author tokens and drop pure CJK/Hangul/Kana alias tokens when a
 * Latin-script author name is already present, preventing e-book converters such as Calibre
 * from transliterating the alias into a duplicate Latin name.
 */
export function normalizeAuthorName(rawAuthor) {
  const input = normalizeSpaces(rawAuthor);
  if (!input) return '';

  // Strip trailing UI link labels glued to author names (e.g. "Author View profile →")
  let cleaned = input.replace(
    /\s*(?:view\s+profile|ver\s+perfil|see\s+profile|author\s+profile|follow\s+author|seguir)\s*(?:→|->|»|›)?\s*$/i,
    ''
  );
  // Strip parenthetical pure non-Latin alias when preceded by a Latin name
  if (LATIN_LETTER_RX.test(cleaned)) {
    cleaned = cleaned.replace(/\s*\([^)]*\)/g, (group) => {
      const inner = group.slice(1, -1).trim();
      return CJK_HANGUL_KANA_RX.test(inner) && !LATIN_LETTER_RX.test(inner) ? '' : group;
    });
  }

  const rawParts = cleaned
    .split(/\s*(?:,|\/)\s*/)
    .map((p) => normalizeSpaces(p))
    .filter(Boolean);
  if (rawParts.length === 0) return input;

  const hasLatinToken = rawParts.some((p) => LATIN_LETTER_RX.test(p));
  const seen = new Set();
  const out = [];
  for (const part of rawParts) {
    if (hasLatinToken && CJK_HANGUL_KANA_RX.test(part) && !LATIN_LETTER_RX.test(part)) {
      continue;
    }
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out.length > 0 ? out.join(', ') : input;
}

const SYNOPSIS_DISCLAIMER_RX =
  /(?:^|\s)(?:AVISO|NOTICE|DISCLAIMER)\s*:?\s+(?=(?:esta\s+(?:obra|novel|hist[oó]ria|tradu[çc][aã]o)?\s*foi\s+traduzid|traduzid[ao]\s+pel|sem\s+autoriza[çc][aã]o\s+pr[eé]via|se\s+voc[eê]\s+possui\s+os\s+direitos\s+legais|conte[uú]do\s+[eé]\s+agregado|this\s+(?:novel|work|story)\s+(?:is|was)\s+(?:translated|aggregated)|copyright|dmca|all\s+rights\s+reserved))/i;

const SYNOPSIS_AGGREGATOR_TAIL_RX =
  /(?:^|\s)(?:se\s+voc[eê]\s+possui\s+os\s+direitos\s+legais\s+sobre\s+a\s+obra|if\s+you\s+(?:own|hold)\s+the\s+(?:legal\s+)?rights\s+to\s+this\s+(?:work|novel)|solicita[çc][aã]o\s+ser[aá]\s+acatada\s+de\s+imediato)/i;

/**
 * Strip trailing aggregator, translation-notice, or DMCA disclaimers attached to a synopsis
 * while preserving ordinary story sentences that happen to mention "aviso" or "notice".
 */
export function stripSynopsisDisclaimer(text) {
  const s = String(text ?? '');
  if (!s) return '';
  let cutIdx = -1;
  const m1 = s.match(SYNOPSIS_DISCLAIMER_RX);
  if (m1 && m1.index != null) cutIdx = m1.index;
  const m2 = s.match(SYNOPSIS_AGGREGATOR_TAIL_RX);
  if (m2 && m2.index != null && (cutIdx === -1 || m2.index < cutIdx)) {
    cutIdx = m2.index;
  }
  return cutIdx >= 0 ? s.slice(0, cutIdx).trim() : s.trim();
}

function normalizeSynopsisBlockText(rawText) {
  return String(rawText || '')
    .split(/\r?\n/)
    .map((line) => normalizeSpaces(line))
    .filter(Boolean)
    .join('\n');
}

export function extractCleanSynopsis(container) {
  if (!container) return '';
  const clone = container.cloneNode(true);
  for (const rm of clone.querySelectorAll('script, style, .aviso, .notice, .disclaimer')) {
    rm.remove();
  }
  const ownerDoc = clone.ownerDocument || (typeof document !== 'undefined' ? document : null);
  for (const br of clone.querySelectorAll('br')) {
    if (ownerDoc?.createTextNode) {
      br.replaceWith(ownerDoc.createTextNode('\n'));
    } else {
      br.remove();
    }
  }

  const lines = [];
  let stop = false;
  const walk = (root) => {
    for (const child of root.children || []) {
      if (stop) break;
      const tag = child.tagName?.toLowerCase();
      if (tag === 'hr') {
        stop = true;
        break;
      }
      if (/^(aviso|notice|disclaimer)$/i.test(normalizeSpaces(child.textContent))) {
        stop = true;
        break;
      }
      if (tag === 'p') {
        if (child.querySelector('hr')) {
          stop = true;
          break;
        }
        const rawTxt = normalizeSynopsisBlockText(child.textContent);
        if (!rawTxt) continue;
        const cleanTxt = stripSynopsisDisclaimer(rawTxt);
        if (cleanTxt !== rawTxt) {
          if (cleanTxt) lines.push(normalizeSynopsisBlockText(cleanTxt));
          stop = true;
          break;
        }
        lines.push(cleanTxt);
      } else {
        walk(child);
      }
    }
  };
  walk(clone);

  if (lines.length === 0) {
    return stripSynopsisDisclaimer(normalizeSynopsisBlockText(clone.textContent));
  }
  return lines.join('\n\n');
}
