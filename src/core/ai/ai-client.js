/**
 * HTTP client for BYOK and loopback local AI providers (Gemini, OpenAI, Ollama, LM Studio).
 */
import { normalizeSpaces } from '../text-utils.js';

export const GEMINI_FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

export const AI_PROVIDERS = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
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
const DEFAULT_AI_TIMEOUT_MS = 75000;
const AI_CONNECT_TEST_TIMEOUT_MS = 30000;
const AI_RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);
const DEFAULT_AI_MAX_RETRIES = 2;
const DEFAULT_AI_RETRY_DELAY_MS = 600;

function waitForAiRetry(delayMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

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
    if (status === 429) {
      const retryMatch = msg.match(/retry in\s+(\d+(?:\.\d+)?)\s*s/i);
      const retryNote = retryMatch ? ` (retry in ~${Math.ceil(Number(retryMatch[1]))}s)` : '';
      return `${prefix}: Rate limit reached${retryNote}. Please wait briefly and try again.`;
    }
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
  return !/(?:embedding|imagen|veo|aqa|tts|audio|robotics|computer-use|learnlm|omni|image|nano-banana|lyria|transcribe|antigravity|customtools)/i.test(name);
}

function isOpenAiChatModel(id) {
  return !/(?:embedding|whisper|tts|dall-e|moderation|babbage|davinci|sora|realtime|audio|transcribe|search)/i.test(id);
}

function sortGeminiModels(models) {
  const rank = (name) => {
    const lower = name.toLowerCase();
    const stableIdx = GEMINI_FALLBACK_MODELS.indexOf(lower);
    if (stableIdx !== -1) return stableIdx;
    if (lower.includes('flash') && !lower.includes('lite') && !lower.includes('preview') && !lower.includes('latest')) return 10;
    if (lower.includes('flash') && !lower.includes('lite')) return 11;
    if (lower.includes('flash')) return 12;
    if (lower.includes('pro')) return 13;
    return 14;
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
 * Creates a request AbortController with an explicit timeout tracker and parent-signal forwarding.
 */
function createAiRequestTimeout(timeoutMs, parentSignal) {
  const resolvedTimeoutMs = Number.isFinite(Number(timeoutMs))
    ? Math.max(100, Math.trunc(Number(timeoutMs)))
    : DEFAULT_AI_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort(parentSignal.reason);
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, resolvedTimeoutMs);

  return {
    signal: controller.signal,
    resolvedTimeoutMs,
    didTimeout: () => timedOut,
    cleanup() {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    }
  };
}

function mapAiFetchError(err, { cfg, resolvedModel = '', endpointBase, parentSignal, didTimeout, resolvedTimeoutMs }) {
  if (parentSignal?.aborted) {
    const abortErr = new Error('AI analysis cancelled.');
    abortErr.name = 'AbortError';
    abortErr.isUserCancel = true;
    return abortErr;
  }
  if (didTimeout() || err?.name === 'AbortError') {
    const targetDesc = resolvedModel ? ` waiting for "${resolvedModel}"` : '';
    const timeoutErr = new Error(
      `${cfg.label} timed out after ${Math.max(1, Math.round(resolvedTimeoutMs / 1000))}s${targetDesc}. Try again or select a faster model.`
    );
    timeoutErr.isTimeout = true;
    return timeoutErr;
  }
  if (cfg.isLocal) {
    return new Error(
      `Could not reach local AI at ${endpointBase} (${err.message}). Ensure the local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS="*").`
    );
  }
  return new Error(`Network error contacting ${cfg.label}: ${err.message}`);
}

/**
 * Queries the provider's model listing endpoint and returns usable text/chat models.
 */
export async function listAiProviderModels({
  provider = 'gemini',
  apiKey = '',
  baseUrl = '',
  timeoutMs = AI_CONNECT_TEST_TIMEOUT_MS,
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

  const reqTimeout = createAiRequestTimeout(timeoutMs, signal);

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
        signal: reqTimeout.signal
      });
    } catch (err) {
      throw mapAiFetchError(err, {
        cfg,
        endpointBase,
        parentSignal: signal,
        didTimeout: reqTimeout.didTimeout,
        resolvedTimeoutMs: reqTimeout.resolvedTimeoutMs
      });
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
    reqTimeout.cleanup();
  }
}

