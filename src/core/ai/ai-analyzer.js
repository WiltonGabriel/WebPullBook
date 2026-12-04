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
  computeUrlTemplate,
  extractSelectChapters,
  findNextChapterCandidate,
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

export { buildAiDomDigest } from './ai-digest.js';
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
Additionally, for chapter reading pages, WebPullBook supports CSS selectors "contentSelector" (prose/image root) and "excludeSelector" (ads/notes to strip), plus "requiresTabRender": true when JavaScript must execute in a tab first.

WebPullBook CANNOT handle automatically:
- Interactive JS-only buttons with unpredictable/random UUID/slug URLs and no "Start Reading" or URL pattern.
- Chapters encrypted via DRM, rendered only inside <canvas>, or blocked behind logins/paywalls.
- Paginated internal GraphQL/REST APIs requiring proprietary tokens or multi-click infinite scroll without predictable chapter URLs.

Selector precision rules (CRITICAL):
- Target ONLY the primary chapter reading links. NEVER include secondary download/export/action/icon links such as /pdf/, /epub/, /download/, /print/, comment links, or empty-text icon <a> tags inside list rows.
- Inspect linkClusters metadata carefully: check "multiLinkRows", "emptyTextCount", "actionLinkCount", "distinctTemplates", "primaryLinkSelectorHint", "samples" (top of DOM), and "sampleLast" (bottom of DOM).
- When each row contains multiple <a> elements (for example chapter link + PDF download icon), write a narrow "listSelector" such as "... li > a:first-of-type", a specific anchor class, or ":not([href*=\"/pdf\"])" rather than a broad container "ul a[href]".
- Chapter order: WebPullBook automatically normalizes chapter lists into ascending reading order (Chapter 1 first); focus on choosing the cleanest chapter-only "listSelector" and "contentSelector".
- If "existingExtraction.isDedicatedParser" is true in the digest, a native adapter is already active; do not propose a noisier or broader selector than what already works.

Response rules:
- Respond ONLY with a single JSON object (no prose outside JSON).
- Use the exact fields:
  {
    "supported": boolean,
    "needsDedicatedParser": boolean,
    "unsupportedReason": string,
    "strategy": "css_links" | "nonlink_rows_with_seed" | "url_template" | "select_dropdown" | "next_crawl" | "unsupported",
    "listSelector": string,
    "contentSelector": string,
    "excludeSelector": string,
    "nextSelector": string,
    "firstChapterUrl": string,
    "urlTemplate": string,
    "minChapter": number | null,
    "maxChapter": number | null,
    "requiresTabRender": boolean,
    "explanation": string,
    "issueSummary": string
  }
