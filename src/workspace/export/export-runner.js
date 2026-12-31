import {
  AdaptiveRateLimiter,
  TabRenderPool,
  clearSpaDomainCircuit,
  detectRepeatedChapterBoilerplate,
  downloadAndParseChapter,
  extractVolumeNumber,
  sanitizeFilename
} from '../../core/parser-engine.js';
import {
  cacheStore,
  hydrateCachedChapter,
  serializeNodesForCache
} from '../../core/cache-store.js';
import { exporterRegistry } from '../../exporters/index.js';
import { applyNavigationHeaderRules, clearNavigationHeaderRules } from '../../core/network/dnr-rules.js';
import { parserRegistry, resolveParserForChapterUrl } from '../../parsers/index.js';
import { $, getCacheKey, getCurrentSeriesKey, state, t } from '../state.js';
import { appendLog, hideBanner, renderExportReport, showBanner, showToast } from '../ui/logger.js';
import { readMetadataFromUi, readOptionsFromUi, saveOptions, updateResetSeriesButtonState } from '../settings/options-storage.js';
import {
  getChapterFromCaches,
  persistSessionSnapshot,
  renderChaptersTable,
  setChapterDeleteButtonsDisabled,
  updateChapterRowsInTable
} from '../book/chapters-ui.js';
import { generateDefaultCoverDataUrl } from '../book/cover-ui.js';
import { renderSmartAssistant } from '../assistant/smart-assistant-ui.js';
import {
  downloadBlobToChrome,
  ensureCustomDirWritable,
  formatOutputFilename,
  handlePickSaveFolder,
  handleUseDownloadsFolder,
  saveBookOutput
} from './download-storage.js';

export { downloadBlobToChrome, formatOutputFilename, handlePickSaveFolder, handleUseDownloadsFolder };

function summarizeSavedLocation(paths) {
  if (!Array.isArray(paths) || paths.length === 0) return '';
  if (paths.length === 1) return paths[0];
  const parentDirs = paths.map((p) => {
    const str = String(p || '');
    const slashIdx = str.lastIndexOf('/');
    return slashIdx > 0 ? str.slice(0, slashIdx) : '';
  });
  const firstDir = parentDirs[0];
  if (firstDir && parentDirs.every((d) => d === firstDir)) {
    return `${firstDir}/`;
  }
  return `${paths[0]} (+${paths.length - 1})`;
}

