import { buildReadableSelector } from './selector-utils.js';
import {
  detectNonLinkChapterRows,
  extractSelectChapters,
  findNextChapterCandidate,
  findSmartContentRoot,
  inferChaptersFromNonLinkRowsAndSeed,
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isRelatedOrRecommendedContainer,
  isRelatedSeriesCardCluster,
  isTaxonomyUrl
} from './smart-extractor.js';
import { extractVolumeLabel, normalizeSpaces, normalizeUrl, resolveSafeHttpUrl } from './text-utils.js';

export const AI_PROVIDERS = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.6-flash',
    requiresKey: true,
    isLocal: false
  },
  openai: {
    id: 'openai',
    label: 'OpenAI / ChatGPT',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    isLocal: false
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (Local)',
    defaultBaseUrl: 'http://localhost:11434',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
    isLocal: true
  },
  'local-openai': {
    id: 'local-openai',
    label: 'LM Studio / Local OpenAI',
    defaultBaseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    isLocal: true
  }
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DEFAULT_AI_TIMEOUT_MS = 30000;

export const AI_CAPABILITY_SYSTEM_PROMPT = `You are a technical DOM structure analyzer for WebPullBook, a local browser Web-to-EPUB extension.

WebPullBook CAN execute ONLY these extraction mechanisms:
1. "css_links": A CSS selector matching chapter <a> links (or [data-href]/[data-url]) on the index page (at least 2 same-origin URLs).
2. "nonlink_rows_with_seed": Non-link chapter rows in the DOM (buttons/divs like "CAP. 1", "CAP. 2") combined with a concrete "firstChapterUrl" (containing a numeric token or from a "Start Reading" link) so WebPullBook infers all chapter URLs.
3. "url_template": A URL pattern on the index origin containing "{N}" plus integer "minChapter" and "maxChapter" (2..2000 chapters).
4. "select_dropdown": A <select> dropdown with <option value="..."> URLs.
5. "next_crawl": Sequential crawling from "firstChapterUrl" using a CSS selector or standard link for the "Next Chapter" button ("nextSelector").
Additionally, for chapter reading pages, WebPullBook supports CSS selectors "contentSelector" (prose/image root) and "excludeSelector" (ads/notes to strip), plus "requiresTabRender": true when JavaScript must execute in a tab first.

WebPullBook CANNOT handle automatically:
- Interactive JS-only buttons with unpredictable/random UUID/slug URLs and no "Start Reading" or URL pattern.
- Chapters encrypted via DRM, rendered only inside <canvas>, or blocked behind logins/paywalls.
- Paginated internal GraphQL/REST APIs requiring proprietary tokens or multi-click infinite scroll without predictable chapter URLs.

Rules:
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

/**
 * Validates and normalizes the configured AI endpoint URL.
 * Remote providers require HTTPS; plain HTTP is permitted only on loopback hosts.
 */
export function assertSafeAiEndpointUrl(rawUrl, providerId = 'gemini') {
  const provider = AI_PROVIDERS[providerId] || AI_PROVIDERS.gemini;
  const candidate = String(rawUrl || '').trim() || provider.defaultBaseUrl;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid AI endpoint URL: "${candidate}"`);
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:') {
    return parsed.toString().replace(/\/+$/, '');
  }
  if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(host)) {
    return parsed.toString().replace(/\/+$/, '');
  }
  throw new Error('AI API endpoint must use HTTPS (plain HTTP is allowed only for localhost/127.0.0.1).');
}

