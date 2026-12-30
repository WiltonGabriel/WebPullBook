/**
 * Document fetching orchestrator & backwards-compatible facade combining HTTP client and browser tab/SPA renderer.
 */
import { fetchWithRetry } from './http-client.js';
import { canUseTabScripting, fetchRenderedTabDocument, readOpenTabDocument } from './tab-renderer.js';

export {
  PageDomCache,
  assertSafeHttpUrl,
  decodeHtmlBytes,
  fetchHtmlDocument,
  fetchWithRetry,
  isAntiBotChallengeDocument,
  isRateLimitDocument,
  sleep
} from './http-client.js';

export {
  TabRenderPool,
  canUseTabScripting,
  clearSpaDomainCircuit,
  fetchRenderedTabDocument,
  isBrowserTranslatedDocument,
  isSpaDomainCircuitOpen,
  readOpenTabDocument,
  tripSpaDomainCircuit,
  waitForTabComplete
} from './tab-renderer.js';

export async function fetchDocumentWithOptions(url, options = {}, signal) {
  const onLog = typeof options.onLog === 'function' ? options.onLog : null;
  const preferOpenTab = options.preferOpenTabDom !== false;
  const requestTimeoutMs = Math.max(5000, Math.min(120000, (Number(options.requestTimeoutSec) || 30) * 1000));
  const spaTimeoutMs = Math.max(5000, Math.min(60000, (Number(options.spaTimeoutSec) || 12) * 1000));

  // Reuse live DOM directly from the originating active tab (zero cold fetch / zero temp tab)
  if (
    !options.renderWithTab &&
    typeof options.sourceTabId === 'number' &&
    preferOpenTab &&
    canUseTabScripting()
  ) {
    const liveDoc = await readOpenTabDocument(url, {
      tabId: options.sourceTabId,
      preferOpenTab: false,
      onLog
    });
    if (liveDoc) {
      liveDoc._wpbFromSourceTab = true;
      onLog?.(`[TAB] DOM vivo capturado diretamente da aba de origem (#${options.sourceTabId}): ${url}`, 'debug');
      return liveDoc;
    }
  }

  if (options.renderWithTab && canUseTabScripting()) {
    onLog?.(`[SPA] Renderizando via aba ativa: ${url}`, 'debug');
    return fetchRenderedTabDocument(url, {
      waitMs: options.renderWaitMs ?? 950,
      timeoutMs: spaTimeoutMs,
      tabId: options.tabId ?? null,
      preferOpenTab,
      waitForSelector: options.waitForSelector || '',
      scrollLazyImages: Boolean(options.scrollLazyImages),
      domSteps: Array.isArray(options.domSteps) ? options.domSteps : null,
      onLog,
      signal
    });
  }
  const maxRetries = Number.isFinite(Number(options.maxRetries))
    ? Math.max(0, Math.min(5, Number(options.maxRetries)))
    : 2;
  try {
    return await fetchWithRetry(url, { retries: maxRetries, timeoutMs: requestTimeoutMs, signal, onLog });
  } catch (err) {
    if (
      options.autoFallbackTab !== false &&
      canUseTabScripting() &&
      !err.isRateLimit &&
      (err.status === 403 || err.status === 503)
    ) {
      onLog?.(`[SPA] HTTP ${err.status} em ${url} -> alternando para captura via aba renderizada`, 'debug');
      return fetchRenderedTabDocument(url, {
        waitMs: options.renderWaitMs ?? 1100,
        timeoutMs: spaTimeoutMs,
        tabId: options.tabId ?? null,
        preferOpenTab,
        waitForSelector: options.waitForSelector || '',
        scrollLazyImages: Boolean(options.scrollLazyImages),
        onLog,
        signal
      });
    }
    throw err;
  }
}
