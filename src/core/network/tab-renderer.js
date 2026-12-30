/**
 * Browser tab scripting, SPA DOM stabilization, TabRenderPool, and anti-bot circuit breaker.
 */
import {
  assertSafeHttpUrl,
  fetchWithRetry,
  isAntiBotChallengeDocument,
  isRateLimitDocument,
  sleep
} from './http-client.js';
import { isLoadingPlaceholderText } from '../parser/parser-helpers.js';
import { normalizeUrl } from '../text-utils.js';

export function isBrowserTranslatedDocument(doc) {
  if (!doc?.documentElement) return false;
  const cls = doc.documentElement.classList;
  if (cls?.contains('translated-ltr') || cls?.contains('translated-rtl')) return true;
  if (
    doc.querySelector?.(
      'link[href*="translateelement" i], iframe.goog-te-banner-frame, .goog-te-banner-frame, [data-google-translate]'
    )
  ) {
    return true;
  }
  const translatedFonts = doc.querySelectorAll?.('font[style*="vertical-align: inherit" i]')?.length || 0;
  return translatedFonts >= 6;
}

export function canUseTabScripting() {
  return Boolean(
    typeof chrome !== 'undefined' && chrome?.tabs?.create && chrome?.scripting?.executeScript
  );
}

function isTabNavigationComplete(
  tab,
  { expectedUrl = '', previousUrl = '' } = {}
) {
  if (!(tab?.status === 'complete' && tab?.url && tab.url !== 'about:blank')) {
    return false;
  }
  if (previousUrl && expectedUrl && normalizeUrl(previousUrl) !== normalizeUrl(expectedUrl)) {
    return normalizeUrl(tab.url) !== normalizeUrl(previousUrl);
  }
  return true;
}

export async function waitForTabComplete(
  tabId,
  initialTab = null,
  signal = null,
  timeoutMs = 20000,
  navOpts = {}
) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (isTabNavigationComplete(initialTab, navOpts)) return;

  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearInterval(poller);
      if (signal) signal.removeEventListener('abort', onAbort);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };

    const timeout = setTimeout(finish, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearInterval(poller);
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    function listener(updatedId, changeInfo, tab) {
      if (updatedId !== tabId) return;
      const effectiveUrl = tab?.url || changeInfo?.url || '';
      if (
        changeInfo.status === 'complete' &&
        isTabNavigationComplete({ status: 'complete', url: effectiveUrl }, navOpts)
      ) {
        finish();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);

    const poller = setInterval(async () => {
      try {
        const tabInfo = await chrome.tabs.get(tabId);
        if (isTabNavigationComplete(tabInfo, navOpts)) finish();
      } catch {
        finish();
      }
    }, 120);
  });
}

const SPA_CIRCUIT_COOLDOWN_MS = 25000;
const spaBlockedDomains = new Map();