function summarizeLinkClusters(doc, indexUrl) {
  if (!doc?.querySelectorAll) return [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(indexUrl).origin;
  } catch {
    return [];
  }

  const results = [];
  const root = doc.querySelector('main, article') || doc.body;
  if (!root) return [];

  const containers = Array.from(root.querySelectorAll('ul, ol, table, section, nav, aside, div'));
  const seenSelectors = new Set();

  for (const el of containers) {
    if (el.closest('header, footer, #comments, .comments, script, style, form')) continue;
    const links = Array.from(el.querySelectorAll('a[href]')).filter((a) => {
      const abs = resolveSafeHttpUrl(a.getAttribute('href'), indexUrl);
      if (!abs) return false;
      try {
        return new URL(abs).origin === baseOrigin;
      } catch {
        return false;
      }
    });
    if (links.length < 3 || links.length > 600) continue;

    // Skip bloated wrapper nodes covering too many links when a tighter descendant exists
    const hasTighter = Array.from(el.children).some((child) => child.querySelectorAll('a[href]').length >= links.length * 0.8);
    if (hasTighter && el.children.length <= 4) continue;

    const selector = buildReadableSelector(el, doc, 'a[href]') || el.tagName.toLowerCase();
    if (seenSelectors.has(selector)) continue;
    seenSelectors.add(selector);

    const heading = el.querySelector('h1, h2, h3, h4')?.textContent || '';
    const samples = links.slice(0, 3).map((a) => ({
      text: normalizeSpaces(a.textContent).slice(0, 70),
      href: (a.getAttribute('href') || '').slice(0, 120)
    }));

    results.push({
      selector,
      count: links.length,
      ariaLabel: normalizeSpaces(el.getAttribute?.('aria-label') || '').slice(0, 60),
      heading: normalizeSpaces(heading).slice(0, 60),
      isRelatedRegion: isRelatedOrRecommendedContainer(el),
      hasImages: Boolean(el.querySelector('img')),
      samples
    });
    if (results.length >= 16) break;
  }

  return results
    .sort((a, b) => {
      const aDiff = a.isRelatedRegion ? -1 : 1;
      const bDiff = b.isRelatedRegion ? -1 : 1;
      if (aDiff !== bDiff) return bDiff - aDiff;
      return b.count - a.count;
    })
    .slice(0, 8);
}

function summarizeProseCandidates(doc) {
  if (!doc?.querySelectorAll) return [];
  const root = doc.body;
  if (!root) return [];

  const smartRoot = findSmartContentRoot(doc, { allowSiblingMerge: false });
  const list = [];
  const seen = new Set();

  const pushCandidate = (el, isHeuristicWinner = false) => {
    if (!el || el.nodeType !== 1 || el.closest('header, footer, nav, aside, #comments, .comments')) return;
    const selector = buildReadableSelector(el, doc) || el.tagName.toLowerCase();
    if (seen.has(selector)) return;
    const text = normalizeSpaces(el.textContent || '');
    if (text.length < 80) return;
    const linkChars = Array.from(el.querySelectorAll('a')).reduce((s, a) => s + normalizeSpaces(a.textContent).length, 0);
    seen.add(selector);
    list.push({
      selector,
      chars: text.length,
      paragraphs: el.querySelectorAll('p').length,
      images: el.querySelectorAll('img').length,
      linkDensity: Number((linkChars / Math.max(1, text.length)).toFixed(2)),
      heuristicWinner: isHeuristicWinner,
      excerpt: text.slice(0, 110)
    });
  };

  if (smartRoot) pushCandidate(smartRoot, true);
  for (const el of root.querySelectorAll('article, main, .chapter-content, .reading-content, .entry-content, section, div')) {
    if (list.length >= 12) break;
    if (el.querySelectorAll('p').length >= 2 || el.querySelectorAll('img').length >= 2) {
      pushCandidate(el, false);
    }
  }
  return list.slice(0, 5);
}

/**
 * Generates a compact, privacy-safe structural digest (~2-5 KB) of the index page
 * and optionally a chapter page without cookies, credentials, scripts, or full prose.
 */
