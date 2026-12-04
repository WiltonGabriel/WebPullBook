/**
 * CSS selector auto-detection and interactive live selector validation / boilerplate check UI.
 */
import {
  detectRepeatedChapterBoilerplate,
  downloadAndParseChapter,
  fetchDocumentWithOptions,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl
} from '../../core/parser-engine.js';
import { parserRegistry, resolveParserForChapterUrl } from '../../parsers/index.js';
import { genericHtmlParser } from '../../parsers/generic-html.js';
import { setButtonLabel } from '../icons.js';
import { $, state, t } from '../state.js';
import { appendLog, showBanner } from '../ui/logger.js';
import { readOptionsFromUi, saveOptions } from '../settings/options-storage.js';

export async function handleAutoDetectSelectors() {
  const url = $('starting-url').value.trim();
  if (!url) {
    showBanner(t('msgAutoDetectNoUrl'), 'error');
    return;
  }

  readOptionsFromUi();
  const isSameActiveSeries = Boolean(
    state.metadata?.startingUrl && normalizeUrl(state.metadata.startingUrl) === normalizeUrl(url)
  );
  const useTab = Boolean(state.options.renderWithTab || (isSameActiveSeries && state.seriesRequiresTab));
  const btn = $('btn-auto-detect-selectors');
  btn.disabled = true;
  btn.textContent = t('btnAutoDetectingSelectors');

  try {
    let indexDoc = await fetchDocumentWithOptions(url, {
      renderWithTab: useTab,
      onLog: appendLog
    });
    let scan = genericHtmlParser.suggestSelectors({ indexDoc, targetUrl: url });
    if (scan.listCount === 0 && !useTab) {
      try {
        const renderedDoc = await fetchDocumentWithOptions(url, { renderWithTab: true, onLog: appendLog });
        const renderedScan = genericHtmlParser.suggestSelectors({ indexDoc: renderedDoc, targetUrl: url });
        if (renderedScan.listCount > 0) {
          indexDoc = renderedDoc;
          scan = renderedScan;
        }
      } catch {
        // Keep static result if SPA fallback is unavailable
      }
    }

    const sampleUrl = (isSameActiveSeries ? state.chapters?.[0]?.url : '') || scan.sampleChapterUrl || '';
    let chapterDoc = null;
    if (sampleUrl && sampleUrl !== url) {
      try {
        chapterDoc = await fetchDocumentWithOptions(sampleUrl, {
          renderWithTab: useTab,
          onLog: appendLog
        });
      } catch {
        chapterDoc = null;
      }
    } else if (!scan.listSelector) {
      chapterDoc = indexDoc;
    }

    const fullScan = genericHtmlParser.suggestSelectors({
      indexDoc,
      chapterDoc,
      targetUrl: url
    });

    if (fullScan.listSelector) $('opt-list-selector').value = fullScan.listSelector;
    if (fullScan.contentSelector) $('opt-content-selector').value = fullScan.contentSelector;
    if (fullScan.excludeSelector && !$('opt-exclude-selector').value.trim()) {
      $('opt-exclude-selector').value = fullScan.excludeSelector;
    }

    readOptionsFromUi();
    await saveOptions();
    appendLog(
      `[AUTO] Heurística manual: list="${fullScan.listSelector || '-'}" (${fullScan.listCount}), content="${fullScan.contentSelector || '-'}" (${fullScan.contentChars} chars), exclude="${fullScan.excludeSelector || '-'}"`
    );
    showBanner(
      t('msgAutoDetectResult', {
        listCount: fullScan.listCount,
        contentChars: fullScan.contentChars
      }),
      fullScan.listCount > 0 || fullScan.contentChars > 0 ? 'success' : 'info'
    );
  } catch (err) {
    appendLog(`ERRO na heurística: ${err.message}`, 'error');
    showBanner(t('msgAutoDetectFailed', { error: err.message }), 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = t('btnAutoDetectSelectors');
  }
}

export async function handleTestSelectors({
  resultEl = $('selector-test-result'),
  btn = $('btn-test-selectors'),
  checkBoilerplate = false,
  onBoilerplateUpdated = null
} = {}) {
  const url = $('starting-url').value.trim();
  const setTestResult = (msg) => {
    if (!resultEl) return;
    resultEl.textContent = msg;
    resultEl.classList.remove('hidden');
  };

  if (!url) {
    setTestResult(t('msgTestSelectorsNeedUrl'));
    return;
  }

  readOptionsFromUi();
  const validatorRoot = document.createDocumentFragment();
  for (const rawSel of [
    state.options.customListSelector,
    state.options.customContentSelector,
    state.options.customExcludeSelector
  ]) {
    const sel = String(rawSel || '').trim();
    if (!sel) continue;
    try {
      validatorRoot.querySelectorAll(sel);
    } catch (err) {
      setTestResult(t('msgTestSelectorsInvalidCss', { error: err.message }));
      return;
    }
  }
  for (const rawLine of String(state.options.customStripPatterns || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('/')) continue;
    const rxMatch = line.match(/^\/(.+)\/([a-z]*)$/i);
    if (!rxMatch) {
      setTestResult(t('msgTestSelectorsInvalidRegex', { error: line }));
      return;
    }
    try {
      new RegExp(rxMatch[1], rxMatch[2]);
    } catch (err) {
      setTestResult(t('msgTestSelectorsInvalidRegex', { error: err.message }));
      return;
    }
  }

  if (btn) {
    btn.disabled = true;
    setButtonLabel(btn, t('btnTestingSelectors'));
  }

  try {
    const isSameActiveSeries = Boolean(
      state.metadata?.startingUrl && normalizeUrl(state.metadata.startingUrl) === normalizeUrl(url)
    );
    const useTab = Boolean(state.options.renderWithTab || (isSameActiveSeries && state.seriesRequiresTab));
    const indexDoc = await fetchDocumentWithOptions(url, { renderWithTab: useTab, onLog: appendLog });
    const parser = parserRegistry.detect(indexDoc, url, state.options.parserId || 'auto');

    let listCount = 0;
    const sampleChapters = [];

    if (state.options.customListSelector) {
      const matched = Array.from(indexDoc.querySelectorAll(state.options.customListSelector));
      const seenUrls = new Set();
      for (const el of matched) {
        const anchor = el.matches?.('a[href]') ? el : el.querySelector?.('a[href]');
        const absUrl = anchor ? resolveSafeHttpUrl(anchor.getAttribute('href'), url) : null;
        if (absUrl && !seenUrls.has(absUrl)) {
          seenUrls.add(absUrl);
          if (sampleChapters.length < 2) {
            sampleChapters.push({ url: absUrl, displayTitle: normalizeSpaces(anchor.textContent) || absUrl });
          }
        }
      }
      listCount = seenUrls.size || matched.length;
    } else {
      const collected = parser.collectChapterNodes(indexDoc, url, state.options, {}) || [];
      if (collected.length > 0) {
        listCount = collected.length;
        sampleChapters.push(...collected.slice(0, 2));
      } else if (state.chapters?.length > 0 && isSameActiveSeries) {
        listCount = state.chapters.length;
        sampleChapters.push(...state.chapters.slice(0, 2));
      }
    }

    const sampleTarget = sampleChapters[0] || { url, displayTitle: url };
    const sampleParser = resolveParserForChapterUrl(
      sampleTarget.url,
      parser || genericHtmlParser,
      state.options.parserId || 'auto',
      url
    );
    const effectiveOptions = {
      ...state.options,
      renderWithTab: useTab,
      onLog: appendLog
    };
    const parsed = await downloadAndParseChapter(sampleTarget, sampleParser, effectiveOptions);
    const words = normalizeSpaces((parsed.nodes || []).map((n) => n.textContent || '').join(' '))
      .split(' ')
      .filter(Boolean).length;
    const images = parsed.images?.length || 0;

    if (checkBoilerplate && sampleChapters.length >= 2) {
      try {
        const secondTarget = sampleChapters[1];
        const secondParser = resolveParserForChapterUrl(
          secondTarget.url,
          parser || genericHtmlParser,
          state.options.parserId || 'auto',
          url
        );
        const parsed2 = await downloadAndParseChapter(secondTarget, secondParser, effectiveOptions);
        const repeatedBoilerplate = detectRepeatedChapterBoilerplate([parsed.nodes, parsed2.nodes], {
          existingPatterns: state.options.customStripPatterns
        });
        state.smartDiagnostics = {
          ...(state.smartDiagnostics || {}),
          repeatedBoilerplate
        };
        if (repeatedBoilerplate.length > 0) {
          state.smartAssistantOpen = true;
          appendLog(`[SMART] Detectadas ${repeatedBoilerplate.length} linha(s) repetida(s) entre capítulos amostrados.`, 'info');
        }
        onBoilerplateUpdated?.();
      } catch {
        // Skip optional boilerplate comparison if 2nd sample fails to fetch
      }
    }

    appendLog(
      `[TEST] Seletores: list=${listCount}, sampleWords=${words}, sampleImages=${images} (${sampleTarget.url})`,
      'info'
    );
    setTestResult(t('msgTestSelectorsResult', { listCount, words, images }));
  } catch (err) {
    appendLog(`ERRO ao testar seletores: ${err.message}`, 'error');
    setTestResult(t('msgTestSelectorsFailed', { error: err.message }));
  } finally {
    if (btn) {
      btn.disabled = false;
      setButtonLabel(btn, t('btnTestSelectors'));
    }
  }
}