function getHostKey(rawUrl) {
  try {
    return new URL(String(rawUrl || '')).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function isSpaDomainCircuitOpen(rawUrl, now = Date.now()) {
  const host = getHostKey(rawUrl);
  if (!host) return false;
  const entry = spaBlockedDomains.get(host);
  if (!entry) return false;
  if (entry.until <= now) {
    spaBlockedDomains.delete(host);
    return false;
  }
  return true;
}

export function tripSpaDomainCircuit(rawUrl, reason = 'antibot', cooldownMs = SPA_CIRCUIT_COOLDOWN_MS) {
  const host = getHostKey(rawUrl);
  if (!host) return;
  spaBlockedDomains.set(host, {
    reason,
    until: Date.now() + Math.max(1000, cooldownMs)
  });
}

export function clearSpaDomainCircuit(rawUrl = '') {
  if (!rawUrl) {
    spaBlockedDomains.clear();
    return;
  }
  const host = getHostKey(rawUrl);
  if (host) spaBlockedDomains.delete(host);
}

/**
 * Reusable single background tab pool for SPA / tab-rendered chapter queues.
 * Avoids creating and destroying a new browser tab for every chapter.
 */
export class TabRenderPool {
  constructor() {
    this._tabId = null;
    this._lastUrl = '';
    this._lock = Promise.resolve();
  }

  async runExclusive(fn) {
    const prev = this._lock;
    let release;
    this._lock = new Promise((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async navigate(url, signal, timeoutMs = 20000) {
    const safeUrl = assertSafeHttpUrl(url);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (typeof this._tabId === 'number' && chrome?.tabs?.update) {
      try {
        let prevUrl = this._lastUrl;
        if (chrome.tabs.get) {
          try {
            const cur = await chrome.tabs.get(this._tabId);
            if (cur?.url) prevUrl = cur.url;
          } catch {
            // keep _lastUrl fallback
          }
        }
        const updated = await chrome.tabs.update(this._tabId, { url: safeUrl, active: false });
        if (updated?.id !== undefined) {
          await waitForTabComplete(this._tabId, null, signal, timeoutMs, {
            expectedUrl: safeUrl,
            previousUrl: prevUrl
          });
          let actualUrl = safeUrl;
          if (chrome.tabs.get) {
            try {
              const info = await chrome.tabs.get(this._tabId);
              if (info?.url) actualUrl = info.url;
            } catch {
              // ignore
            }
          }
          this._lastUrl = actualUrl;
          return this._tabId;
        }
        const staleId = this._tabId;
        this._tabId = null;
        this._lastUrl = '';
        if (typeof staleId === 'number' && chrome?.tabs?.remove) {
          chrome.tabs.remove(staleId).catch(() => {});
        }
      } catch (err) {
        if (err?.name === 'AbortError') {
          await this.close();
          throw err;
        }
        const staleId = this._tabId;
        this._tabId = null;
        this._lastUrl = '';
        if (typeof staleId === 'number' && chrome?.tabs?.remove) {
          chrome.tabs.remove(staleId).catch(() => {});
        }
      }
    }
    const created = await chrome.tabs.create({ url: safeUrl, active: false });
    this._tabId = created.id;
    try {
      await waitForTabComplete(this._tabId, created, signal, timeoutMs, { expectedUrl: safeUrl });
      let actualUrl = safeUrl;
      if (chrome.tabs.get) {
        try {
          const info = await chrome.tabs.get(this._tabId);
          if (info?.url) actualUrl = info.url;
        } catch {
          // ignore
        }
      }
      this._lastUrl = actualUrl;
    } catch (err) {
      if (err?.name === 'AbortError') {
        await this.close();
      }
      throw err;
    }
    return this._tabId;
  }

  async close() {
    const id = this._tabId;
    this._tabId = null;
    this._lastUrl = '';
    if (typeof id === 'number' && chrome?.tabs?.remove) {
      try {
        await chrome.tabs.remove(id);
      } catch {
        // Ignore if already closed
      }
    }
  }
}

/**
 * Wait intelligently inside a rendered tab until DOM content stabilizes (MutationObserver + debounce)
 * instead of blindly sleeping for a fixed interval. Exits immediately if an anti-bot challenge is detected.
 */
async function waitForDomStabilityInTab(
  tabId,
  waitMs,
  signal,
  waitForSelector = '',
  { expectChapterContent = false } = {}
) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!waitMs || waitMs <= 0) return;
  const selectorStr = String(waitForSelector || '').trim();
  const chapterMode = Boolean(expectChapterContent);
  const maxWaitMs = selectorStr || chapterMode ? Math.max(waitMs, 7500) : Math.max(waitMs, 3200);
  const runWaitScript = async () => {
    const scriptPromise = chrome.scripting.executeScript({
      target: { tabId },
      args: [maxWaitMs, selectorStr, chapterMode],
      func: (timeoutMs, targetSelector, isChapterMode) =>
        new Promise((resolve) => {
          const started = Date.now();
          let lastSig = '';
          let stableTimer = null;
          let finished = false;
          const LOADING_TEXT_RX =
            /(?:^|\s)(?:loading(?:\s+(?:chapter|content|page|story|novel|episode|text|data))?|carregando(?:\s+(?:cap[íi]tulo|conte[úu]do|p[áa]gina))?|fetching\s+(?:chapter|content)|please\s+wait(?:\s+while)?|aguarde(?:\s+um\s+momento)?|読み込み中|ロード中|加载中|載入中|正在加载|正在載入|로딩\s*중|불러오는\s*중)(?:\s*(?:\.\.\.|…))?(?:$|\s)/i;
          const done = () => {
            if (finished) return;
            finished = true;
            if (stableTimer) clearTimeout(stableTimer);
            clearInterval(poller);
            clearTimeout(hardCap);
            if (observer) observer.disconnect();
            resolve(true);
          };
          const isChallenge = () =>
            Boolean(
              document.querySelector(
                '#challenge-running, #cf-challenge-running, #challenge-stage, form#challenge-form, iframe[src*="challenges.cloudflare.com"]'
              )
            );
          const isVisible = (el) => {
            if (!el) return false;
            if (el.offsetParent !== null) return true;
            try {
              const st = window.getComputedStyle(el);
              return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity || '1') > 0;
            } catch {
              return false;
            }
          };
          const hasVisibleLoadingIndicator = (hasSubstantialChapter) => {
            if (hasSubstantialChapter) return false;
            const loadingNodes = document.querySelectorAll(
              '.skeleton, [class*="skeleton-"], [aria-busy="true"], [role="progressbar"], .spinner, .loader, [class*="spinner" i], [class*="loader" i], [class*="animate-pulse" i], [class*="animate-spin" i]'
            );
            for (const el of loadingNodes) {
              if (el.closest?.('header, nav, footer, aside')) continue;
              if (isVisible(el)) return true;
            }
            const mainEl = document.querySelector('main, article') || document.body;
            const mainText = (mainEl?.innerText || '').replace(/\s+/g, ' ').trim();
            if (mainText && mainText.length < 900 && LOADING_TEXT_RX.test(mainText)) {
              return true;
            }
            return false;
          };
          const measure = () => {
            const textLen = (document.body?.innerText || '').trim().length;
            const linkCount = document.querySelectorAll('a[href]').length;
            const pCount = document.querySelectorAll('p').length;
            const imgCount = document.querySelectorAll('img').length;
            let mainProseChars = 0;
            for (const p of document.querySelectorAll('p')) {
              if (p.closest?.('header, nav, footer, aside, [role="dialog"], [role="navigation"]')) continue;
              const t = (p.innerText || p.textContent || '').replace(/\s+/g, ' ').trim();
              if (t.length >= 25) mainProseChars += t.length;
            }
            if (mainProseChars < 320) {
              const mainEl = document.querySelector('main, article');
              if (mainEl) {
                const rawMain = (mainEl.innerText || '').replace(/\s+/g, ' ').trim();
                if (rawMain.length >= 320 && !LOADING_TEXT_RX.test(rawMain)) {
                  mainProseChars = rawMain.length;
                }
              }
            }
            let contentImgCount = 0;
            for (const img of document.querySelectorAll('img')) {
              if (img.closest?.('header, nav, footer, aside')) continue;
              if ((img.naturalWidth || 0) >= 150 || (img.width || 0) >= 150) {
                contentImgCount++;
              }
            }
            let selectorReady = false;
            if (targetSelector) {
              try {
                selectorReady = Boolean(document.querySelector(targetSelector));
              } catch {
                selectorReady = false;
              }
            }
            const hasSubstantialChapter = mainProseChars >= 320 || contentImgCount >= 1;
            const loadingVisible = hasVisibleLoadingIndicator(hasSubstantialChapter);
            return {
              textLen,
              linkCount,
              pCount,
              imgCount,
              mainProseChars,
              contentImgCount,
              selectorReady,
              loadingVisible,
              sig: `${textLen}:${linkCount}:${pCount}:${imgCount}:${mainProseChars}:${contentImgCount}:${selectorReady ? 1 : 0}:${loadingVisible ? 1 : 0}`
            };
          };
          const check = () => {
            if (isChallenge()) {
              done();
              return;
            }
            const m = measure();
            const elapsed = Date.now() - started;
            const nearTimeout = elapsed >= Math.max(800, timeoutMs - 500);
            let hasContent = false;
            if (targetSelector) {
              hasContent = m.selectorReady && (!m.loadingVisible || nearTimeout);
            } else if (isChapterMode) {
              const hasStrongChapter =
                (m.mainProseChars >= 320 || m.contentImgCount >= 1) && !m.loadingVisible;
              const hasQuietShortChapter =
                !m.loadingVisible &&
                (m.textLen >= 220 || m.pCount >= 2 || m.imgCount >= 2) &&
                elapsed >= 1200;
              hasContent = hasStrongChapter || hasQuietShortChapter || (nearTimeout && !m.loadingVisible);
            } else {
              hasContent =
                (m.textLen >= 220 || m.pCount >= 2 || m.linkCount >= 8 || m.imgCount >= 3) &&
                (!m.loadingVisible || nearTimeout);
            }
            if (m.sig !== lastSig) {
              lastSig = m.sig;
              if (stableTimer) clearTimeout(stableTimer);
              if (hasContent) {
                stableTimer = setTimeout(done, 250);
              }
            } else if (hasContent && !stableTimer && elapsed >= 180) {
              stableTimer = setTimeout(done, 200);
            }
          };
          const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(check) : null;
          if (observer && document.documentElement) {
            observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
          }
          const poller = setInterval(check, 150);
          const hardCap = setTimeout(done, timeoutMs);
          check();
        })
    });
    if (!signal) return scriptPromise;
    let onAbort = null;
    try {
      return await Promise.race([
        scriptPromise,
        new Promise((_, reject) => {
          onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
        })
      ]);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  };
  try {
    let res;
    try {
      res = await runWaitScript();
    } catch (navErr) {
      if (navErr?.name === 'AbortError') throw navErr;
      // Retry once after reload (e.g. AWS WAF HTTP 202 JS auto-reload)
      await waitForTabComplete(tabId, null, signal, 8000);
      res = await runWaitScript();
    }
    if (res?.[0]?.result === true) return;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    // Fall back to bounded sleep if script injection cannot run async waiter
  }
  await sleep(waitMs, signal);
}

/**
 * Render a page inside a browser tab (or read an existing open tab) to extract
 * JavaScript/SPA/React-hydrated DOM when plain background fetch() is insufficient.
 */
async function scrollLazyImagesInTab(tabId, signal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  let abortListener = null;
  try {
    const scriptPromise = chrome.scripting.executeScript({
      target: { tabId },
      func: () =>
        new Promise((resolve) => {
          const started = Date.now();
          const maxDurationMs = 3500;
          const maxSteps = 14;
          let steps = 0;
          const finish = () => {
            clearInterval(timer);
            clearTimeout(hardCap);
            window.scrollTo?.(0, 0);
            resolve(true);
          };
          const stepScroll = () => {
            const totalHeight = Math.max(
              document.body?.scrollHeight || 0,
              document.documentElement?.scrollHeight || 0
            );
            const viewH = Math.max(400, window.innerHeight || 800);
            const nextY = Math.min(totalHeight, (steps + 1) * Math.round(viewH * 0.85));
            window.scrollTo?.(0, nextY);
            steps++;
            if (nextY >= totalHeight - viewH || steps >= maxSteps || Date.now() - started >= maxDurationMs) {
              setTimeout(finish, 180);
            }
          };
          const timer = setInterval(stepScroll, 220);
          const hardCap = setTimeout(finish, maxDurationMs);
          stepScroll();
        })
    });
    if (signal) {
      await Promise.race([
        scriptPromise,
        new Promise((_, reject) => {
          abortListener = () => reject(new DOMException('Aborted', 'AbortError'));
          signal.addEventListener('abort', abortListener, { once: true });
        })
      ]);
    } else {
      await scriptPromise;
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
  } finally {
    if (signal && abortListener) {
      signal.removeEventListener('abort', abortListener);
    }
  }
}

async function runDeclarativeDomStepsInTab(tabId, rawSteps, signal) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) return;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const safeSteps = rawSteps
    .filter((s) => s && typeof s === 'object' && ['click', 'click_all', 'scroll_bottom', 'wait'].includes(s.action))
    .slice(0, 12);
  if (safeSteps.length === 0) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [safeSteps],
      func: async (steps) => {
        const delay = (ms) => new Promise((r) => setTimeout(r, Math.max(50, Math.min(4000, Number(ms) || 300))));
        const matchesText = (el, expected) => {
          if (!expected) return true;
          return (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase().includes(expected.toLowerCase());
        };
        for (const step of steps) {
          if (step.action === 'wait') {
            await delay(step.waitMs || 350);
          } else if (step.action === 'scroll_bottom') {
            const times = Math.max(1, Math.min(6, Number(step.repeat) || 3));
            for (let i = 0; i < times; i++) {
              window.scrollTo(0, document.body?.scrollHeight || 0);
              await delay(step.waitMs || 350);
            }
          } else if (step.action === 'click' && step.selector) {
            try {
              const list = Array.from(document.querySelectorAll(step.selector));
              const target = list.find((el) => matchesText(el, step.textMatch || ''));
              if (target && typeof target.click === 'function') {
                target.click();
                await delay(step.waitMs || 350);
              }
            } catch {
              // ignore invalid selector
            }
          } else if (step.action === 'click_all' && step.selector) {
            const cap = Math.max(1, Math.min(40, Number(step.maxClicks) || 15));
            let clicked = 0;
            try {
              for (const el of Array.from(document.querySelectorAll(step.selector))) {
                if (clicked >= cap) break;
                if (!matchesText(el, step.textMatch || '')) continue;
                if (typeof el.click === 'function') {
                  el.click();
                  clicked++;
                  await delay(Math.min(step.waitMs || 180, 600));
                }
              }
            } catch {
              // ignore invalid selector
            }
            if (clicked > 0) await delay(step.waitMs || 350);
          }
        }
      }
    });
  } catch {
    // Non-fatal: continue reading whatever DOM is available
  }
}

