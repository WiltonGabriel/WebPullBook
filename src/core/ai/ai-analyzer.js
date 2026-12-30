/**
 * Optional AI extraction plan orchestration, prompt policy, and strict local DOM validation.
 * Re-exports DOM digest and provider HTTP client helpers for backwards compatibility.
 */
import { callAiProvider } from './ai-client.js';
import {
  NON_CHAPTER_ACTION_PATH_RX,
  NON_CHAPTER_FILE_EXT_RX,
  buildAiDomDigest
} from './ai-digest.js';
import {
  CTA_CHAPTER_LABEL_RX,
  DATE_IN_TITLE_RX,
  checkContentCoverageError,
  cleanAiChapterLabel,
  computeBaselineChapterCoverage,
  executeAiToolCall,
  measureContentRootCoverage,
  validateOptionalRegexSyntax
} from './ai-tools.js';
import { getSpacedTextContent } from '../smart/url-heuristics.js';
import {
  compileOptionalRegex,
  extractChapterWithDeclarativeRule,
  extractChaptersFromSameOriginApi,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  normalizeDomSteps,
  normalizeSameOriginApiConfig,
  resolveCustomContentRoot
} from '../parser/declarative-rule.js';
import { extractCommonMetadata } from '../parser/metadata-extractor.js';
import {
  extractSelectChapters,
  findNextChapterCandidate,
  findSmartContentRoot,
  inferChaptersFromNonLinkRowsAndSeed,
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isRelatedSeriesCardCluster,
  isTaxonomyUrl
} from '../smart/smart-extractor.js';
import {
  ensureAscendingChapterOrder,
  extractVolumeLabel,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../text-utils.js';

export { buildAiDomDigest, formatAiDigestForClipboard } from './ai-digest.js';
export { detectSuspiciousChapterTitles, executeAiToolCall } from './ai-tools.js';
export {
  AI_PROVIDERS,
  assertSafeAiEndpointUrl,
  formatAiHttpError,
  listAiProviderModels,
  parseAiJsonResponse,
  testAiProviderConnection
} from './ai-client.js';

export const AI_CAPABILITY_SYSTEM_PROMPT = `You are a technical DOM structure analyzer for WebPullBook, a local browser Web-to-EPUB extension.

WebPullBook CAN execute ONLY these extraction mechanisms:
1. "css_links": A CSS selector matching ONLY primary reading chapter <a> links (or [data-href]/[data-url]) on the index page (at least 2 same-origin URLs).
2. "nonlink_rows_with_seed": Non-link chapter rows in the DOM (buttons/divs like "CAP. 1", "CAP. 2") combined with a concrete "firstChapterUrl" (containing a numeric token or from a "Start Reading" link) so WebPullBook infers all chapter URLs.
3. "url_template": A URL pattern on the index origin containing "{N}" plus integer "minChapter" and "maxChapter" (2..2000 chapters).
4. "select_dropdown": A <select> dropdown with <option value="..."> URLs.
5. "next_crawl": Sequential crawling from "firstChapterUrl" using a CSS selector or standard link for the "Next Chapter" button ("nextSelector").
6. "same_origin_api": Declarative same-origin JSON API chapter list ("sameOriginApi": { "endpoint", "itemsPath", "titleField", "urlField", "urlTemplate", "volumeField", "startPage", "maxPages" }) where "{page}" iterates pagination (max 20) and "{field}" interpolates item fields.
Additionally, WebPullBook supports Declarative Rule v2/v3 fields:
- "domSteps": optional array (max 12) of static browser tab interactions executed BEFORE reading the index DOM (zero eval):
  - {"action": "click", "selector": "CSS", "textMatch": "Chapters", "waitMs": 400}
  - {"action": "click_all", "selector": "CSS", "maxClicks": 15, "waitMs": 200}
  - {"action": "scroll_bottom", "repeat": 3, "waitMs": 350}
  - {"action": "wait", "waitMs": 400}
- "urlIncludeRegex" / "urlExcludeRegex": JS regex strings (without surrounding slashes) filtering extracted chapter URLs (for example urlExcludeRegex: "\\/(?:pdf|epub|comments?)\\/").
- "titleSelector" / "titleExcludeSelector" / "titleStripRegex": CSS selectors or a JS regex (e.g. "\\d{2}/\\d{2}/\\d{4}$") to keep only the clean chapter title and strip trailing/glued dates or badges.
- "chapterOrder": "auto" | "asc" | "desc" (default "auto" sorts chapters ascending automatically).
- Optional metadata & reading overrides: "bookTitleSelector", "authorSelector", "synopsisSelector", "chapterTitleSelector", "contentSelector", "excludeSelector", "stripPatterns", plus "requiresTabRender": true when JavaScript must render the page in a tab first. Do NOT extract or override book cover images — WebPullBook handles covers natively via the parser and Cover Editor.
- "stripPatterns" format: newline-separated entries where plain text matches literally and regexes MUST be wrapped in /pattern/flags delimiters (e.g. "/^[-–—\\s]*TL Notes?[-–—\\s]*$/i"). Match complete boilerplate lines or complete parenthetical notes (e.g. "/\\((?:TL|Translator)\\s+Notes?:[^)]*\\)/gi"). NEVER emit unanchored ".*" regexes that truncate story sentences or leave partial fragments.

WebPullBook CANNOT handle automatically:
- Interactive JS-only buttons with unpredictable/random UUID/slug URLs and no "Start Reading" or URL pattern.
- Chapters encrypted via DRM, rendered only inside <canvas>, or blocked behind logins/paywalls.
- Paginated internal GraphQL/REST APIs requiring proprietary tokens or multi-click infinite scroll without predictable chapter URLs.

Selector precision rules (CRITICAL):
- Target ONLY primary reading links. NEVER include secondary download/export/action/icon links such as /pdf/, /epub/, /download/, /print/, comment links, or empty-text icon <a> tags inside list rows (use narrow "listSelector" like "... li > a:first-of-type" or set "urlExcludeRegex").
- Inspect "sampleFirstHtml", "sampleLastHtml", "sampleHtml", "multiLinkRows", "emptyTextCount", "actionLinkCount", and "primaryLinkSelectorHint" carefully! If a row puts a date inside <a> (e.g. <span class="epl-date">junho 21, 2026</span>), set "titleExcludeSelector" (or "titleSelector") so dates are NOT included in chapter titles.
- If "existingExtraction.isDedicatedParser" is true in the digest, a native adapter is already active; do not propose a noisier or broader selector than what already works.
- For "contentSelector", pick the wrapper covering the ENTIRE chapter prose/images (NEVER a single intro paragraph, summary box, or header cell). Always inspect "chapterPreview.chars" vs "chapterPreview.baselineChars" and "chapterPreview.stripPreview" via "test_rule", and leave "contentSelector" empty ("") if default extraction already captures the full chapter.
- If "chapter.renderedByTab" is true in the digest, chapter pages require JavaScript rendering — set "requiresTabRender": true in your plan.
- Use "index.metadataHints" ("authorCandidates", "synopsisCandidates") to fill "authorSelector" / "synopsisSelector" when default metadata is missing or noisy.
- Check "index.paginationHints": static pagination ("nextPageUrl") and collapsed volume accordions ("volumeAccordionCount") are followed automatically by WebPullBook; when "hasClientSidePagination" is true, "latestChapterUrl" is present, or "totalChapterCountHint" exceeds the visible chapter list (for example 12 of 622), use "strategy": "url_template" with "{N}", "minChapter", and "maxChapter" instead of settling for a partial page.
- When "index.embeddedJsonSources" is non-empty and "linkClusters" are empty or partial, ALWAYS call "inspect_embedded_json" to explore it (looking for chapter lists or API endpoints for "same_origin_api") before concluding a site is unsupported.
- USER HINT PRIORITY (CRITICAL): ALWAYS obey explicit instructions in "userHint" (such as a last-chapter URL, first-chapter URL, total chapter count, or pagination note). When "userHint" gives a last-chapter URL or total chapter count on a sequential numeric URL scheme, construct and verify "strategy": "url_template" via "test_rule" (and optionally "probe_url"). Never ignore "userHint" or return only the visible partial page.

Read-only DOM tools (OPTIONAL — max 6 steps total):
Before submitting your final rule, you MAY call a read-only local DOM tool by returning ONE JSON object:
- Inspect real HTML of matching nodes:
  {"action": "inspect_html", "target": "index" | "chapter", "selector": "CSS selector", "limit": 2}
- Inspect embedded JSON (__NEXT_DATA__, JSON-LD, application/json, Inertia data-page):
  {"action": "inspect_embedded_json", "target": "index" | "chapter", "path": "optional.dot.path", "maxChars": 1800}
- Search links and buttons by text or URL substring:
  {"action": "search_links", "target": "index" | "chapter", "query": "latest", "limit": 15}
- Search ANY visible DOM text (non-link metadata labels like "Author", "Written by", "Status"):
  {"action": "search_dom_text", "target": "index" | "chapter", "query": "Author", "limit": 8}
- Probe a same-origin URL (HTML or JSON API endpoint):
  {"action": "probe_url", "url": "https://same-origin.example/chapter-622"}
- Dry-run your rule v2 on the live index & chapter DOM (supports css_links, url_template, nonlink_rows_with_seed, select_dropdown):
  {"action": "test_rule", "rule": { ...v2 rule fields... }}
- Approve a verified extraction during the Self-Review audit turn ONLY when the real sampled titles, metadata, and chapter opening/closing blocks are genuinely clean:
  {"action": "approve_rule", "resolvedSummary": "1 concise sentence of what worked/was fixed", "unresolvedNotes": "1 concise honest sentence of anything that could not be fixed, or empty string"}
- Self-Review quality standard (CRITICAL): When given a Self-Review snapshot of the REAL extracted output, inspect it like a human reader opening the finished EPUB. Look for ANY anomaly yourself:
  - Dirty UI noise, badges, view counts, or relative timestamps inside chapter titles (e.g. "Read 3w ago", "Leia 5 meses atrás", "3w ago", glued dates, CTA labels).
  - Missing or placeholder metadata (e.g. effectiveMetadata.author === "<unknown>" when the page header shows an author name, or missing synopsis).
  - Duplicate headings, site banners, or UI chrome inside sampleChapter.firstBlocks / sampleChapter.lastBlocks.
  If you spot ANY anomaly, fix it autonomously with titleExcludeSelector, titleStripRegex, authorSelector, synopsisSelector, excludeSelector, or stripPatterns (and test_rule if helpful). If everything is genuinely clean, respond with {"action": "approve_rule"}.
- Submit your final plan (either wrapped as {"action": "submit_rule", "plan": { ... }} OR directly as the flat JSON plan object):
  {
    "supported": boolean,
    "needsDedicatedParser": boolean,
    "unsupportedReason": string,
    "strategy": "css_links" | "nonlink_rows_with_seed" | "url_template" | "select_dropdown" | "next_crawl" | "same_origin_api" | "unsupported",
    "listSelector": string,
    "urlIncludeRegex": string,
    "urlExcludeRegex": string,
    "titleSelector": string,
    "titleExcludeSelector": string,
    "titleStripRegex": string,
    "chapterOrder": "auto" | "asc" | "desc",
    "bookTitleSelector": string,
    "authorSelector": string,
    "synopsisSelector": string,
    "chapterTitleSelector": string,
    "contentSelector": string,
    "excludeSelector": string,
    "nextSelector": string,
    "stripPatterns": string,
    "firstChapterUrl": string,
    "urlTemplate": string,
    "minChapter": number | null,
    "maxChapter": number | null,
    "requiresTabRender": boolean,
    "domSteps": array,
    "sameOriginApi": object | null,
    "explanation": string,
    "issueSummary": string,
    "resolvedSummary": string,
    "unresolvedNotes": string
  }
- Respond ONLY with a single JSON object (no prose outside JSON).
- If the site requires tools WebPullBook does not have, DO NOT invent broken selectors. Set "supported": false, "needsDedicatedParser": true, "strategy": "unsupported", explain why in "unsupportedReason" and "explanation", and write a concise technical "issueSummary" recommending the user report the site via GitHub Issues.`;

function normalizeAiPlan(raw) {
  const unwrapped =
    raw && typeof raw === 'object' && (raw.action === 'submit_rule' || raw.action === 'final')
      ? raw.plan || raw.rule || raw
      : raw;
  const src = unwrapped && typeof unwrapped === 'object' ? unwrapped : {};
  const validStrategies = new Set([
    'css_links',
    'nonlink_rows_with_seed',
    'url_template',
    'select_dropdown',
    'next_crawl',
    'same_origin_api',
    'unsupported'
  ]);
  const strategy = validStrategies.has(src.strategy)
    ? src.strategy
    : src.listSelector && !src.needsDedicatedParser && src.supported !== false
      ? 'css_links'
      : 'unsupported';
  const needsDedicatedParser = Boolean(src.needsDedicatedParser) || src.supported === false || strategy === 'unsupported';
  const order = ['auto', 'asc', 'desc'].includes(src.chapterOrder) ? src.chapterOrder : 'auto';
  return {
    supported: !needsDedicatedParser && src.supported !== false,
    needsDedicatedParser,
    unsupportedReason: normalizeSpaces(src.unsupportedReason || '').slice(0, 240),
    strategy: needsDedicatedParser ? 'unsupported' : strategy,
    listSelector: String(src.listSelector || '').trim().slice(0, 240),
    urlIncludeRegex: String(src.urlIncludeRegex || '').trim().slice(0, 240),
    urlExcludeRegex: String(src.urlExcludeRegex || '').trim().slice(0, 240),
    titleSelector: String(src.titleSelector || '').trim().slice(0, 240),
    titleExcludeSelector: String(src.titleExcludeSelector || '').trim().slice(0, 240),
    titleStripRegex: String(src.titleStripRegex || '').trim().slice(0, 240),
    chapterOrder: order,
    bookTitleSelector: String(src.bookTitleSelector || '').trim().slice(0, 240),
    authorSelector: String(src.authorSelector || '').trim().slice(0, 240),
    coverSelector: '',
    synopsisSelector: String(src.synopsisSelector || '').trim().slice(0, 240),
    chapterTitleSelector: String(src.chapterTitleSelector || '').trim().slice(0, 240),
    contentSelector: String(src.contentSelector || '').trim().slice(0, 240),
    excludeSelector: String(src.excludeSelector || '').trim().slice(0, 240),
    nextSelector: String(src.nextSelector || '').trim().slice(0, 240),
    stripPatterns: String(src.stripPatterns || '').trim().slice(0, 400),
    firstChapterUrl: String(src.firstChapterUrl || '').trim().slice(0, 300),
    urlTemplate: String(src.urlTemplate || '').trim().slice(0, 300),
    minChapter: Number.isFinite(Number(src.minChapter)) ? Math.trunc(Number(src.minChapter)) : null,
    maxChapter: Number.isFinite(Number(src.maxChapter)) ? Math.trunc(Number(src.maxChapter)) : null,
    requiresTabRender: Boolean(src.requiresTabRender),
    domSteps: normalizeDomSteps(src.domSteps),
    sameOriginApi: src.sameOriginApi && typeof src.sameOriginApi === 'object' ? normalizeSameOriginApiConfig(src.sameOriginApi) : null,
    explanation: normalizeSpaces(src.explanation || '').slice(0, 400),
    issueSummary: normalizeSpaces(src.issueSummary || '').slice(0, 400),
    resolvedSummary: normalizeSpaces(src.resolvedSummary || '').slice(0, 240),
    unresolvedNotes: normalizeSpaces(src.unresolvedNotes || '').slice(0, 240)
  };
}

function isActionNoisePathname(pathname) {
  return NON_CHAPTER_ACTION_PATH_RX.test(pathname || '') || NON_CHAPTER_FILE_EXT_RX.test(pathname || '');
}

function normalizeChaptersAscending(rawChapters) {
  if (!Array.isArray(rawChapters) || rawChapters.length <= 1) {
    return { chapters: rawChapters || [], reorderedToAscending: false };
  }
  const firstBefore = rawChapters[0]?.url || '';
  const ordered = ensureAscendingChapterOrder([...rawChapters], false);
  const reorderedToAscending = Boolean(firstBefore && ordered[0]?.url && ordered[0].url !== firstBefore);
  return { chapters: ordered, reorderedToAscending };
}

/**
 * Validates an AI-proposed extraction plan strictly against real DOM nodes before
 * presenting or applying any chapter list.
 */
export function validateAiExtractionPlan(
  rawPlan,
  { indexDoc, indexUrl, chapterDoc = null, chapterUrl = '', strictNoiseCheck = true }
) {
  const plan = normalizeAiPlan(rawPlan);
  const errors = [];
  let chapters = [];
  let contentChars = 0;
  let filteredNoiseCount = 0;
  let reorderedToAscending = false;

  let metadata = {};

  if (plan.contentSelector && indexDoc) {
    try {
      const targetDoc = chapterDoc || indexDoc;
      const nodes = targetDoc.querySelectorAll(plan.contentSelector);
      if (chapterDoc && nodes.length === 0) {
        errors.push(`contentSelector "${plan.contentSelector}" matched 0 elements on the sample chapter.`);
      } else if (chapterDoc) {
        const resolvedRoot = resolveCustomContentRoot(chapterDoc, plan.contentSelector);
        const baseline = computeBaselineChapterCoverage(chapterDoc, chapterUrl || indexUrl);
        const cov = measureContentRootCoverage(resolvedRoot, {
          chapterUrl: chapterUrl || indexUrl,
          excludeSelector: plan.excludeSelector,
          stripPatterns: plan.stripPatterns || ''
        });
        contentChars = cov.chars;
        const truncErr = checkContentCoverageError({
          selector: plan.contentSelector,
          chars: cov.chars,
          images: cov.images,
          baselineChars: baseline.chars
        });
        if (truncErr) errors.push(truncErr);
        if (
          cov.stripPreview &&
          cov.stripPreview.beforeChars >= 600 &&
          cov.stripPreview.afterChars < cov.stripPreview.beforeChars * 0.55
        ) {
          errors.push(
            `stripPatterns removed too much prose (${cov.stripPreview.strippedPct}% dropped: ${cov.stripPreview.beforeChars} -> ${cov.stripPreview.afterChars} chars). Anchor regexes to complete boilerplate lines only.`
          );
        }
      } else {
        contentChars = Array.from(nodes).reduce((sum, n) => sum + normalizeSpaces(n.textContent).length, 0);
      }
    } catch {
      errors.push(`Invalid CSS syntax in contentSelector: "${plan.contentSelector}"`);
    }
  } else if (chapterDoc) {
    contentChars = computeBaselineChapterCoverage(chapterDoc, chapterUrl || indexUrl).chars;
  }

  if (plan.excludeSelector && indexDoc) {
    try {
      indexDoc.querySelectorAll(plan.excludeSelector);
    } catch {
      errors.push(`Invalid CSS syntax in excludeSelector: "${plan.excludeSelector}"`);
    }
  }

  for (const [fieldName, rawPattern] of [
    ['urlIncludeRegex', plan.urlIncludeRegex],
    ['urlExcludeRegex', plan.urlExcludeRegex],
    ['titleStripRegex', plan.titleStripRegex]
  ]) {
    const rxErr = validateOptionalRegexSyntax(fieldName, rawPattern);
    if (rxErr) errors.push(rxErr);
  }

  for (const [fieldName, sel] of [
    ['titleSelector', plan.titleSelector],
    ['titleExcludeSelector', plan.titleExcludeSelector],
    ['bookTitleSelector', plan.bookTitleSelector],
    ['authorSelector', plan.authorSelector],
    ['synopsisSelector', plan.synopsisSelector],
    ['chapterTitleSelector', plan.chapterTitleSelector]
  ]) {
    if (!sel || !indexDoc) continue;
    try {
      const targetDoc = fieldName === 'chapterTitleSelector' && chapterDoc ? chapterDoc : indexDoc;
      targetDoc.querySelectorAll(sel);
    } catch {
      errors.push(`Invalid CSS syntax in ${fieldName}: "${sel}"`);
    }
  }

  if (indexDoc) {
    metadata = extractMetadataWithDeclarativeRule(indexDoc, indexUrl, { ...plan, coverSelector: '' });
  }

  if (plan.needsDedicatedParser || plan.strategy === 'unsupported') {
    return {
      valid: false,
      chapters: [],
      sampleTitles: [],
      sampleFirst: [],
      sampleLast: [],
      firstChapterTitle: '',
      lastChapterTitle: '',
      filteredNoiseCount: 0,
      reorderedToAscending: false,
      contentChars,
      errors: errors.length ? errors : [plan.unsupportedReason || 'Site unsupported by generic tools.'],
      plan
    };
  }

  let baseOrigin = '';
  try {
    baseOrigin = new URL(indexUrl).origin;
  } catch {
    errors.push('Invalid indexUrl.');
  }

  if (plan.strategy === 'css_links') {
    if (!plan.listSelector) {
      errors.push('css_links strategy requires a non-empty listSelector.');
    } else if (indexDoc) {
      let matchedEls = [];
      try {
        matchedEls = Array.from(indexDoc.querySelectorAll(plan.listSelector));
      } catch {
        errors.push(`Invalid CSS syntax in listSelector: "${plan.listSelector}"`);
      }
      if (errors.length === 0) {
        // Count raw secondary/empty links when no url regex explicitly excludes them
        const urlExcludeRx = compileOptionalRegex(plan.urlExcludeRegex);
        const urlIncludeRx = compileOptionalRegex(plan.urlIncludeRegex);
        const seenRaw = new Set();
        const normIndex = normalizeUrl(indexUrl);
        let rawMatchedLinks = 0;
        let unfilteredNoiseCount = 0;

        for (const el of matchedEls) {
          const anchors = el.matches?.('a[href], [data-href], [data-url]')
            ? [el]
            : Array.from(el.querySelectorAll?.('a[href], [data-href], [data-url]') || []);
          const a = anchors[0];
          if (!a) continue;
          const rawHref = a.getAttribute('href') || a.getAttribute('data-href') || a.getAttribute('data-url');
          const abs = resolveSafeHttpUrl(rawHref, indexUrl);
          if (!abs) continue;
          let parsedUrl;
          try {
            parsedUrl = new URL(abs);
            if (parsedUrl.origin !== baseOrigin || isTaxonomyUrl(parsedUrl)) continue;
          } catch {
            continue;
          }
          const norm = normalizeUrl(abs);
          if (!norm || norm === normIndex || seenRaw.has(norm)) continue;
          seenRaw.add(norm);
          rawMatchedLinks++;

          const excludedByRx =
            (urlExcludeRx && ((urlExcludeRx.lastIndex = 0), urlExcludeRx.test(norm))) ||
            (urlIncludeRx && ((urlIncludeRx.lastIndex = 0), !urlIncludeRx.test(norm)));
          if (excludedByRx) continue;

          const visibleText = normalizeSpaces(a.textContent || '');
          if (isActionNoisePathname(parsedUrl.pathname) || !visibleText) {
            unfilteredNoiseCount++;
          }
        }

        const decl = extractChaptersWithDeclarativeRule(indexDoc, indexUrl, {
          ...plan,
          sameOriginOnly: true
        });
        const cleanChapters = decl.chapters.filter((ch) => {
          try {
            return !isTaxonomyUrl(new URL(ch.url));
          } catch {
            return true;
          }
        });
        filteredNoiseCount = decl.filteredNoiseCount;

        const linksForCheck = cleanChapters.map((c) => ({ url: c.url, text: c.displayTitle }));
        if (
          strictNoiseCheck &&
          rawMatchedLinks >= 4 &&
          unfilteredNoiseCount >= 2 &&
          unfilteredNoiseCount / rawMatchedLinks >= 0.25
        ) {
          errors.push(
            `listSelector "${plan.listSelector}" matched ${unfilteredNoiseCount} secondary download/empty-icon link(s) alongside chapters; narrow the CSS selector (for example using > a:first-of-type) or set urlExcludeRegex.`
          );
        } else if (cleanChapters.length < 2) {
          errors.push(`listSelector "${plan.listSelector}" yielded only ${cleanChapters.length} valid chapter link(s).`);
        } else if (
          isMenuLikeLinkCluster(linksForCheck) ||
          isGenreOrTagCluster(linksForCheck) ||
          isRelatedSeriesCardCluster(linksForCheck, indexUrl)
        ) {
          errors.push(`listSelector "${plan.listSelector}" matched menu, genre badges, or related-series cards instead of chapters.`);
        } else {
          chapters = cleanChapters;
          reorderedToAscending = decl.reorderedToAscending;
        }
      }
    }
  } else if (plan.strategy === 'nonlink_rows_with_seed') {
    const safeSeed = resolveSafeHttpUrl(plan.firstChapterUrl, indexUrl);
    if (!safeSeed) {
      errors.push('nonlink_rows_with_seed requires a valid firstChapterUrl.');
    } else {
      const inferred = inferChaptersFromNonLinkRowsAndSeed(indexDoc, safeSeed);
      if (!inferred.found || inferred.chapters.length < 2) {
        errors.push(`Could not reconstruct chapters from non-link rows and seed URL (${inferred.strategy}).`);
      } else {
        const normalizedOrder = normalizeChaptersAscending(inferred.chapters);
        chapters = normalizedOrder.chapters;
        reorderedToAscending = normalizedOrder.reorderedToAscending;
        plan.firstChapterUrl = safeSeed;
      }
    }
  } else if (plan.strategy === 'url_template') {
    const tpl = plan.urlTemplate;
    const minN = plan.minChapter;
    const maxN = plan.maxChapter;
    const tokenCount = (tpl.match(/\{N\}/g) || []).length;
    if (tokenCount !== 1 || !Number.isInteger(minN) || !Number.isInteger(maxN) || maxN <= minN || maxN - minN + 1 > 2000) {
      errors.push('url_template requires a single {N} token and valid integer bounds (2..2000 chapters).');
    } else {
      const titleStripRx = compileOptionalRegex(plan.titleStripRegex);
      const existingByUrl = new Map();
      if (indexDoc?.querySelectorAll) {
        for (const a of indexDoc.querySelectorAll('a[href]')) {
          const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
          if (!abs) continue;
          const norm = normalizeUrl(abs);
          if (!norm) continue;
          const rawTxt = getSpacedTextContent(a);
          if (!rawTxt || CTA_CHAPTER_LABEL_RX.test(rawTxt)) continue;
          const cleaned = cleanAiChapterLabel(rawTxt, titleStripRx, norm);
          if (!cleaned || CTA_CHAPTER_LABEL_RX.test(cleaned)) continue;
          if (!existingByUrl.has(norm)) existingByUrl.set(norm, cleaned);
        }
      }
      const built = [];
      for (let n = minN; n <= maxN; n++) {
        const candidate = resolveSafeHttpUrl(tpl.replace('{N}', String(n)), indexUrl);
        if (!candidate) continue;
        try {
          if (new URL(candidate).origin !== baseOrigin) continue;
        } catch {
          continue;
        }
        const norm = normalizeUrl(candidate);
        const title = existingByUrl.get(norm) || `Capítulo ${n}`;
        built.push({
          url: norm,
          numText: String(n),
          titleText: title,
          dateText: '',
          displayTitle: title,
          volume: extractVolumeLabel('', title, norm),
          included: true
        });
      }
      if (built.length < 2) {
        errors.push('url_template produced fewer than 2 safe same-origin URLs.');
      } else {
        chapters = built;
      }
    }
  } else if (plan.strategy === 'select_dropdown') {
    const cands = extractSelectChapters(indexDoc, indexUrl);
    if (cands.length === 0) {
      errors.push('select_dropdown found no valid chapter <select> element.');
    } else {
      const normalizedOrder = normalizeChaptersAscending(cands[0].chapters);
      chapters = normalizedOrder.chapters;
      reorderedToAscending = normalizedOrder.reorderedToAscending;
    }
  } else if (plan.strategy === 'next_crawl') {
    const targetDoc = chapterDoc || indexDoc;
    const targetUrl = chapterUrl || resolveSafeHttpUrl(plan.firstChapterUrl, indexUrl) || indexUrl;
    const nextCand = targetDoc ? findNextChapterCandidate(targetDoc, targetUrl, baseOrigin, plan.nextSelector) : null;
    if (!nextCand) {
      errors.push('next_crawl could not verify a Next-chapter link using nextSelector.');
    } else {
      plan.nextSelector = nextCand.selector || plan.nextSelector;
      const startUrl = resolveSafeHttpUrl(plan.firstChapterUrl, indexUrl) || targetUrl;
      chapters = [
        {
          url: normalizeUrl(startUrl),
          numText: '1',
          titleText: 'Capítulo 1',
          dateText: '',
          displayTitle: 'Capítulo 1',
          volume: 'Volume 01',
          included: true
        }
      ];
    }
  }

  const sampleTitles = chapters.slice(0, 3).map((c) => c.displayTitle);
  const sampleFirst = chapters.slice(0, 2).map((c) => c.displayTitle);
  const sampleLast = chapters.length > 3 ? chapters.slice(-2).map((c) => c.displayTitle) : [];

  return {
    valid: errors.length === 0 && chapters.length >= 1,
    chapters,
    sampleTitles,
    sampleFirst,
    sampleLast,
    firstChapterTitle: chapters[0]?.displayTitle || '',
    lastChapterTitle: chapters.length > 1 ? chapters[chapters.length - 1]?.displayTitle || '' : '',
    filteredNoiseCount,
    reorderedToAscending,
    contentChars,
    metadata,
    errors,
    plan
  };
}

export function buildAiOutputAudit(
  validation,
  digest,
  { indexDoc = null, indexUrl = '', chapterDoc = null, chapterUrl = '', lastChapterDoc = null, lastChapterUrl = '' } = {}
) {
  const chapters = validation?.chapters || [];
  const plan = validation?.plan || {};
  const defects = [];
  const ctaHits = chapters
    .filter((c) => CTA_CHAPTER_LABEL_RX.test(normalizeSpaces(c?.displayTitle || '')))
    .slice(0, 3)
    .map((c) => c.displayTitle);
  if (ctaHits.length > 0) {
    defects.push(`CTA labels used as chapter titles (${ctaHits.join(', ')}).`);
  }
  const gluedDateHits = chapters
    .filter((c) => DATE_IN_TITLE_RX.test(String(c?.displayTitle || '')))
    .slice(0, 3)
    .map((c) => c.displayTitle);
  if (gluedDateHits.length > 0) {
    defects.push(`Dates remain inside chapter titles (${gluedDateHits.join(', ')}). Use titleExcludeSelector or titleStripRegex.`);
  }
  const gluedTitleHits = chapters
    .filter((c) => {
      const t = String(c?.displayTitle || '');
      return /\d+(?:Chapter|Cap[íi]tulo)\s*\d+/i.test(t) || /(?:Chapter|Cap[íi]tulo)\s*\d+[A-Za-zÀ-ÖØ-öø-ÿ]/i.test(t);
    })
    .slice(0, 3)
    .map((c) => c.displayTitle);
  if (gluedTitleHits.length > 0) {
    defects.push(`Glued or duplicated chapter numbers in titles (${gluedTitleHits.join(', ')}).`);
  }
  const hintTotal = Number(digest?.index?.paginationHints?.totalChapterCountHint || 0);
  if (hintTotal > chapters.length && chapters.length < 2000) {
    defects.push(`Partial chapter list: extracted ${chapters.length} chapters, but page indicates ${hintTotal} total. Consider url_template or embedded JSON.`);
  }

  let effectiveMetadata = null;
  if (indexDoc && indexUrl) {
    const defaultMeta = extractCommonMetadata(indexDoc, indexUrl);
    const ruleMeta = validation?.metadata || {};
    const syn = ruleMeta.synopsis || defaultMeta.synopsis || '';
    effectiveMetadata = {
      title: ruleMeta.title || defaultMeta.title || '',
      author: ruleMeta.author || defaultMeta.author || '<unknown>',
      synopsisChars: syn.length,
      synopsisExcerpt: syn.slice(0, 140)
    };
  }

  let sampleChapter = null;
  if (chapterDoc) {
    const normSampleUrl = chapterUrl ? normalizeUrl(chapterUrl) : '';
    const sampleChapterEntry =
      (normSampleUrl && chapters.find((c) => c?.url && normalizeUrl(c.url) === normSampleUrl)) ||
      chapters[0] ||
      { url: chapterUrl };
    const chRes = extractChapterWithDeclarativeRule(chapterDoc, sampleChapterEntry, plan);
    const previewRoot =
      chRes.contentRoot || (!String(plan.contentSelector || '').trim() ? findSmartContentRoot(chapterDoc) : null);
    if (previewRoot) {
      const baseline = computeBaselineChapterCoverage(chapterDoc, chapterUrl || indexUrl);
      const cov = measureContentRootCoverage(previewRoot, {
        chapterUrl: chapterUrl || indexUrl,
        excludeSelector: plan.excludeSelector,
        chapterTitle: chRes.chapterTitle || '',
        stripPatterns: plan.stripPatterns || ''
      });
      sampleChapter = {
        chapterTitle: chRes.chapterTitle || '',
        chars: cov.chars,
        baselineChars: baseline.chars,
        images: cov.images,
        firstBlocks: cov.firstBlocks,
        lastBlocks: cov.lastBlocks
      };
    }
  }

  let sampleLastChapter = null;
  if (lastChapterDoc && lastChapterDoc !== chapterDoc) {
    const normLastUrl = lastChapterUrl ? normalizeUrl(lastChapterUrl) : '';
    const lastEntry =
      (normLastUrl && chapters.find((c) => c?.url && normalizeUrl(c.url) === normLastUrl)) ||
      chapters[chapters.length - 1] ||
      { url: lastChapterUrl };
    const lastChRes = extractChapterWithDeclarativeRule(lastChapterDoc, lastEntry, plan);
    const lastRoot =
      lastChRes.contentRoot || (!String(plan.contentSelector || '').trim() ? findSmartContentRoot(lastChapterDoc) : null);
    if (lastRoot) {
      const lastBaseline = computeBaselineChapterCoverage(lastChapterDoc, lastChapterUrl || indexUrl);
      const lastCov = measureContentRootCoverage(lastRoot, {
        chapterUrl: lastChapterUrl || indexUrl,
        excludeSelector: plan.excludeSelector,
        chapterTitle: lastChRes.chapterTitle || '',
        stripPatterns: plan.stripPatterns || ''
      });
      sampleLastChapter = {
        chapterTitle: lastChRes.chapterTitle || '',
        chars: lastCov.chars,
        baselineChars: lastBaseline.chars,
        images: lastCov.images,
        firstBlocks: lastCov.firstBlocks,
        lastBlocks: lastCov.lastBlocks
      };
    }
  }

  const midIdx = chapters.length > 6 ? Math.floor(chapters.length / 2) : -1;
  return {
    chapterCount: chapters.length,
    defects,
    effectiveMetadata,
    sampleFirst: chapters.slice(0, 5).map((c) => c.displayTitle),
    sampleMid: midIdx >= 0 ? chapters.slice(midIdx - 1, midIdx + 2).map((c) => c.displayTitle) : [],
    sampleLast: chapters.length > 5 ? chapters.slice(-5).map((c) => c.displayTitle) : [],
    sampleChapter,
    ...(sampleLastChapter ? { sampleLastChapter } : {})
  };
}

/**
 * Runs an optional agentic DOM-inspection + local rule-testing loop (max 6 steps)
 * with automatic Self-Review audit of the real extracted output.
 */
export async function analyzePageWithAi({
  provider = 'gemini',
  apiKey = '',
  baseUrl = '',
  model = '',
  indexDoc,
  indexUrl,
  chapterDoc = null,
  chapterUrl = '',
  lastChapterDoc = null,
  lastChapterUrl = '',
  userHint = '',
  existingExtraction = null,
  previousPlan = null,
  chatHistory = [],
  depthMode = 'eco',
  maxSteps,
  alwaysSelfReview = false,
  timeoutMs,
  onProgress = null,
  onLog = null,
  probeUrlImpl = null,
  signal,
  fetchImpl = globalThis.fetch
}) {
  const effectiveDepth = depthMode === 'deep' ? 'deep' : 'eco';
  const probeBudget = { used: 0, max: effectiveDepth === 'deep' ? 5 : 3 };
  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl,
    chapterDoc,
    chapterUrl,
    userHint,
    existingExtraction,
    depthMode: effectiveDepth
  });
  const digestBytes = JSON.stringify(digest).length;
  onLog?.(
    `[AI] Digest: ~${(digestBytes / 1024).toFixed(1)} KB (${digest.index.linkClusters.length} cluster(s), cap. amostra: ${chapterDoc ? 'sim' : 'não'}) | modo=${effectiveDepth} | provedor=${provider} | modelo=${model || 'default'}`,
    'debug'
  );

  const defaultMaxSteps = effectiveDepth === 'deep' ? 9 : 6;
  const maxLoopSteps = Math.max(1, Math.min(10, Number(maxSteps) || defaultMaxSteps));
  const initialParts = ['Analyze this WebPullBook page digest and either call a read-only tool (inspect_html / inspect_embedded_json / search_links / search_dom_text / probe_url / test_rule) or return the final JSON extraction rule:'];
  if (Array.isArray(chatHistory) && chatHistory.length > 0) {
    const trimmedHistory = chatHistory
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'User' : 'AI'}: ${normalizeSpaces(m.content).slice(0, 320)}`);
    if (trimmedHistory.length > 0) {
      initialParts.push(`Prior conversation context:\n${trimmedHistory.join('\n')}`);
    }
  }
  if (previousPlan && typeof previousPlan === 'object') {
    initialParts.push(`Previous plan to refine:\n${JSON.stringify(previousPlan)}`);
  }
  initialParts.push(`Page digest:\n${JSON.stringify(digest)}`);
  const initialPrompt = initialParts.join('\n');

  const messages = [{ role: 'user', content: initialPrompt }];
  const toolTrace = [];
  let validation = null;
  let lastValidValidation = null;
  let lastTestedValidValidation = null;
  let lastTestedRuleKey = '';
  let retried = false;
  let selfReviewed = false;
  let stepsUsed = 0;
  let fallbackModelUsed = '';

  const buildRuleKey = (p) =>
    JSON.stringify({
      strategy: p?.strategy || '',
      listSelector: p?.listSelector || '',
      urlIncludeRegex: p?.urlIncludeRegex || '',
      urlExcludeRegex: p?.urlExcludeRegex || '',
      titleSelector: p?.titleSelector || '',
      titleExcludeSelector: p?.titleExcludeSelector || '',
      titleStripRegex: p?.titleStripRegex || '',
      authorSelector: p?.authorSelector || '',
      contentSelector: p?.contentSelector || '',
      excludeSelector: p?.excludeSelector || '',
      stripPatterns: p?.stripPatterns || '',
      urlTemplate: p?.urlTemplate || '',
      minChapter: p?.minChapter ?? null,
      maxChapter: p?.maxChapter ?? null
    });

  for (let step = 1; step <= maxLoopSteps; step++) {
    stepsUsed = step;
    onProgress?.({ step, maxSteps: maxLoopSteps, action: step === 1 ? 'analyze' : 'iterate', detail: '' });

    const useDirectSingleTurnRetry =
      retried && toolTrace.length === 0 && messages.length === 1 && messages[0].role === 'user';

    const stepStart = Date.now();
    const raw = await callAiProvider({
      provider,
      apiKey,
      baseUrl,
      model,
      systemPrompt: AI_CAPABILITY_SYSTEM_PROMPT,
      ...(useDirectSingleTurnRetry
        ? { userPrompt: messages[0].content }
        : { userPrompt: initialPrompt, messages }),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      allowModelFallback: true,
      onLog,
      signal,
      fetchImpl
    });
    if (raw?._fallbackModelUsed) {
      fallbackModelUsed = raw._fallbackModelUsed;
    }

    const action = String(raw?.action || '').trim();
    onLog?.(
      `[AI] Etapa ${step}/${maxLoopSteps}: resposta em ${Date.now() - stepStart}ms (${action || raw?.strategy || 'plan'})`,
      'debug'
    );
    if (action === 'approve_rule' || action === 'approve') {
      const approved = lastValidValidation || lastTestedValidValidation;
      if (approved) {
        validation = approved;
        if (raw?.resolvedSummary) {
          validation.plan.resolvedSummary = normalizeSpaces(raw.resolvedSummary).slice(0, 240);
        }
        if (raw?.unresolvedNotes) {
          validation.plan.unresolvedNotes = normalizeSpaces(raw.unresolvedNotes).slice(0, 240);
        }
        onLog?.('[AI] Self-Review aprovou a regra validada sem alterações adicionais.', 'debug');
        break;
      }
      if (step < maxLoopSteps) {
        messages.push({ role: 'assistant', content: JSON.stringify(raw) });
        messages.push({
          role: 'user',
          content:
            'No validated rule exists yet to approve. Call test_rule or return your final JSON extraction rule ({"action":"submit_rule","plan":{...}}).'
        });
        continue;
      }
    }
    if (
      action === 'inspect_html' ||
      action === 'inspect_embedded_json' ||
      action === 'search_links' ||
      action === 'search_dom_text' ||
      action === 'probe_url' ||
      action === 'test_rule'
    ) {
      const toolOut = await executeAiToolCall(raw, {
        indexDoc,
        indexUrl,
        chapterDoc,
        chapterUrl,
        probeUrlImpl,
        probeBudget,
        fetchImpl
      });
      toolTrace.push({ step, action, ok: Boolean(toolOut.ok) });
      if (action === 'test_rule' && toolOut.ok) {
        const testedRule = raw?.rule && typeof raw.rule === 'object' ? raw.rule : raw;
        const candidatePlan =
          testedRule && typeof testedRule === 'object'
            ? {
                supported: true,
                needsDedicatedParser: false,
                strategy: testedRule.strategy || (testedRule.listSelector ? 'css_links' : 'unsupported'),
                ...testedRule
              }
            : null;
        if (candidatePlan) {
          const testedVal = validateAiExtractionPlan(candidatePlan, {
            indexDoc,
            indexUrl,
            chapterDoc,
            chapterUrl,
            strictNoiseCheck: false
          });
          if (testedVal.valid && !testedVal.plan.needsDedicatedParser) {
            lastTestedValidValidation = testedVal;
            lastTestedRuleKey = buildRuleKey(testedVal.plan);
          }
        }
      }
      let detail = '';
      if (action === 'inspect_html') {
        detail = raw?.selector || raw?.args?.selector || '';
        onLog?.(`[AI] Tool inspect_html("${detail}") -> ${toolOut.matchCount || 0} nó(s)`, 'debug');
      } else if (action === 'inspect_embedded_json') {
        detail = raw?.path || raw?.args?.path || 'inventory';
        onLog?.(`[AI] Tool inspect_embedded_json("${detail}") -> ok=${Boolean(toolOut.ok)}`, 'debug');
      } else if (action === 'search_links') {
        detail = raw?.query || raw?.args?.query || '';
        onLog?.(`[AI] Tool search_links("${detail}") -> ${toolOut.matchCount || 0} link(s)`, 'debug');
      } else if (action === 'search_dom_text') {
        detail = raw?.query || raw?.args?.query || '';
        onLog?.(`[AI] Tool search_dom_text("${detail}") -> ${toolOut.matchCount || 0} nó(s)`, 'debug');
      } else if (action === 'probe_url') {
        detail = raw?.url || raw?.args?.url || '';
        onLog?.(`[AI] Tool probe_url("${detail}") -> HTTP ${toolOut.status || 'err'}`, 'debug');
      } else {
        detail = `${toolOut.chapterCount || 0}`;
        const suspCount = toolOut.suspiciousTitles?.count || 0;
        onLog?.(
          `[AI] Tool test_rule -> ${toolOut.chapterCount || 0} cap(s), ${toolOut.filteredNoiseCount || 0} ruído, ${suspCount} data(s) no título`,
          'debug'
        );
      }
      onProgress?.({
        step,
        maxSteps: maxLoopSteps,
        action,
        detail
      });

      messages.push({ role: 'assistant', content: JSON.stringify(raw) });
      const isFinalTurn = step + 1 >= maxLoopSteps;
      messages.push({
        role: 'user',
        content: [
          `Tool "${action}" result:\n${JSON.stringify(toolOut)}`,
          isFinalTurn
            ? 'This is the final step: return your final extraction rule now ({"action":"submit_rule","plan":{...}} or flat JSON).'
            : 'Call another tool if needed (e.g. test_rule after adjusting selectors/regexes) or submit your final rule.'
        ].join('\n')
      });
      continue;
    }

    const effectiveRaw =
      raw && typeof raw === 'object' && (raw.action === 'submit_rule' || raw.action === 'final')
        ? raw.plan || raw.rule || raw
        : raw;

    if (effectiveRaw && typeof effectiveRaw === 'object' && effectiveRaw.strategy === 'same_origin_api' && effectiveRaw.sameOriginApi) {
      const apiRes = await extractChaptersFromSameOriginApi(effectiveRaw.sameOriginApi, indexUrl, { fetchImpl, signal });
      validation = validateAiExtractionPlan(
        { ...effectiveRaw, sameOriginApi: normalizeSameOriginApiConfig(effectiveRaw.sameOriginApi, indexUrl) },
        { indexDoc, indexUrl, chapterDoc, chapterUrl, strictNoiseCheck: !retried }
      );
      if (apiRes.error) {
        validation.errors = [apiRes.error];
        validation.valid = false;
      } else if (apiRes.chapters.length >= 2) {
        validation.chapters = apiRes.chapters;
        validation.sampleTitles = apiRes.chapters.slice(0, 3).map((c) => c.displayTitle);
        validation.sampleFirst = apiRes.chapters.slice(0, 2).map((c) => c.displayTitle);
        validation.sampleLast = apiRes.chapters.length > 3 ? apiRes.chapters.slice(-2).map((c) => c.displayTitle) : [];
        validation.firstChapterTitle = apiRes.chapters[0]?.displayTitle || '';
        validation.lastChapterTitle = apiRes.chapters[apiRes.chapters.length - 1]?.displayTitle || '';
        validation.errors = [];
        validation.valid = true;
      } else {
        validation.errors = [`same_origin_api yielded only ${apiRes.chapters.length} chapter(s).`];
        validation.valid = false;
      }
    } else {
      validation = validateAiExtractionPlan(raw, {
        indexDoc,
        indexUrl,
        chapterDoc,
        chapterUrl,
        strictNoiseCheck: !retried
      });
    }

    if (validation.valid && !validation.plan.needsDedicatedParser) {
      lastValidValidation = validation;
    }

    if (validation.valid || validation.plan.needsDedicatedParser || step >= maxLoopSteps) {
      if (validation.valid && !validation.plan.needsDedicatedParser && !selfReviewed && step < maxLoopSteps) {
        const audit = buildAiOutputAudit(validation, digest, {
          indexDoc,
          indexUrl,
          chapterDoc,
          chapterUrl,
          lastChapterDoc,
          lastChapterUrl
        });
        const alreadyTestedSameRule =
          effectiveDepth !== 'deep' &&
          audit.defects.length === 0 &&
          lastTestedRuleKey &&
          buildRuleKey(validation.plan) === lastTestedRuleKey;
        if ((audit.defects.length > 0 || alwaysSelfReview) && !alreadyTestedSameRule) {
          selfReviewed = true;
          onLog?.(
            audit.defects.length > 0
              ? `[AI] Self-Review detectou ${audit.defects.length} problema(s) na saída final; refinando...`
              : '[AI] Self-Review: enviando amostra real da saída extraída para auditoria autônoma da IA...',
            'debug'
          );
          onProgress?.({ step, maxSteps: maxLoopSteps, action: 'self_review', detail: `${audit.defects.length}` });
          messages.push({ role: 'assistant', content: JSON.stringify(raw) });
          const snapshot = {
            chapterCount: audit.chapterCount,
            ...(audit.effectiveMetadata ? { effectiveMetadata: audit.effectiveMetadata } : {}),
            sampleFirst: audit.sampleFirst,
            ...(audit.sampleMid.length > 0 ? { sampleMid: audit.sampleMid } : {}),
            ...(audit.sampleLast.length > 0 ? { sampleLast: audit.sampleLast } : {}),
            ...(audit.sampleChapter ? { sampleChapter: audit.sampleChapter } : {}),
            ...(audit.sampleLastChapter ? { sampleLastChapter: audit.sampleLastChapter } : {}),
            ...(audit.defects.length > 0 ? { detectedHints: audit.defects } : {})
          };
          messages.push({
            role: 'user',
            content: [
              'Self-Review of your REAL extracted output (inspect it like a human reader opening the final EPUB):',
              ...(audit.defects.length > 0 ? audit.defects.map((d) => `- Hint: ${d}`) : []),
              JSON.stringify(snapshot),
              'Audit the sampled titles, effectiveMetadata (check if author is "<unknown>" when the page header shows an author name), and sampleChapter firstBlocks/lastBlocks for ANY UI noise, relative timestamps (e.g. "Read 3w ago", "5 meses atrás"), badges, duplicate headings, or chrome.',
              'If everything is genuinely clean, reply {"action":"approve_rule"}.',
              'If ANY anomaly exists, call a read-only tool (inspect_html / test_rule) or return a refined final JSON rule fixing it (e.g. titleExcludeSelector, titleStripRegex, authorSelector, synopsisSelector, excludeSelector, stripPatterns, or url_template).'
            ].join('\n')
          });
          continue;
        }
      }
      if (!validation.valid && !validation.plan.needsDedicatedParser && lastValidValidation) {
        onLog?.('[AI] Refinamento da revisão falhou na validação local; mantendo a última regra válida.', 'warn');
        validation = lastValidValidation;
      }
      break;
    }

    retried = true;
    const retryPrompt = [
      'Your previous JSON plan failed local DOM validation in WebPullBook with these errors:',
      ...validation.errors.map((e) => `- ${e}`),
      'Either return a corrected JSON plan matching ONLY clean primary reading chapter elements present in the digest (consider narrow listSelector, urlExcludeRegex, or titleExcludeSelector), or set supported:false, needsDedicatedParser:true, strategy:"unsupported" with issueSummary.',
      `Original digest:\n${JSON.stringify(digest)}`
    ].join('\n');

    if (toolTrace.length === 0) {
      // Preserve single-retry message contract expected by existing direct-plan callers/tests
      messages.splice(0, messages.length, { role: 'user', content: retryPrompt });
    } else {
      messages.push({ role: 'assistant', content: JSON.stringify(raw) });
      messages.push({ role: 'user', content: retryPrompt });
    }
  }

  if (!validation) {
    validation = validateAiExtractionPlan(
      {
        supported: false,
        needsDedicatedParser: true,
        strategy: 'unsupported',
        unsupportedReason: 'AI step limit reached without submitting a final extraction plan.'
      },
      { indexDoc, indexUrl, chapterDoc, chapterUrl, strictNoiseCheck: false }
    );
  }

  const recommendReport = validation.plan.needsDedicatedParser || !validation.valid;
  return {
    ok: validation.valid && !recommendReport,
    recommendReport,
    digest,
    plan: validation.plan,
    validation,
    retried,
    stepsUsed,
    toolTrace,
    ...(fallbackModelUsed ? { fallbackModelUsed } : {})
  };
}