export function buildAiDomDigest({ indexDoc, indexUrl, chapterDoc = null, chapterUrl = '', userHint = '' }) {
  const safeIndexUrl = resolveSafeHttpUrl(indexUrl) || '';
  const nonLink = indexDoc ? detectNonLinkChapterRows(indexDoc) : { found: false };
  const ctaLinks = [];
  const selectMenus = [];
  const paginationButtons = [];

  if (indexDoc?.querySelectorAll) {
    for (const a of indexDoc.querySelectorAll('a[href]')) {
      const t = normalizeSpaces(a.textContent || '');
      if (t && /(?:ler|read|start|come[çc]ar|cap[íi]tulo\s*1|chapter\s*1)/i.test(t) && t.length <= 80) {
        ctaLinks.push({
          text: t,
          href: (a.getAttribute('href') || '').slice(0, 120),
          selector: buildReadableSelector(a, indexDoc)
        });
        if (ctaLinks.length >= 4) break;
      }
    }

    for (const sel of indexDoc.querySelectorAll('select')) {
      const opts = Array.from(sel.querySelectorAll('option[value]')).filter((o) => (o.getAttribute('value') || '').trim());
      if (opts.length < 2) continue;
      selectMenus.push({
        selector: buildReadableSelector(sel, indexDoc),
        count: opts.length,
        samples: opts.slice(0, 3).map((o) => ({
          text: normalizeSpaces(o.textContent).slice(0, 60),
          value: (o.getAttribute('value') || '').slice(0, 100)
        }))
      });
      if (selectMenus.length >= 3) break;
    }

    for (const btn of indexDoc.querySelectorAll('button, .pagination a, a.next')) {
      const t = normalizeSpaces(btn.textContent || '');
      if (!t || t.length > 50) continue;
      if (/(?:mostrar|carregar|more|next|pr[óo]xim|p[áa]gina|page|\d+)/i.test(t)) {
        paginationButtons.push({
          tag: btn.tagName.toLowerCase(),
          text: t,
          selector: buildReadableSelector(btn, indexDoc)
        });
        if (paginationButtons.length >= 4) break;
      }
    }
  }

  const digest = {
    index: {
      url: safeIndexUrl,
      title: normalizeSpaces(indexDoc?.title || '').slice(0, 120),
      h1: normalizeSpaces(indexDoc?.querySelector?.('h1')?.textContent || '').slice(0, 120),
      hasMain: Boolean(indexDoc?.querySelector?.('main')),
      hasArticle: Boolean(indexDoc?.querySelector?.('article')),
      linkClusters: indexDoc && safeIndexUrl ? summarizeLinkClusters(indexDoc, safeIndexUrl) : [],
      nonLinkChapterRows: nonLink.found
        ? {
            count: nonLink.count,
            minNum: nonLink.minNum,
            maxNum: nonLink.maxNum,
            selector: nonLink.selector,
            sampleTitles: nonLink.sampleTitles.slice(0, 3)
          }
        : null,
      ctaLinks,
      selectMenus,
      paginationButtons
    },
    chapter: chapterDoc
      ? {
          url: resolveSafeHttpUrl(chapterUrl) || '',
          title: normalizeSpaces(chapterDoc.title || '').slice(0, 120),
          h1: normalizeSpaces(chapterDoc.querySelector?.('h1')?.textContent || '').slice(0, 120),
          proseCandidates: summarizeProseCandidates(chapterDoc),
          nextCandidates: Array.from(chapterDoc.querySelectorAll?.('a[href], button') || [])
            .filter((el) => {
              const t = normalizeSpaces(el.textContent || el.getAttribute?.('aria-label') || '');
              return Boolean(t && t.length <= 40 && /(?:next|pr[óo]xim|seguinte|avan[çc]|»|›|→)/i.test(t));
            })
            .slice(0, 4)
            .map((el) => ({
              tag: el.tagName.toLowerCase(),
              text: normalizeSpaces(el.textContent || el.getAttribute?.('aria-label') || ''),
              href: (el.getAttribute?.('href') || '').slice(0, 120),
              selector: buildReadableSelector(el, chapterDoc)
            }))
        }
      : null,
    userHint: normalizeSpaces(userHint || '').slice(0, 300)
  };

  return digest;
}

export function parseAiJsonResponse(rawText) {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) {
    throw new Error('AI provider returned an empty response.');
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      return JSON.parse(fenced[1].trim());
    }
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI response did not contain valid JSON.');
  }
}

export function formatAiHttpError(cfg, status, statusText, rawBody) {
  const prefix = `${cfg.label} HTTP ${status}`;
  const raw = String(rawBody || '').trim();
  if (!raw) {
    return `${prefix}: ${statusText || 'Error'}`;
  }
  try {
    const parsed = JSON.parse(raw);
    const errObj = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
    const msg = normalizeSpaces(errObj?.message || '');
    const statusLabel = normalizeSpaces(errObj?.status || '');
    if (msg) {
      const codeSuffix = statusLabel && !String(statusLabel).includes(String(status)) ? ` (${statusLabel})` : '';
      return `${prefix}${codeSuffix}: ${msg}`;
    }
  } catch {
    // Plain-text or HTML error payload
  }
  return `${prefix}: ${raw.slice(0, 500)}`;
}