export async function fetchRenderedTabDocument(
  url,
  {
    waitMs = 950,
    timeoutMs = 20000,
    tabId = null,
    preferOpenTab = true,
    tabPool = null,
    waitForSelector = '',
    scrollLazyImages = false,
    expectChapterContent = false,
    domSteps = null,
    onLog = null,
    signal
  } = {}
) {
  const safeUrl = assertSafeHttpUrl(url);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  if (!chrome?.tabs || !chrome?.scripting?.executeScript) {
    return fetchWithRetry(safeUrl, { retries: 2, timeoutMs: Math.max(timeoutMs, 30000), signal, onLog });
  }

  // Try reading an already-open user tab (explicit tabId or matching open tab URL) before spawning a background tab
  const hasExplicitTabId = typeof tabId === 'number';
  const poolTabId = typeof tabPool?._tabId === 'number' ? tabPool._tabId : null;
  const candidateTabIds = [];
  if (hasExplicitTabId && chrome?.tabs?.get) {
    try {
      const tb = await chrome.tabs.get(tabId);
      if (
        tb?.url &&
        (!tb.status || tb.status === 'complete') &&
        normalizeUrl(tb.url) === normalizeUrl(safeUrl)
      ) {
        candidateTabIds.push(tabId);
      }
    } catch {
      // Ignore stale tabId
    }
  }
  if (candidateTabIds.length === 0 && preferOpenTab && chrome?.tabs?.query) {
    try {
      const normTarget = normalizeUrl(safeUrl);
      const openTabs = await chrome.tabs.query({});
      const matchedTabs = (openTabs || [])
        .filter(
          (tb) =>
            typeof tb.id === 'number' &&
            tb.id !== poolTabId &&
            tb.status === 'complete' &&
            tb.url &&
            normalizeUrl(tb.url) === normTarget
        )
        .sort(
          (a, b) =>
            Number(Boolean(b.active)) - Number(Boolean(a.active)) ||
            (Number(b.lastAccessed) || 0) - (Number(a.lastAccessed) || 0) ||
            b.id - a.id
        );
      for (const tb of matchedTabs) {
        candidateTabIds.push(tb.id);
      }
    } catch {
      // Ignore query errors and fall back to opening a background tab
    }
  }

  for (const candId of candidateTabIds) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: candId },
        func: () => document.documentElement.outerHTML
      });
      const liveHtml = results?.[0]?.result;
      if (liveHtml && liveHtml.length > 60) {
        const parsedLive = new DOMParser().parseFromString(liveHtml, 'text/html');
        let selectorSatisfied = true;
        if (waitForSelector) {
          try {
            selectorSatisfied = Boolean(parsedLive.querySelector(waitForSelector));
          } catch {
            selectorSatisfied = true;
          }
        }
        if (
          expectChapterContent &&
          isLoadingPlaceholderText(
            parsedLive.body?.textContent || '',
            parsedLive.querySelectorAll('img').length
          )
        ) {
          continue;
        }
        if (isBrowserTranslatedDocument(parsedLive)) {
          onLog?.(
            `[TAB] Aba aberta está traduzida pelo navegador — ignorando DOM traduzido para evitar mistura de idiomas (${safeUrl}).`,
            'info'
          );
          continue;
        }
        if (selectorSatisfied && !isAntiBotChallengeDocument(parsedLive) && !isRateLimitDocument(parsedLive)) {
          clearSpaDomainCircuit(safeUrl);
          parsedLive._wpbRenderedByTab = true;
          return parsedLive;
        }
      }
    } catch {
      // Try next open tab or fall back to opening a background tab below
    }
  }

  const assertCircuitClosed = () => {
    if (isSpaDomainCircuitOpen(safeUrl)) {
      const err = new Error(
        `Proteção SPA ativa: novas abas em segundo plano pausadas temporariamente para ${getHostKey(safeUrl)} devido a verificação anti-bot recente. Conclua a verificação em uma aba normal e retome.`
      );
      err.status = 403;
      err.isAntiBotChallenge = true;
      throw err;
    }
  };

  // Circuit breaker: refuse to spawn new background tabs against a domain currently showing Cloudflare/rate-limit
  assertCircuitClosed();

  const expectedHost = getHostKey(safeUrl);

  const extractFromTab = async (targetTabId, previousUrl = '') => {
    await waitForDomStabilityInTab(targetTabId, waitMs, signal, waitForSelector, { expectChapterContent });
    if (Array.isArray(domSteps) && domSteps.length > 0) {
      await runDeclarativeDomStepsInTab(targetTabId, domSteps, signal);
      await waitForDomStabilityInTab(targetTabId, Math.min(waitMs, 1200), signal, waitForSelector, {
        expectChapterContent
      });
    }
    if (scrollLazyImages) {
      await scrollLazyImagesInTab(targetTabId, signal);
    }
    const injected = await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      func: () => {
        const tagged = [];
        try {
          const imgs = Array.from(document.querySelectorAll('img[src^="blob:"]'))
            .filter((img) => img.complete && img.naturalWidth >= 80 && img.naturalHeight >= 80)
            .sort((a, b) => {
              const aPref = a.closest('main, article, .cover, .thumb, .book-cover') ? 1 : 0;
              const bPref = b.closest('main, article, .cover, .thumb, .book-cover') ? 1 : 0;
              return bPref - aPref;
            })
            .slice(0, 3);
          for (const img of imgs) {
            const maxDim = 900;
            const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
            if (dataUrl && dataUrl.startsWith('data:image/')) {
              img.setAttribute('data-wpb-blob-cover', dataUrl);
              tagged.push(img);
            }
          }
        } catch {
          // Ignore tainted canvas or unsupported blob conversion
        }
        const html = document.documentElement.outerHTML;
        for (const img of tagged) {
          img.removeAttribute('data-wpb-blob-cover');
        }
        return {
          html,
          finalUrl: window.location?.href || ''
        };
      }
    });
    const payload = injected?.[0]?.result;
    const renderedHtml = typeof payload === 'string' ? payload : payload?.html || '';
    const finalUrl = typeof payload === 'object' ? payload?.finalUrl || '' : '';
    if (!renderedHtml) {
      throw new Error(`Não foi possível extrair o DOM renderizado da aba para ${safeUrl}`);
    }
    if (
      previousUrl &&
      finalUrl &&
      normalizeUrl(previousUrl) !== normalizeUrl(safeUrl) &&
      normalizeUrl(finalUrl) === normalizeUrl(previousUrl)
    ) {
      throw new Error(`A aba não concluiu a navegação para ${safeUrl} (permaneceu em ${finalUrl}).`);
    }
    if (finalUrl) {
      const finalHost = getHostKey(finalUrl);
      if (finalHost && expectedHost && finalHost !== expectedHost && !finalHost.endsWith(`.${expectedHost}`)) {
        onLog?.(
          `[SPA] Aviso de segurança: redirecionamento cross-origin detectado (${expectedHost} -> ${finalHost}) em ${safeUrl}`,
          'warn'
        );
      }
    }
    const parsedDoc = new DOMParser().parseFromString(renderedHtml, 'text/html');
    if (isAntiBotChallengeDocument(parsedDoc)) {
      tripSpaDomainCircuit(safeUrl, 'antibot');
      const err = new Error(
        `Verificação anti-bot (Cloudflare) pendente em ${safeUrl}. Abra a página em uma aba normal e conclua a verificação antes de tentar novamente.`
      );
      err.status = 403;
      err.isAntiBotChallenge = true;
      throw err;
    }
    if (isRateLimitDocument(parsedDoc)) {
      tripSpaDomainCircuit(safeUrl, 'ratelimit');
      const err = new Error(`HTTP 429 ao carregar ${safeUrl}`);
      err.status = 429;
      err.isRateLimit = true;
      throw err;
    }
    clearSpaDomainCircuit(safeUrl);
    parsedDoc._wpbRenderedByTab = true;
    return parsedDoc;
  };

  if (tabPool) {
    return tabPool.runExclusive(async () => {
      assertCircuitClosed();
      const prevUrl = tabPool._lastUrl || '';
      const targetTabId = await tabPool.navigate(safeUrl, signal, timeoutMs);
      return extractFromTab(targetTabId, prevUrl);
    });
  }

  let createdTab = null;
  try {
    createdTab = await chrome.tabs.create({ url: safeUrl, active: false });
    await waitForTabComplete(createdTab.id, createdTab, signal, timeoutMs);
    return await extractFromTab(createdTab.id);
  } finally {
    if (createdTab?.id !== undefined) {
      try {
        await chrome.tabs.remove(createdTab.id);
      } catch {
        // Ignore if tab was already closed
      }
    }
  }
}