export async function callAiProvider({
  provider = 'gemini',
  apiKey = '',
  baseUrl = '',
  model = '',
  systemPrompt = '',
  userPrompt = '',
  messages = null,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  maxRetries = DEFAULT_AI_MAX_RETRIES,
  retryDelayMs = DEFAULT_AI_RETRY_DELAY_MS,
  allowModelFallback = false,
  onLog = null,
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

  const reqTimeout = createAiRequestTimeout(timeoutMs, signal);

  try {
    let url = '';
    const headers = { 'Content-Type': 'application/json' };
    let bodyObj = null;

    const chatMessages =
      Array.isArray(messages) && messages.length > 0
        ? messages
            .filter((m) => m && typeof m.content === 'string' && m.content.trim())
            .map((m) => ({
              role: m.role === 'assistant' ? 'assistant' : 'user',
              content: m.content
            }))
        : [{ role: 'user', content: userPrompt }];

    if (cfg.id === 'gemini') {
      url = `${endpointBase}/models/${encodeURIComponent(resolvedModel)}:generateContent`;
      headers['x-goog-api-key'] = trimmedKey;
      bodyObj = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: chatMessages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        })),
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
        messages: [{ role: 'system', content: systemPrompt }, ...chatMessages]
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
        messages: [{ role: 'system', content: systemPrompt }, ...chatMessages]
      };
      if (cfg.id === 'openai') {
        bodyObj.response_format = { type: 'json_object' };
      }
    }

    const maxAttempts = 1 + Math.max(0, Math.min(4, Math.trunc(Number(maxRetries) || 0)));
    let res;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj),
          signal: reqTimeout.signal
        });
      } catch (err) {
        throw mapAiFetchError(err, {
          cfg,
          resolvedModel,
          endpointBase,
          parentSignal: signal,
          didTimeout: reqTimeout.didTimeout,
          resolvedTimeoutMs: reqTimeout.resolvedTimeoutMs
        });
      }

      if (res.ok) break;

      if (AI_RETRYABLE_HTTP_STATUSES.has(res.status) && attempt < maxAttempts) {
        const delayMs = Math.max(0, Number(retryDelayMs) || 0) * 2 ** (attempt - 1);
        if (delayMs > 0) {
          try {
            await waitForAiRetry(delayMs, reqTimeout.signal);
          } catch (err) {
            throw mapAiFetchError(err, {
              cfg,
              resolvedModel,
              endpointBase,
              parentSignal: signal,
              didTimeout: reqTimeout.didTimeout,
              resolvedTimeoutMs: reqTimeout.resolvedTimeoutMs
            });
          }
        }
        continue;
      }

      const errText = await res.text().catch(() => '');
      const httpErr = new Error(formatAiHttpError(cfg, res.status, res.statusText, errText));
      httpErr.status = res.status;

      if (
        allowModelFallback &&
        cfg.id === 'gemini' &&
        (res.status === 503 || res.status === 404) &&
        !signal?.aborted
      ) {
        let candidates = GEMINI_FALLBACK_MODELS.filter((m) => m !== resolvedModel);
        try {
          const listed = await listAiProviderModels({
            provider: cfg.id,
            apiKey: trimmedKey,
            baseUrl: endpointBase,
            timeoutMs: Math.min(reqTimeout.resolvedTimeoutMs, 15000),
            signal,
            fetchImpl
          });
          if (listed.models?.length > 0) {
            const available = listed.models.filter((m) => m !== resolvedModel);
            const preferred = GEMINI_FALLBACK_MODELS.filter((m) => available.includes(m));
            candidates = preferred.length > 0 ? preferred : available;
          }
        } catch {
          // Keep static GEMINI_FALLBACK_MODELS if model listing fails
        }
        const fallbackModel = candidates[0];
        if (fallbackModel) {
          onLog?.(
            `[AI] Modelo "${resolvedModel}" indisponível (HTTP ${res.status}); tentando fallback "${fallbackModel}"...`,
            'warn'
          );
          const fallbackRes = await callAiProvider({
            provider: cfg.id,
            apiKey: trimmedKey,
            baseUrl: endpointBase,
            model: fallbackModel,
            systemPrompt,
            userPrompt,
            messages,
            timeoutMs,
            maxRetries: 0,
            retryDelayMs: 0,
            allowModelFallback: false,
            onLog,
            signal,
            fetchImpl
          });
          if (fallbackRes && typeof fallbackRes === 'object') {
            Object.defineProperty(fallbackRes, '_fallbackModelUsed', {
              value: fallbackModel,
              enumerable: false,
              configurable: true
            });
          }
          return fallbackRes;
        }
      }

      throw httpErr;
    }

    let payload;
    try {
      payload = await res.json();
    } catch (err) {
      if (signal?.aborted || reqTimeout.didTimeout() || err?.name === 'AbortError') {
        throw mapAiFetchError(err, {
          cfg,
          resolvedModel,
          endpointBase,
          parentSignal: signal,
          didTimeout: reqTimeout.didTimeout,
          resolvedTimeoutMs: reqTimeout.resolvedTimeoutMs
        });
      }
      throw err;
    }
    if (cfg.id === 'gemini') {
      const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || '';
      return parseAiJsonResponse(text);
    }
    if (cfg.id === 'ollama') {
      return parseAiJsonResponse(payload?.message?.content || '');
    }
    return parseAiJsonResponse(payload?.choices?.[0]?.message?.content || '');
  } finally {
    reqTimeout.cleanup();
  }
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
      timeoutMs: AI_CONNECT_TEST_TIMEOUT_MS,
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