export async function waitWhilePaused(signal) {
  let announcedPause = false;
  while (state.paused) {
    if (!announcedPause) {
      const labelEl = $('progress-label');
      const curLabel = labelEl?.textContent || '';
      if (labelEl) {
        if (curLabel && curLabel !== t('progressPaused')) {
          state._prePauseProgressLabel = curLabel;
        }
        labelEl.textContent = t('progressPaused');
      }
      announcedPause = true;
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await new Promise((r) => setTimeout(r, 250));
  }
  if (announcedPause && $('progress-label')?.textContent === t('progressPaused') && state._prePauseProgressLabel) {
    $('progress-label').textContent = state._prePauseProgressLabel;
    state._prePauseProgressLabel = '';
  }
}

async function enforceSafeThrottle(rateLimiter, networkFetchCount, signal) {
  const safeEl = $('opt-safe-mode');
  const delayEl = $('opt-delay');
  const rpmEl = $('opt-safe-rpm');
  const batchEl = $('opt-safe-batch');
  const liveSafeMode = safeEl ? Boolean(safeEl.checked) : Boolean(state.options.safeMode);
  const liveDelayMs = delayEl ? Math.max(0, Math.min(30000, parseInt(delayEl.value, 10) || 0)) : (state.options.delayMs || 0);
  const liveSafeRpm = rpmEl ? Math.max(5, Math.min(120, parseInt(rpmEl.value, 10) || 22)) : (state.options.safeRpm || 22);
  const parsedBatch = batchEl ? parseInt(batchEl.value, 10) : NaN;
  const liveSafeBatch = Number.isNaN(parsedBatch)
    ? (state.options.safeBatchSize ?? 25)
    : Math.max(0, Math.min(500, parsedBatch));

  const plan = rateLimiter.computeNextWait({
    safeMode: liveSafeMode,
    baseDelayMs: liveDelayMs,
    minParserDelayMs: state.activeParser?.minDelayMs || 0,
    safeRpm: liveSafeRpm,
    safeBatchSize: liveSafeBatch,
    networkFetchCount
  });
  if (!plan.waitMs || plan.waitMs <= 0) return;

  if (plan.label) {
    $('progress-detail').textContent = plan.label;
    if (plan.reason === 'batch-rest' || plan.reason === 'rpm-window' || plan.reason === 'retry-after') {
      appendLog(`[SAFE] ${plan.label}`, 'debug');
    }
  }
  await rateLimiter.waitCooperatively(plan.waitMs, {
    isSafeModeActive: () => Boolean($('opt-safe-mode')?.checked ?? state.options.safeMode),
    allowSafeModeEarlyExit: plan.reason !== 'retry-after',
    signal
  });
}

function countChapterContentMetrics(nodes) {
  let text = '';
  let imageCount = 0;
  for (const n of nodes || []) {
    if (!n) continue;
    text += ` ${n.textContent || ''}`;
    if (n.nodeType === 1) {
      if (n.tagName?.toLowerCase() === 'img') imageCount++;
      if (n.querySelectorAll) imageCount += n.querySelectorAll('img').length;
    }
  }
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  return { wordCount, imageCount };
}

export function evaluateShortChapter({ wordCount, imageCount, skipShortChapters = false, minChapterWords = 50 }) {
  const parsedMin = Number(minChapterWords);
  const minWords = Number.isFinite(parsedMin) ? Math.max(0, Math.min(5000, Math.trunc(parsedMin))) : 50;
  const isShort = minWords > 0 && wordCount < minWords && imageCount === 0;
  return {
    isShort,
    shouldSkip: Boolean(isShort && skipShortChapters),
    minWords
  };
}

export function computeExportProgressPct({ jobStartPct = 0, jobEndPct = 100, phase = 'chapters', done = 0, total = 1 }) {
  const span = Math.max(0, jobEndPct - jobStartPct);
  const frac = total > 0 ? Math.max(0, Math.min(1, done / total)) : 1;
  let localPct = 0;
  if (phase === 'chapters') {
    localPct = 0.7 * frac;
  } else if (phase === 'cover') {
    localPct = 0.71;
  } else if (phase === 'images') {
    localPct = 0.7 + 0.25 * frac;
  } else if (phase === 'packaging') {
    localPct = 0.96;
  } else if (phase === 'saving') {
    localPct = 0.99;
  } else if (phase === 'done') {
    return 100;
  }
  return Math.max(0, Math.min(99, Math.round(jobStartPct + span * localPct)));
}

export async function handlePackEpub(arg = {}) {
  if (state.running) {
    return { filesGenerated: 0, totalOkChapters: 0, totalFailedChapters: 0, cancelled: false };
  }
  const externalSignal = arg && typeof arg === 'object' && 'aborted' in (arg.externalSignal || {})
    ? arg.externalSignal
    : null;
  const suppliedDirHandle = arg && typeof arg === 'object' && 'dirHandle' in arg ? arg.dirHandle : undefined;
  readMetadataFromUi();
  readOptionsFromUi();

  const selected = state.chapters.filter((c) => c.included);
  if (selected.length === 0) {
    showBanner(t('msgSelectAtLeastOne'), 'error');
    return { filesGenerated: 0, totalOkChapters: 0, totalFailedChapters: 0, cancelled: false };
  }

  state.running = true;
  setChapterDeleteButtonsDisabled(true);
  state.lastDownloadBrowserPrompted = false;
  $('btn-pack-epub').disabled = true;
  updateResetSeriesButtonState();

  const packController = new AbortController();
  const onExternalAbort = () => packController.abort(externalSignal.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      packController.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  } else {
    state.paused = false;
    state.abortController = packController;
  }
  const signal = packController.signal;

  $('btn-retry-failed').classList.add('hidden');
  $('btn-pause').disabled = false;
  $('btn-cancel').disabled = false;
  $('progress-box').classList.remove('hidden');
  $('btn-pause').textContent = state.paused ? t('btnResume') : t('btnPause');
  hideBanner();

  let filesGenerated = 0;
  let totalOkChapters = 0;
  let totalFailedChapters = 0;
  let cancelled = false;
  let fatalChapterError = null;
  const tabPool = new TabRenderPool();

  const exporter = exporterRegistry.get(state.options.outputFormat);
  const isPrintDelivery = exporter.deliveryMode === 'print';

  try {
    const activeDirHandle = isPrintDelivery
      ? null
      : suppliedDirHandle !== undefined
        ? suppliedDirHandle
        : await ensureCustomDirWritable();
    await saveOptions();
    await persistSessionSnapshot();
    if (state.activeParser?.id === 'scribblehub') {
      await applyNavigationHeaderRules(['scribblehub.com'], state.metadata.startingUrl || '');
    }

  const mode = document.querySelector('input[name="pack-mode"]:checked')?.value || 'by-volume';
  const jobs = [];

  if (mode === 'by-volume') {
    const volMap = new Map();
    for (const ch of selected) {
      const vol = ch.volume || 'Volume 01';
      if (!volMap.has(vol)) volMap.set(vol, []);
      volMap.get(vol).push(ch);
    }
    const isSeparateBook = Boolean(state.metadata.separateBooksMode);
    for (const [vol, list] of volMap.entries()) {
      jobs.push({
        volumeLabel: vol,
        bookTitle: isSeparateBook ? vol : `${state.metadata.title} — ${vol}`,
        seriesName: isSeparateBook ? '' : state.metadata.title,
        seriesIndex: isSeparateBook ? 1 : extractVolumeNumber(vol),
        chapters: list,
        groupNestedVolumes: false
      });
    }
  } else {
    const maxPer = state.options.maxChaptersPerEpub;
    if (selected.length > maxPer) {
      let part = 1;
      for (let i = 0; i < selected.length; i += maxPer) {
        const slice = selected.slice(i, i + maxPer);
        jobs.push({
          volumeLabel: `Parte ${String(part).padStart(2, '0')}`,
          bookTitle: `${state.metadata.title} — Parte ${part}`,
          seriesName: state.metadata.title,
          seriesIndex: part,
          chapters: slice,
          groupNestedVolumes: true
        });
        part++;
      }
    } else {
      jobs.push({
        volumeLabel: '',
        bookTitle: state.metadata.title,
        seriesName: '',
        seriesIndex: 1,
        chapters: selected,
        groupNestedVolumes: true
      });
    }
  }

  const totalChaptersAll = selected.length;
  let completedGlobal = 0;
  let networkFetchCount = 0;
  let cacheHits = 0;
  const packStartedAt = Date.now();
  const rateLimiter = new AdaptiveRateLimiter();
  const allPackagedChapters = [];
  const chapterErrors = [];
  const imageWarnings = [];
  const savedPaths = [];
  const sampledNodeArrays = [];
  const extUpper = exporter.extension.toUpperCase();
  const seriesKey = getCurrentSeriesKey();

  const nextPrevMap = new Map();
  for (let idx = 0; idx < selected.length; idx++) {
    const ch = selected[idx];
    ch.warnings = [];
    if (ch.status === 'error') {
      ch.logId = '';
    }
    const adjacent = [];
    if (idx > 0 && selected[idx - 1]?.url) adjacent.push(selected[idx - 1].url);
    if (idx < selected.length - 1 && selected[idx + 1]?.url) adjacent.push(selected[idx + 1].url);
    nextPrevMap.set(ch, adjacent);
  }

    const initialBatchWidth = rateLimiter.getEffectiveBatchWidth({
      safeMode: Boolean(state.options.safeMode),
      requiresTab: Boolean(state.seriesRequiresTab || state.options.renderWithTab),
      configuredConcurrency: state.options.concurrency
    });

    appendLog(
      `[CFG] Exportação ${exporter.name} (${extUpper}) | epub3=${Boolean(state.options.createEpub3)}, comic=${state.options.comicLayoutMode || 'auto'}, popupNotes=${state.options.popupFootnotes !== false}, compressImgs=${Boolean(state.options.compressImages)}, skipImgs=${exporter.id === 'cbz' ? false : Boolean(state.options.skipImages)}, spa=${Boolean(state.seriesRequiresTab || state.options.renderWithTab)}, safeMode=${Boolean(state.options.safeMode)}, concorrência=${initialBatchWidth}x, destino=${activeDirHandle ? activeDirHandle.name : 'Downloads'}`,
      'debug'
    );
    appendLog(
      `Iniciando exportação (${exporter.name}): ${jobs.length} arquivo(s) ${extUpper}, ${totalChaptersAll} capítulos no total${state.options.safeMode ? ' [Modo Seguro adaptativo]' : initialBatchWidth > 1 ? ` [${initialBatchWidth}x paralelo]` : ''}.`
    );

    const forceIncludeImages = exporter.id === 'cbz';
    const processSingleChapterFetch = async (ch) => {
      const chapterParser = resolveParserForChapterUrl(
        ch.url,
        state.activeParser,
        state.options.parserId,
        state.metadata.startingUrl
      );
      const cacheKey = ch.pinnedCacheKey || getCacheKey(
        ch.url,
        chapterParser?.id || state.activeParser?.id || 'auto',
        { forceIncludeImages }
      );
      const cachedHydrated = await getChapterFromCaches(ch, cacheKey);
      if (cachedHydrated) {
        const statusChanged = ch.status !== 'ok' || Boolean(ch.errorMsg);
        ch.status = 'ok';
        ch.errorMsg = '';
        ch.logId = '';
        cacheHits++;
        return { kind: 'ok', ch, hydrated: cachedHydrated, fromNetwork: false, statusChanged };
      }

      ch.status = 'downloading';
      updateChapterRowsInTable([ch]);

      const fetchStartedAt = Date.now();
      try {
        const chapterFetchOptions = {
          ...state.options,
          ...(forceIncludeImages ? { skipImages: false } : {}),
          ...(state.seriesRequiresTab ? { renderWithTab: true } : {}),
          pageDomCache: state.pageDomCache,
          tabPool,
          nextPrevUrls: nextPrevMap.get(ch) || [],
          detectChapterParser: (doc, targetUrl) => parserRegistry.detect(doc, targetUrl, state.options.parserId || 'auto'),
          extractPageMetadata: Boolean(state.metadata.separateBooksMode),
          customTextReplacements: String(state.metadata?.textReplacements || '').trim(),
          onLog: appendLog
        };
        const parsed = await downloadAndParseChapter(ch, chapterParser, chapterFetchOptions, signal);
        if (parsed?.usedTabFallback && !state.seriesRequiresTab) {
          state.seriesRequiresTab = true;
          appendLog(
            '[SPA] Capítulo exigiu renderização em aba — ativando modo SPA automático para os próximos capítulos desta obra.',
            'info'
          );
        }
        networkFetchCount++;
        rateLimiter.recordSuccess(Date.now() - fetchStartedAt);

        const imageFallbacks = {};
        for (const img of parsed.images || []) {
          if (img?.originalUrl && img?.fallbackUrl) {
            imageFallbacks[img.originalUrl] = img.fallbackUrl;
          }
        }
        const rawParsedTitle = String(parsed.chapterTitle || '').trim();
        const currentTitle = String(ch.displayTitle || '').trim();
        if (
          /^(?:Cap[íi]tulo|Chapter)\s+\d+$/i.test(currentTitle) &&
          rawParsedTitle &&
          rawParsedTitle !== ch.url &&
          rawParsedTitle !== state.metadata.title &&
          !/^(?:Cap[íi]tulo|Chapter)\s+\d+$/i.test(rawParsedTitle)
        ) {
          ch.displayTitle = rawParsedTitle;
          ch.titleText = rawParsedTitle;
        }
        const cacheRec = {
          chapterTitle: parsed.chapterTitle,
          subtitle: parsed.subtitle,
          contentXml: serializeNodesForCache(parsed.nodes),
          ...(Object.keys(imageFallbacks).length > 0 ? { imageFallbacks } : {}),
          ...(Array.isArray(parsed.illustrations) && parsed.illustrations.length > 0
            ? { illustrations: parsed.illustrations }
            : {})
        };
        const savedToDisk =
          state.options.cacheTtlDays > 0
            ? await cacheStore.putChapter({
                key: cacheKey,
                seriesKey,
                chapterIndex: ch.index || 0,
                chapterUrl: ch.url,
                chapterTitle: cacheRec.chapterTitle,
                subtitle: cacheRec.subtitle,
                nodes: parsed.nodes,
                imageFallbacks,
                illustrations: parsed.illustrations,
                ttlDays: state.options.cacheTtlDays
              })
            : false;
        if (savedToDisk) {
          state.cachedChapterKeys.add(cacheKey);
        } else {
          state.chapterCache.set(cacheKey, cacheRec);
        }

        ch.status = 'ok';
        ch.errorMsg = '';
        ch.logId = '';
        const hydrated = hydrateCachedChapter(ch, cacheRec);
        if (parsed.pageMetadata) hydrated.pageMetadata = parsed.pageMetadata;
        return { kind: 'ok', ch, hydrated, fromNetwork: true, statusChanged: true };
      } catch (err) {
        if (err.name === 'AbortError') {
          if (fatalChapterError) return { kind: 'aborted-by-fatal', ch, fromNetwork: true };
          throw err;
        }
        if ((err.isRateLimit || err.isAntiBotChallenge) && state.options.autoPauseOnRateLimit !== false) {
          rateLimiter.recordThrottle({ retryAfterSec: err.retryAfterSec });
          ch.status = 'error';
          ch.errorMsg = err.message;
          ch.logId = appendLog(
            err.isDecoyContent
              ? `TEXTO-ISCA (anti-bot silencioso) detectado em "${ch.displayTitle}" (${ch.url}) — pausando fila automaticamente!`
              : err.isAntiBotChallenge
                ? `VERIFICAÇÃO ANTI-BOT detectada em "${ch.displayTitle}" (${ch.url}) — pausando fila automaticamente!`
                : `BLOQUEIO DE TAXA (${err.status || 503}) detectado em "${ch.displayTitle}" (${ch.url}) — pausando fila automaticamente!`,
            'error'
          );
          return {
            kind: 'pause',
            ch,
            fromNetwork: true,
            statusChanged: true,
            pauseTrigger: err.isDecoyContent
              ? { kind: 'decoy', url: ch.url }
              : err.isAntiBotChallenge
                ? { kind: 'antibot', url: ch.url }
                : { kind: 'ratelimit', status: err.status || 429, url: ch.url }
          };
        }
        if (err.status === 404 && state.options.skip404) {
          ch.status = 'skipped';
          ch.errorMsg = 'HTTP 404';
          ch.logId = appendLog(`404 pulado: ${ch.url}`, 'warn');
          return { kind: 'skipped', ch, fromNetwork: true, statusChanged: true };
        }
        if (!err.status || err.status >= 500) {
          rateLimiter.recordThrottle();
        }
        ch.status = 'error';
        ch.errorMsg = err.message;
        const fatal = state.options.continueOnError === false;
        if (fatal) {
          if (!fatalChapterError) fatalChapterError = err;
          packController.abort();
        }
        return { kind: 'error', ch, err, fatal, fromNetwork: true, statusChanged: true };
      }
    };

    let chaptersBeforeJob = 0;
    for (let j = 0; j < jobs.length; j++) {
      const job = jobs[j];
      const parsedChapters = [];
      const jobStartPct = totalChaptersAll > 0 ? (chaptersBeforeJob / totalChaptersAll) * 100 : 0;
      const jobEndPct = totalChaptersAll > 0 ? ((chaptersBeforeJob + job.chapters.length) / totalChaptersAll) * 100 : 100;
      let jobChaptersDone = 0;
      const setJobProgress = (phase, done, total, detailText = '') => {
        const pct = computeExportProgressPct({ jobStartPct, jobEndPct, phase, done, total });
        $('progress-bar').value = pct;
        $('progress-pct').textContent = `${pct}%`;
        if (detailText) {
          $('progress-detail').textContent = detailText;
        }
      };

      let c = 0;
      let lastUiYieldAt = Date.now();
      while (c < job.chapters.length) {
        await waitWhilePaused(signal);
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

        const waveWidth = rateLimiter.getEffectiveBatchWidth({
          safeMode: Boolean(state.options.safeMode),
          requiresTab: Boolean(state.seriesRequiresTab || state.options.renderWithTab),
          configuredConcurrency: state.options.concurrency
        });
        const waveStart = c;
        const wave = job.chapters.slice(c, c + waveWidth);
        const firstCh = wave[0];
        $('progress-label').textContent = `(${j + 1}/${jobs.length}) ${job.volumeLabel || extUpper}`;
        setJobProgress(
          'chapters',
          jobChaptersDone,
          job.chapters.length,
          `${firstCh.displayTitle} (${completedGlobal + 1}/${totalChaptersAll})`
        );

        const waveResults = await Promise.all(wave.map((ch) => processSingleChapterFetch(ch)));
        let waveHadNetwork = false;
        let pausedAtOffset = -1;

        for (let k = 0; k < waveResults.length; k++) {
          const res = waveResults[k];
          if (res.fromNetwork) waveHadNetwork = true;
          if (res.kind === 'pause') {
            pausedAtOffset = k;
            updateChapterRowsInTable([res.ch]);
            await persistSessionSnapshot();
            rateLimiter.timestamps.length = 0;
            await tabPool.close();
            state.paused = true;
            $('btn-pause').textContent = t('btnResume');
            const pauseMessage =
              res.pauseTrigger.kind === 'decoy'
                ? t('msgDecoyContentPaused', { url: res.pauseTrigger.url })
                : res.pauseTrigger.kind === 'antibot'
                  ? t('msgAntiBotPaused', { url: res.pauseTrigger.url })
                  : t('msgRateLimitPaused', { status: res.pauseTrigger.status });
            const pauseBtnLabel =
              res.pauseTrigger.kind === 'decoy' ? t('btnOpenChapterPage') : t('btnOpenVerifyPage');
            const verifyUrl = res.pauseTrigger.url;
            const openVerifyAndWatch = () => {
              if (!verifyUrl || !chrome?.tabs?.create) return;
              clearSpaDomainCircuit(verifyUrl);
              Promise.resolve(chrome.tabs.create({ url: verifyUrl, active: true }))
                .then((openedTab) => {
                  const watchedTabId = openedTab?.id;
                  if (typeof watchedTabId !== 'number' || !chrome?.tabs?.onUpdated || !chrome?.scripting?.executeScript) {
                    return;
                  }
                  const cleanup = () => {
                    chrome.tabs.onUpdated?.removeListener?.(onUpdated);
                    chrome.tabs.onRemoved?.removeListener?.(onRemoved);
                  };
                  const onRemoved = (closedId) => {
                    if (closedId === watchedTabId) cleanup();
                  };
                  const onUpdated = async (updatedId, changeInfo) => {
                    if (updatedId !== watchedTabId || changeInfo?.status !== 'complete') return;
                    if (!state.running || !state.paused) {
                      cleanup();
                      return;
                    }
                    try {
                      const checkRes = await chrome.scripting.executeScript({
                        target: { tabId: watchedTabId },
                        func: () => {
                          const hasChallenge = Boolean(
                            document.querySelector(
                              '#challenge-running, #cf-challenge-running, #challenge-stage, form#challenge-form, iframe[src*="challenges.cloudflare.com"], .g-recaptcha'
                            )
                          );
                          const textLen = (document.body?.innerText || '').trim().length;
                          return { hasChallenge, textLen };
                        }
                      });
                      const info = checkRes?.[0]?.result;
                      if (info && !info.hasChallenge && info.textLen > 200 && state.running && state.paused) {
                        cleanup();
                        clearSpaDomainCircuit(verifyUrl);
                        state.pageDomCache.clear();
                        state.paused = false;
                        if ($('btn-pause')) $('btn-pause').textContent = t('btnPause');
                        appendLog(`[SPA] ${t('msgAutoResumedAfterVerify')}`, 'success');
                        showBanner(t('msgAutoResumedAfterVerify'), 'success');
                      }
                    } catch {
                      // Keep waiting until the user completes verification or closes the tab
                    }
                  };
                  chrome.tabs.onUpdated.addListener(onUpdated);
                  chrome.tabs.onRemoved?.addListener?.(onRemoved);
                })
                .catch(() => {});
            };
            showBanner(
              pauseMessage,
              'error',
              verifyUrl
                ? {
                    label: pauseBtnLabel,
                    url: verifyUrl,
                    onClick: chrome?.tabs?.create ? openVerifyAndWatch : undefined
                  }
                : null
            );
            await state.onCacheChanged?.();
            await waitWhilePaused(signal);
            clearSpaDomainCircuit(res.pauseTrigger.url);
            state.pageDomCache.clear();
            hideBanner();
            break;
          }
          if (res.kind === 'aborted-by-fatal') {
            continue;
          }
          if (res.kind === 'error') {
            totalFailedChapters++;
            res.ch.logId = appendLog(`FALHA no capítulo "${res.ch.displayTitle}" (${res.ch.url}): ${res.err.message}`, 'error');
            chapterErrors.push({
              chapterIndex: res.ch.index,
              chapterTitle: res.ch.displayTitle,
              chapterUrl: res.ch.url,
              message: res.err.message,
              logId: res.ch.logId
            });
            if (res.fatal) throw res.err;
          } else if (res.kind === 'ok') {
            const { wordCount, imageCount } = countChapterContentMetrics(res.hydrated?.nodes || []);
            const { isShort, shouldSkip, minWords } = evaluateShortChapter({
              wordCount,
              imageCount,
              skipShortChapters: Boolean(state.options.skipShortChapters),
              minChapterWords: state.options.minChapterWords
            });
            if (shouldSkip) {
              res.ch.status = 'skipped';
              res.ch.errorMsg = t('shortChapterSkippedMsg', { words: wordCount, min: minWords });
              res.ch.logId = appendLog(
                `[SKIP] Capítulo muito curto pulado (${wordCount} < ${minWords} palavras): "${res.ch.displayTitle}" (${res.ch.url})`,
                'warn'
              );
              res.statusChanged = true;
            } else {
              if (isShort) {
                const shortMsg = t('shortChapterWarnMsg', { words: wordCount });
                const logId = appendLog(
                  `[WARN] Capítulo muito curto (${wordCount} palavras): "${res.ch.displayTitle}" (${res.ch.url})`,
                  'warn'
                );
                const shortWarn = {
                  kind: 'short-chapter',
                  chapterId: res.ch.id,
                  chapterIndex: res.ch.index,
                  chapterTitle: res.ch.displayTitle,
                  chapterUrl: res.ch.url,
                  message: shortMsg,
                  logId
                };
                res.ch.warnings = res.ch.warnings || [];
                res.ch.warnings.push(shortWarn);
                imageWarnings.push(shortWarn);
                res.statusChanged = true;
              }
              parsedChapters.push(res.hydrated);
              allPackagedChapters.push(res.ch);
              totalOkChapters++;
            }
          }
          completedGlobal++;
          jobChaptersDone++;
        }

        setJobProgress('chapters', jobChaptersDone, job.chapters.length);
        const dirtyChapters = [];
        for (const res of waveResults) {
          if (res.statusChanged && res.ch) dirtyChapters.push(res.ch);
        }
        if (dirtyChapters.length > 0) {
          updateChapterRowsInTable(dirtyChapters);
        }
        if (pausedAtOffset >= 0) {
          c = waveStart + pausedAtOffset;
          continue;
        }
        if (waveHadNetwork && networkFetchCount % 5 === 0) {
          await persistSessionSnapshot();
        }
        c += wave.length;
        if (waveHadNetwork && completedGlobal < totalChaptersAll) {
          await enforceSafeThrottle(rateLimiter, networkFetchCount, signal);
        } else if (!waveHadNetwork && Date.now() - lastUiYieldAt >= 32) {
          await new Promise((r) => setTimeout(r, 0));
          lastUiYieldAt = Date.now();
        }
      }

      await waitWhilePaused(signal);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      if (parsedChapters.length === 0) {
        appendLog(`Pulando ${job.bookTitle}: nenhum capítulo disponível.`, 'warn');
        chaptersBeforeJob += job.chapters.length;
        continue;
      }

      for (const pc of parsedChapters) {
        if (sampledNodeArrays.length >= 3) break;
        if (Array.isArray(pc?.nodes) && pc.nodes.length > 0) {
          sampledNodeArrays.push(pc.nodes);
        }
      }

      $('progress-label').textContent = `${extUpper}: ${job.bookTitle}...`;
      const isSeparateTabBook = Boolean(state.metadata.separateBooksMode);
      let jobMetadata = state.metadata;
      if (isSeparateTabBook) {
        const pageMeta = parsedChapters[0]?.pageMetadata || {};
        const tabAuthor =
          (pageMeta.author && pageMeta.author !== '<unknown>' ? pageMeta.author : '') ||
          (state.metadata.author && state.metadata.author !== 'WebPullBook' ? state.metadata.author : '<unknown>');
        const fallbackBookCover = generateDefaultCoverDataUrl({
          title: job.bookTitle,
          author: tabAuthor
        });
        jobMetadata = {
          ...state.metadata,
          startingUrl: pageMeta.startingUrl || parsedChapters[0]?.chapter?.url || state.metadata.startingUrl,
          title: job.bookTitle,
          author: tabAuthor,
          language: pageMeta.language || state.metadata.language,
          genres: Array.isArray(pageMeta.genres) && pageMeta.genres.length > 0 ? pageMeta.genres : [],
          synopsis: pageMeta.synopsis || '',
          coverUrl: pageMeta.coverUrl || pageMeta.coverThumbUrl || fallbackBookCover,
          coverThumbUrl: pageMeta.coverThumbUrl || pageMeta.coverUrl || fallbackBookCover
        };
      }

      const chapterById = new Map(state.chapters.map((ch) => [ch.id, ch]));
      const outBlob = await exporter.exportBook({
        metadata: jobMetadata,
        bookTitle: job.bookTitle,
        seriesName: job.seriesName,
        seriesIndex: job.seriesIndex,
        parsedChapters,
        options: {
          ...state.options,
          _releaseChapterDomAfterSerialize: true
        },
        groupNestedVolumes: job.groupNestedVolumes,
        onLog: appendLog,
        onProgress: ({ phase, done = 0, total = 0 }) => {
          if (phase === 'cover') {
            setJobProgress('cover', 0, 1, t('progressFetchingCover'));
          } else if (phase === 'images') {
            setJobProgress('images', done, total, t('progressImagesDetail', { done, total }));
          } else if (phase === 'packaging') {
            setJobProgress('packaging', 1, 1, t('progressPackagingDetail', { ext: extUpper }));
          }
        },
        onWarning: (w) => {
          imageWarnings.push(w);
          if (w.chapterId) {
            const chRef = chapterById.get(w.chapterId);
            if (chRef) {
              chRef.warnings = chRef.warnings || [];
              chRef.warnings.push(w);
            }
          }
        },
        signal
      });
      const exportedChapterCount = parsedChapters.length;
      parsedChapters.length = 0;

      const outName = formatOutputFilename({
        baseFilename: isSeparateTabBook
          ? sanitizeFilename(job.bookTitle, state.options.removeIllegal !== false)
          : state.metadata.filename,
        title: isSeparateTabBook ? job.bookTitle : state.metadata.title,
        author: jobMetadata.author,
        volumeLabel: isSeparateTabBook ? '' : job.volumeLabel,
        extension: exporter.extension
      });

      setJobProgress('saving', 1, 1, t('progressSavingDetail', { name: outName }));
      const savedPath = await saveBookOutput(outBlob, outName, activeDirHandle, {
        deliveryMode: exporter.deliveryMode || 'download'
      });
      savedPaths.push(savedPath);
      filesGenerated++;
      chaptersBeforeJob += job.chapters.length;
      appendLog(`Arquivo salvo: ${savedPath} (${(outBlob.size / 1024).toFixed(1)} KB, ${exportedChapterCount} caps)`);
    }

    if (allPackagedChapters.length > 0) {
      await state.onLibraryUpdateAfterExport?.(allPackagedChapters);
    }
    if (sampledNodeArrays.length >= 2) {
      const repeatedBoilerplate = detectRepeatedChapterBoilerplate(sampledNodeArrays, {
        existingPatterns: state.options.customStripPatterns
      });
      if (repeatedBoilerplate.length > 0) {
        state.smartDiagnostics = {
          ...(state.smartDiagnostics || {}),
          repeatedBoilerplate
        };
        appendLog(
          `[SMART] Detectadas ${repeatedBoilerplate.length} linha(s) repetida(s) entre capítulos — sugestão disponível no Assistente.`,
          'info'
        );
        renderSmartAssistant();
      }
    }
    await persistSessionSnapshot();
    await state.onCacheChanged?.();

    const elapsedSec = ((Date.now() - packStartedAt) / 1000).toFixed(1);
    appendLog(
      `[DONE] Finalizado em ${elapsedSec}s: ${filesGenerated} arquivo(s), ${totalOkChapters} OK (${cacheHits} do cache, ${networkFetchCount} baixados), ${totalFailedChapters} falhas, ${imageWarnings.length} avisos de mídia.`,
      totalFailedChapters > 0 ? 'warn' : 'info'
    );

    $('progress-bar').value = 100;
    $('progress-pct').textContent = '100%';
    $('progress-label').textContent = t('progressDone');
    $('progress-detail').textContent = `${filesGenerated} ${extUpper}`;

    const savedLocation = summarizeSavedLocation(savedPaths) || 'Downloads';
    const saveAsPromptHint =
      filesGenerated > 0 && state.options.noSaveAs && !activeDirHandle && !isPrintDelivery && state.lastDownloadBrowserPrompted
        ? ` ${t('msgBrowserSaveAsHint')}`
        : '';
    if (filesGenerated > 0 && totalFailedChapters === 0) {
      showBanner(
        `${t('msgPackComplete', {
          files: filesGenerated,
          ext: extUpper,
          ok: totalOkChapters,
          location: savedLocation
        })}${saveAsPromptHint}`,
        imageWarnings.length > 0 || saveAsPromptHint ? 'info' : 'success'
      );
      showToast(
        t('toastPackDoneMsg', { files: filesGenerated, ext: extUpper, ok: totalOkChapters }),
        imageWarnings.length > 0 ? 'info' : 'success',
        {
          title: isPrintDelivery ? t('toastPdfReadyTitle') : t('toastDownloadDoneTitle'),
          location: savedLocation
        }
      );
    } else if (filesGenerated > 0 && totalFailedChapters > 0) {
      showBanner(
        `${t('msgPackPartialWarning', {
          files: filesGenerated,
          ext: extUpper,
          failed: totalFailedChapters,
          location: savedLocation
        })}${saveAsPromptHint}`,
        'info'
      );
      showToast(
        t('toastPackPartialMsg', { files: filesGenerated, ext: extUpper, failed: totalFailedChapters }),
        'info',
        {
          title: isPrintDelivery ? t('toastPdfReadyTitle') : t('toastDownloadDoneTitle'),
          location: savedLocation
        }
      );
    } else {
      showBanner(t('msgPackAllFailed', { failed: totalFailedChapters }), 'error');
    }
    renderExportReport({
      okCount: totalOkChapters,
      chapterErrors,
      imageWarnings
    });
  } catch (err) {
    await persistSessionSnapshot().catch(() => {});
    await state.onCacheChanged?.().catch(() => {});
    const reportedErr = err.name === 'AbortError' && fatalChapterError ? fatalChapterError : err;
    if (reportedErr.name === 'AbortError') {
      cancelled = true;
      appendLog('Empacotamento cancelado pelo usuário.', 'warn');
      showBanner(t('msgPackCancelled'), 'info');
    } else {
      appendLog(`ERRO durante empacotamento: ${reportedErr.message}`, 'error');
      showBanner(`Erro: ${reportedErr.message}`, 'error');
    }
  } finally {
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    await tabPool.close();
    await clearNavigationHeaderRules();
    state.running = false;
    $('btn-pack-epub').disabled = false;
    updateResetSeriesButtonState();
    if (!state.batchRunning) {
      state.paused = false;
      state.abortController = null;
      $('btn-pause').disabled = true;
      $('btn-cancel').disabled = true;
      $('btn-pause').textContent = t('btnPause');
    }
    renderChaptersTable();
  }
  return { filesGenerated, totalOkChapters, totalFailedChapters, cancelled };
}