/**
 * Read live DOM from an existing open tab without creating or closing any background tab.
 * Returns null if the tab does not exist, navigated elsewhere, or shows an anti-bot challenge.
 */
export async function readOpenTabDocument(url, { tabId = null, preferOpenTab = true, onLog = null } = {}) {
  if (!chrome?.tabs || !chrome?.scripting?.executeScript) return null;
  const normTarget = normalizeUrl(url);
  let targetId = typeof tabId === 'number' && Number.isInteger(tabId) ? tabId : null;

  if (targetId !== null && chrome.tabs.get) {
    try {
      const tb = await chrome.tabs.get(targetId);
      if (
        !tb?.url ||
        (tb.status && tb.status !== 'complete') ||
        normalizeUrl(tb.url) !== normTarget
      ) {
        targetId = null;
      }
    } catch {
      targetId = null;
    }
  }

  if (targetId === null && preferOpenTab && chrome.tabs.query) {
    try {
      const openTabs = await chrome.tabs.query({});
      const matched = (openTabs || []).find(
        (tb) =>
          typeof tb.id === 'number' &&
          tb.status === 'complete' &&
          tb.url &&
          normalizeUrl(tb.url) === normTarget
      );
      if (matched) targetId = matched.id;
    } catch {
      return null;
    }
  }

  if (targetId === null) return null;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: targetId },
      func: () => {
        const tagged = [];
        try {
          const imgs = Array.from(document.querySelectorAll('img[src^="blob:"]'))
            .filter((img) => img.complete && img.naturalWidth >= 80 && img.naturalHeight >= 80)
            .sort((a, b) => {
              const aPref = a.closest('main, article, .cover, .thumb, .book-cover') ? 1 : 0;
              const bPref = b.closest('main, article, .cover, .thumb, .book-cover') ? 1 : 0;
              return bPref - aPref;
            })
            .slice(0, 3);
          for (const img of imgs) {
            const maxDim = 900;
            const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
            if (dataUrl && dataUrl.startsWith('data:image/')) {
              img.setAttribute('data-wpb-blob-cover', dataUrl);
              tagged.push(img);
            }
          }
        } catch {
          // Ignore tainted canvas or unsupported blob conversion
        }
        const html = document.documentElement.outerHTML;
        for (const img of tagged) {
          img.removeAttribute('data-wpb-blob-cover');
        }
        return html;
      }
    });
    const liveHtml = results?.[0]?.result;
    if (!liveHtml || liveHtml.length <= 60) return null;
    const parsedLive = new DOMParser().parseFromString(liveHtml, 'text/html');
    if (isAntiBotChallengeDocument(parsedLive) || isRateLimitDocument(parsedLive)) {
      return null;
    }
    if (isBrowserTranslatedDocument(parsedLive)) {
      onLog?.(
        `[TAB] Aba de origem está traduzida pelo navegador — buscando HTML original sem tradução para evitar mistura de idiomas (${url}).`,
        'info'
      );
      return null;
    }
    return parsedLive;
  } catch {
    return null;
  }
}