function isGeminiTextModel(name) {
  return !/(?:embedding|imagen|veo|aqa|tts|audio|robotics|computer-use|learnlm)/i.test(name);
}

function isOpenAiChatModel(id) {
  return !/(?:embedding|whisper|tts|dall-e|moderation|babbage|davinci|sora|realtime|audio|transcribe|search)/i.test(id);
}

function sortGeminiModels(models) {
  const rank = (name) => {
    const lower = name.toLowerCase();
    if (lower.includes('flash') && !lower.includes('lite')) return 0;
    if (lower.includes('flash')) return 1;
    if (lower.includes('pro')) return 2;
    return 3;
  };
  return [...models].sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
}

function sortOpenAiModels(models) {
  const rank = (name) => {
    const lower = name.toLowerCase();
    if (lower === 'gpt-4o-mini') return 0;
    if (lower === 'gpt-4.1-mini') return 1;
    if (lower === 'gpt-5-mini') return 2;
    if (lower.startsWith('gpt-') && lower.includes('mini')) return 3;
    if (lower.startsWith('gpt-')) return 4;
    return 5;
  };
  return [...models].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Queries the provider's model listing endpoint and returns usable text/chat models.
 */
export async function listAiProviderModels({
  provider = 'gemini',
  apiKey = '',
  baseUrl = '',
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch API unavailable.');
  }
  const cfg = AI_PROVIDERS[provider] || AI_PROVIDERS.gemini;
  const endpointBase = assertSafeAiEndpointUrl(baseUrl, cfg.id);
  const trimmedKey = String(apiKey || '').trim();

  if (cfg.requiresKey && !trimmedKey) {
    throw new Error(`${cfg.label} requires an API key.`);
  }

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), DEFAULT_AI_TIMEOUT_MS);

  try {
    let url = '';
    const headers = {};
    if (cfg.id === 'gemini') {
      url = `${endpointBase}/models`;
      headers['x-goog-api-key'] = trimmedKey;
    } else if (cfg.id === 'ollama') {
      url = `${endpointBase}/api/tags`;
    } else {
      url = `${endpointBase}/models`;
      if (trimmedKey) {
        headers.Authorization = `Bearer ${trimmedKey}`;
      }
    }

    let res;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers,
        signal: controller.signal
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      if (cfg.isLocal) {
        throw new Error(
          `Could not reach local AI at ${endpointBase} (${err.message}). Ensure the local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS="*").`
        );
      }
      throw new Error(`Network error contacting ${cfg.label}: ${err.message}`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const httpErr = new Error(formatAiHttpError(cfg, res.status, res.statusText, errText));
      httpErr.status = res.status;
      throw httpErr;
    }

    const payload = await res.json();
    let models = [];

    if (cfg.id === 'gemini') {
      const raw = Array.isArray(payload?.models) ? payload.models : [];
      const unique = new Set();
      for (const item of raw) {
        const methods = Array.isArray(item?.supportedGenerationMethods) ? item.supportedGenerationMethods : null;
        if (methods && !methods.includes('generateContent')) continue;
        const cleanName = String(item?.name || '').replace(/^models\//, '').trim();
        if (!cleanName || !isGeminiTextModel(cleanName)) continue;
        unique.add(cleanName);
      }
      models = sortGeminiModels(unique);
    } else if (cfg.id === 'ollama') {
      const raw = Array.isArray(payload?.models) ? payload.models : [];
      const unique = new Set();
      for (const item of raw) {
        const cleanName = String(item?.name || item?.model || '').trim();
        if (cleanName) unique.add(cleanName);
      }
      models = Array.from(unique);
    } else {
      const raw = Array.isArray(payload?.data) ? payload.data : [];
      const unique = new Set();
      for (const item of raw) {
        const cleanId = String(item?.id || '').trim();
        if (!cleanId) continue;
        if (cfg.id === 'openai' && !isOpenAiChatModel(cleanId)) continue;
        unique.add(cleanId);
      }
      models = cfg.id === 'openai' ? sortOpenAiModels(unique) : Array.from(unique);
    }

    return {
      models,
      recommendedModel: models[0] || '',
      endpoint: endpointBase
    };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

async function callAiProvider({
  provider = 'gemini',
  apiKey = '',
  baseUrl = '',
  model = '',
  systemPrompt = AI_CAPABILITY_SYSTEM_PROMPT,
  userPrompt = '',
  signal,
  fetchImpl = globalThis.fetch
}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch API unavailable.');
  }
  const cfg = AI_PROVIDERS[provider] || AI_PROVIDERS.gemini;
  const endpointBase = assertSafeAiEndpointUrl(baseUrl, cfg.id);
  const resolvedModel = String(model || cfg.defaultModel || '').trim();
  const trimmedKey = String(apiKey || '').trim();

  if (cfg.requiresKey && !trimmedKey) {
    throw new Error(`${cfg.label} requires an API key.`);
  }
  if (!resolvedModel) {
    throw new Error(`Model name is required for ${cfg.label}.`);
  }

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), DEFAULT_AI_TIMEOUT_MS);

  try {
    let url = '';
    const headers = { 'Content-Type': 'application/json' };
    let bodyObj = null;

    if (cfg.id === 'gemini') {
      url = `${endpointBase}/models/${encodeURIComponent(resolvedModel)}:generateContent`;
      headers['x-goog-api-key'] = trimmedKey;
      bodyObj = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1
        }
      };
    } else if (cfg.id === 'ollama') {
      url = `${endpointBase}/api/chat`;
      bodyObj = {
        model: resolvedModel,
        stream: false,
        format: 'json',
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      };
    } else {
      // openai or local-openai (LM Studio / OpenAI-compatible)
      url = `${endpointBase}/chat/completions`;
      if (trimmedKey) {
        headers.Authorization = `Bearer ${trimmedKey}`;
      }
      bodyObj = {
        model: resolvedModel,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      };
      if (cfg.id === 'openai') {
        bodyObj.response_format = { type: 'json_object' };
      }
    }

    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
        signal: controller.signal
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      if (cfg.isLocal) {
        throw new Error(
          `Could not reach local AI at ${endpointBase} (${err.message}). Ensure the local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS="*").`
        );
      }
      throw new Error(`Network error contacting ${cfg.label}: ${err.message}`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const httpErr = new Error(formatAiHttpError(cfg, res.status, res.statusText, errText));
      httpErr.status = res.status;
      throw httpErr;
    }

    const payload = await res.json();
    if (cfg.id === 'gemini') {
      const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || '';
      return parseAiJsonResponse(text);
    }
    if (cfg.id === 'ollama') {
      return parseAiJsonResponse(payload?.message?.content || '');
    }
    return parseAiJsonResponse(payload?.choices?.[0]?.message?.content || '');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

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