- If the site requires tools WebPullBook does not have, DO NOT invent broken selectors. Set "supported": false, "needsDedicatedParser": true, "strategy": "unsupported", explain why in "unsupportedReason" and "explanation", and write a concise technical "issueSummary" recommending the user report the site via GitHub Issues.`;

function normalizeAiPlan(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validStrategies = new Set([
    'css_links',
    'nonlink_rows_with_seed',
    'url_template',
    'select_dropdown',
    'next_crawl',
    'unsupported'
  ]);
  const strategy = validStrategies.has(src.strategy) ? src.strategy : 'unsupported';
  const needsDedicatedParser = Boolean(src.needsDedicatedParser) || src.supported === false || strategy === 'unsupported';
  return {
    supported: !needsDedicatedParser && src.supported !== false,
    needsDedicatedParser,
    unsupportedReason: normalizeSpaces(src.unsupportedReason || '').slice(0, 240),
    strategy: needsDedicatedParser ? 'unsupported' : strategy,
    listSelector: String(src.listSelector || '').trim().slice(0, 240),
    contentSelector: String(src.contentSelector || '').trim().slice(0, 240),
    excludeSelector: String(src.excludeSelector || '').trim().slice(0, 240),
    nextSelector: String(src.nextSelector || '').trim().slice(0, 240),
    firstChapterUrl: String(src.firstChapterUrl || '').trim().slice(0, 300),
    urlTemplate: String(src.urlTemplate || '').trim().slice(0, 300),
    minChapter: Number.isFinite(Number(src.minChapter)) ? Math.trunc(Number(src.minChapter)) : null,
    maxChapter: Number.isFinite(Number(src.maxChapter)) ? Math.trunc(Number(src.maxChapter)) : null,
    requiresTabRender: Boolean(src.requiresTabRender),
    explanation: normalizeSpaces(src.explanation || '').slice(0, 400),
    issueSummary: normalizeSpaces(src.issueSummary || '').slice(0, 400)
  };
}

function isActionNoisePathname(pathname) {
  return NON_CHAPTER_ACTION_PATH_RX.test(pathname || '') || NON_CHAPTER_FILE_EXT_RX.test(pathname || '');
}

function filterDominantTemplateSubActions(links) {
  if (links.length < 4) return { kept: links, droppedCount: 0 };
  const byTpl = new Map();
  for (const link of links) {
    const tpl = computeUrlTemplate(link.url)?.template || '';
    if (!tpl) continue;
    if (!byTpl.has(tpl)) byTpl.set(tpl, []);
    byTpl.get(tpl).push(link);
  }
  if (byTpl.size < 2) return { kept: links, droppedCount: 0 };

  const ranked = Array.from(byTpl.entries()).sort((a, b) => b[1].length - a[1].length);
  const [domTpl, domLinks] = ranked[0];
  if (domLinks.length < 2 || domLinks.length / links.length < 0.4) {
    return { kept: links, droppedCount: 0 };
  }

  const domUrls = new Set(domLinks.map((l) => l.url.replace(/\/+$/, '')));
  const isChildAction = (url) => {
    const clean = url.replace(/\/+$/, '');
    for (const parent of domUrls) {
      if (clean.length > parent.length && clean.startsWith(`${parent}/`)) {
        return true;
      }
    }
    return false;
  };

  let droppedCount = 0;
  const kept = links.filter((link) => {
    const tpl = computeUrlTemplate(link.url)?.template || '';
    if (tpl === domTpl) return true;
    if (isChildAction(link.url)) {
      droppedCount++;
      return false;
    }
    return true;
  });
  return { kept: kept.length >= 2 ? kept : links, droppedCount: kept.length >= 2 ? droppedCount : 0 };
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

  if (plan.contentSelector && indexDoc) {
    try {
      const targetDoc = chapterDoc || indexDoc;
      const nodes = targetDoc.querySelectorAll(plan.contentSelector);
      if (chapterDoc && nodes.length === 0) {
        errors.push(`contentSelector "${plan.contentSelector}" matched 0 elements on the sample chapter.`);
      } else {
        contentChars = Array.from(nodes).reduce((sum, n) => sum + normalizeSpaces(n.textContent).length, 0);
      }
    } catch {
      errors.push(`Invalid CSS syntax in contentSelector: "${plan.contentSelector}"`);
    }
  }

  if (plan.excludeSelector && indexDoc) {
    try {
      indexDoc.querySelectorAll(plan.excludeSelector);
    } catch {
      errors.push(`Invalid CSS syntax in excludeSelector: "${plan.excludeSelector}"`);
    }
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
        const seen = new Set();
        const candidateLinks = [];
        const normIndex = normalizeUrl(indexUrl);
        let actionNoiseCount = 0;
        let rawMatchedLinks = 0;

        for (const el of matchedEls) {
          const anchor = el.matches?.('a[href], [data-href], [data-url]')
            ? el
            : el.querySelector?.('a[href], [data-href], [data-url]');
          if (!anchor) continue;
          const rawHref = anchor.getAttribute('href') || anchor.getAttribute('data-href') || anchor.getAttribute('data-url');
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
          if (!norm || norm === normIndex || seen.has(norm)) continue;
          seen.add(norm);
          rawMatchedLinks++;

          if (isActionNoisePathname(parsedUrl.pathname)) {
            actionNoiseCount++;
            filteredNoiseCount++;
            continue;
          }

          const visibleText = normalizeSpaces(anchor.textContent || '');
          const labelAttr = normalizeSpaces(anchor.getAttribute?.('aria-label') || anchor.getAttribute?.('title') || '');
          candidateLinks.push({
            url: norm,
            text: visibleText || labelAttr || norm,
            hasVisibleText: visibleText.length > 0,
            el: anchor
          });
        }

        const titledLinks = candidateLinks.filter((l) => l.hasVisibleText);
        let emptyTextCount = 0;
        let links = candidateLinks;
        if (titledLinks.length >= 2 && titledLinks.length < candidateLinks.length) {
          emptyTextCount = candidateLinks.length - titledLinks.length;
          filteredNoiseCount += emptyTextCount;
          links = titledLinks;
        }

        const tplClean = filterDominantTemplateSubActions(links);
        links = tplClean.kept;
        filteredNoiseCount += tplClean.droppedCount;
        actionNoiseCount += tplClean.droppedCount;

        const totalNoise = actionNoiseCount + emptyTextCount;
        if (strictNoiseCheck && rawMatchedLinks >= 4 && totalNoise >= 2 && totalNoise / rawMatchedLinks >= 0.25) {
          errors.push(
            `listSelector "${plan.listSelector}" matched ${totalNoise} secondary download/empty-icon link(s) alongside chapters; narrow the CSS selector (for example using > a:first-of-type or excluding /pdf/) to match only reading chapter links.`
          );
        } else if (links.length < 2) {
          errors.push(`listSelector "${plan.listSelector}" yielded only ${links.length} valid chapter link(s).`);
        } else if (
          isMenuLikeLinkCluster(links) ||
          isGenreOrTagCluster(links) ||
          isRelatedSeriesCardCluster(links, indexUrl)
        ) {
          errors.push(`listSelector "${plan.listSelector}" matched menu, genre badges, or related-series cards instead of chapters.`);
        } else {
          const built = links.map((l) => ({
            url: l.url,
            numText: '',
            titleText: l.text,
            dateText: '',
            displayTitle: l.text,
            volume: extractVolumeLabel('', l.text, l.url),
            included: true
          }));
          const normalizedOrder = normalizeChaptersAscending(built);
          chapters = normalizedOrder.chapters;
          reorderedToAscending = normalizedOrder.reorderedToAscending;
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
      const built = [];
      for (let n = minN; n <= maxN; n++) {
        const candidate = resolveSafeHttpUrl(tpl.replace('{N}', String(n)), indexUrl);
        if (!candidate) continue;
        try {
          if (new URL(candidate).origin !== baseOrigin) continue;
        } catch {
          continue;
        }
        const title = `Capítulo ${n}`;
        built.push({
          url: normalizeUrl(candidate),
          numText: String(n),
          titleText: title,
          dateText: '',
          displayTitle: title,
          volume: extractVolumeLabel('', title, candidate),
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
    errors,
    plan
  };
}

/**
 * Sends a compact DOM digest to the configured AI provider, validates suggested
 * selectors against the live DOM, performs at most 1 self-correction retry on error,
 * and recommends GitHub issue reporting if WebPullBook lacks support for the site.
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
  userHint = '',
  existingExtraction = null,
  signal,
  fetchImpl = globalThis.fetch
}) {
  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl,
    chapterDoc,
    chapterUrl,
    userHint,
    existingExtraction
  });
  const initialPrompt = `Analyze this WebPullBook page digest and return only the JSON plan:\n${JSON.stringify(digest)}`;

  const firstRaw = await callAiProvider({
    provider,
    apiKey,
    baseUrl,
    model,
    systemPrompt: AI_CAPABILITY_SYSTEM_PROMPT,
    userPrompt: initialPrompt,
    signal,
    fetchImpl
  });

  let validation = validateAiExtractionPlan(firstRaw, {
    indexDoc,
    indexUrl,
    chapterDoc,
    chapterUrl,
    strictNoiseCheck: true
  });
  let retried = false;

  if (!validation.valid && !validation.plan.needsDedicatedParser) {
    retried = true;
    const retryPrompt = [
      'Your previous JSON plan failed local DOM validation in WebPullBook with these errors:',
      ...validation.errors.map((e) => `- ${e}`),
      'Either return a corrected JSON plan matching ONLY clean primary reading chapter elements present in the digest, or set supported:false, needsDedicatedParser:true, strategy:"unsupported" with issueSummary.',
      `Original digest:\n${JSON.stringify(digest)}`
    ].join('\n');

    const secondRaw = await callAiProvider({
      provider,
      apiKey,
      baseUrl,
      model,
      systemPrompt: AI_CAPABILITY_SYSTEM_PROMPT,
      userPrompt: retryPrompt,
      signal,
      fetchImpl
    });
    validation = validateAiExtractionPlan(secondRaw, {
      indexDoc,
      indexUrl,
      chapterDoc,
      chapterUrl,
      strictNoiseCheck: false
    });
  }

  const recommendReport = validation.plan.needsDedicatedParser || !validation.valid;
  return {
    ok: validation.valid && !recommendReport,
    recommendReport,
    digest,
    plan: validation.plan,
    validation,
    retried
  };
}