/**
 * Validates an AI-proposed extraction plan strictly against real DOM nodes before
 * presenting or applying any chapter list.
 */
export function validateAiExtractionPlan(rawPlan, { indexDoc, indexUrl, chapterDoc = null, chapterUrl = '' }) {
  const plan = normalizeAiPlan(rawPlan);
  const errors = [];
  let chapters = [];
  let contentChars = 0;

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
        const links = [];
        const normIndex = normalizeUrl(indexUrl);
        for (const el of matchedEls) {
          const anchor = el.matches?.('a[href], [data-href], [data-url]')
            ? el
            : el.querySelector?.('a[href], [data-href], [data-url]');
          if (!anchor) continue;
          const rawHref = anchor.getAttribute('href') || anchor.getAttribute('data-href') || anchor.getAttribute('data-url');
          const abs = resolveSafeHttpUrl(rawHref, indexUrl);
          if (!abs) continue;
          try {
            const u = new URL(abs);
            if (u.origin !== baseOrigin || isTaxonomyUrl(u)) continue;
          } catch {
            continue;
          }
          const norm = normalizeUrl(abs);
          if (!norm || norm === normIndex || seen.has(norm)) continue;
          seen.add(norm);
          const text = normalizeSpaces(anchor.textContent || '') || norm;
          links.push({ url: norm, text, el: anchor });
        }
        if (links.length < 2) {
          errors.push(`listSelector "${plan.listSelector}" yielded only ${links.length} valid chapter link(s).`);
        } else if (
          isMenuLikeLinkCluster(links) ||
          isGenreOrTagCluster(links) ||
          isRelatedSeriesCardCluster(links, indexUrl)
        ) {
          errors.push(`listSelector "${plan.listSelector}" matched menu, genre badges, or related-series cards instead of chapters.`);
        } else {
          chapters = links.map((l) => ({
            url: l.url,
            numText: '',
            titleText: l.text,
            dateText: '',
            displayTitle: l.text,
            volume: extractVolumeLabel('', l.text, l.url),
            included: true
          }));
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
        chapters = inferred.chapters;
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
      chapters = cands[0].chapters;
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

  return {
    valid: errors.length === 0 && chapters.length >= 1,
    chapters,
    sampleTitles: chapters.slice(0, 3).map((c) => c.displayTitle),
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
  signal,
  fetchImpl = globalThis.fetch
}) {
  const digest = buildAiDomDigest({ indexDoc, indexUrl, chapterDoc, chapterUrl, userHint });
  const initialPrompt = `Analyze this WebPullBook page digest and return only the JSON plan:\n${JSON.stringify(digest)}`;

  const firstRaw = await callAiProvider({
    provider,
    apiKey,
    baseUrl,
    model,
    userPrompt: initialPrompt,
    signal,
    fetchImpl
  });

  let validation = validateAiExtractionPlan(firstRaw, { indexDoc, indexUrl, chapterDoc, chapterUrl });
  let retried = false;

  if (!validation.valid && !validation.plan.needsDedicatedParser) {
    retried = true;
    const retryPrompt = [
      'Your previous JSON plan failed local DOM validation in WebPullBook with these errors:',
      ...validation.errors.map((e) => `- ${e}`),
      'Either return a corrected JSON plan matching elements actually present in the digest, or set supported:false, needsDedicatedParser:true, strategy:"unsupported" with issueSummary.',
      `Original digest:\n${JSON.stringify(digest)}`
    ].join('\n');

    const secondRaw = await callAiProvider({
      provider,
      apiKey,
      baseUrl,
      model,
      userPrompt: retryPrompt,
      signal,
      fetchImpl
    });
    validation = validateAiExtractionPlan(secondRaw, { indexDoc, indexUrl, chapterDoc, chapterUrl });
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

export async function testAiProviderConnection({
  provider = 'gemini',
  apiKey = '',
  baseUrl = '',
  model = '',
  signal,
  fetchImpl = globalThis.fetch
}) {
  const cfg = AI_PROVIDERS[provider] || AI_PROVIDERS.gemini;
  const endpoint = assertSafeAiEndpointUrl(baseUrl, cfg.id);
  let availableModels = [];
  let recommendedModel = '';

  try {
    const listed = await listAiProviderModels({
      provider: cfg.id,
      apiKey,
      baseUrl: endpoint,
      signal,
      fetchImpl
    });
    availableModels = listed.models || [];
    recommendedModel = listed.recommendedModel || '';
  } catch (err) {
    const status = Number(err?.status) || 0;
    const unsupportedEndpoint = status === 404 || status === 405 || status === 501;
    if (!unsupportedEndpoint) {
      throw err;
    }
  }

  const trimmedModel = String(model || '').trim();
  let resolvedModel = trimmedModel || cfg.defaultModel;
  let autoFilledModel = false;

  if (!trimmedModel && recommendedModel) {
    resolvedModel = recommendedModel;
    autoFilledModel = true;
  } else if (cfg.isLocal && availableModels.length > 0 && !availableModels.includes(trimmedModel)) {
    resolvedModel = recommendedModel;
    autoFilledModel = true;
  }

  let res;
  try {
    res = await callAiProvider({
      provider: cfg.id,
      apiKey,
      baseUrl: endpoint,
      model: resolvedModel,
      systemPrompt: 'Return strictly {"ok": true} in JSON.',
      userPrompt: 'Ping',
      signal,
      fetchImpl
    });
  } catch (err) {
    err.availableModels = availableModels;
    err.recommendedModel = recommendedModel;
    throw err;
  }

  return {
    ok: Boolean(res && typeof res === 'object'),
    provider: cfg.id,
    endpoint,
    model: resolvedModel,
    availableModels,
    autoFilledModel
  };
}
