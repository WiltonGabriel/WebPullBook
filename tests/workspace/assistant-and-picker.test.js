import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mountRealWorkspaceBody, registerWorkspaceTestHooks } from '../helpers/workspace-env.js';
import { DEFAULT_OPTIONS, resolveExtractionMode, state } from '../../src/workspace/state.js';
import {
  applyExtractionMode,
  populateAiModelSuggestions,
  readOptionsFromUi,
  stripSiteScopedOptions,
  syncOptionsToUi,
  updateAiProviderFieldsUi
} from '../../src/workspace/settings/options-storage.js';
import {
  buildGitHubParserIssueUrl,
  handleSmartAnalyzeWithAi,
  openReportIssueModal,
  renderSmartAssistant,
  resolveReportAutoPrefill,
  wireSmartAssistantEvents
} from '../../src/workspace/assistant/smart-assistant-ui.js';
import { genericHtmlParser } from '../../src/parsers/generic-html.js';
import { novelBinParser } from '../../src/parsers/novelbin.js';
import { wireSettingsIoEvents } from '../../src/workspace/settings/settings-io.js';
import { injectWebPullBookPicker, registerPickerMessageListener } from '../../src/workspace/tabs/tab-picker.js';
import { applyI18nToDom } from '../../src/workspace/i18n.js';

registerWorkspaceTestHooks(beforeEach, afterEach);

function setupPickerTestEnv(bodyHtml) {
  const doc = globalThis.document;
  globalThis.window = doc.defaultView;
  doc.body.innerHTML = bodyHtml;
  const sentMessages = [];
  globalThis.chrome = {
    runtime: {
      sendMessage: async (payload) => {
        sentMessages.push(payload);
      }
    }
  };
  const uiStrings = {
    liveFound: '{count} capítulo(s) destacado(s)',
    confirm: 'Concluir ({count})',
    done: 'Concluir',
    refine: 'Refinar (2º cap.)',
    scopeUp: '+ Escopo',
    scopeDown: '− Escopo',
    secondHint: 'Agora clique no 2º capítulo.',
    noHrefHint: '{count} item(ns) sem link direto.',
    backToApp: 'Colar 1º cap. no WebPullBook',
    pause: 'Pausar seleção',
    resume: 'Retomar seleção',
    pausedHint: 'Seleção pausada — feche anúncios e clique em Retomar seleção.',
    notChapterHint: 'Esse elemento não é um link de capítulo.',
    singleSelected: 'Selecionado: {selector}'
  };
  return { doc, sentMessages, uiStrings };
}

test('Extraction Mode presets sync cleanly, flip to custom on toggle, and strip site-scoped URLs', () => {
  mountRealWorkspaceBody();
  state.options = { ...DEFAULT_OPTIONS };
  syncOptionsToUi();

  applyExtractionMode('manual');
  assert.equal(state.options.extractionMode, 'manual');
  assert.equal(state.options.smartAskAmbiguous, false);
  assert.equal(state.options.crawlNextLinks, false);
  assert.equal(globalThis.document.getElementById('adv-extraction-mode').value, 'manual');
  assert.equal(globalThis.document.getElementById('opt-extraction-mode').value, 'manual');
  assert.equal(globalThis.document.getElementById('opt-crawl-next').disabled, true);

  applyI18nToDom('pt');
  assert.deepEqual(
    Array.from(globalThis.document.querySelectorAll('#adv-extraction-mode option'), (o) => o.textContent),
    ['Automático', 'Assistido', 'Manual', 'Personalizado']
  );
  applyI18nToDom('en');
  assert.deepEqual(
    Array.from(globalThis.document.querySelectorAll('#adv-extraction-mode option'), (o) => o.textContent),
    ['Automatic', 'Assisted', 'Manual', 'Custom']
  );

  applyExtractionMode('assisted');
  assert.equal(state.options.extractionMode, 'assisted');
  assert.equal(state.options.smartAskAmbiguous, true);
  assert.equal(globalThis.document.getElementById('opt-crawl-next').disabled, false);

  globalThis.document.getElementById('opt-smart-include-sidebar').checked = false;
  readOptionsFromUi({ markExtractionCustom: true });
  assert.equal(resolveExtractionMode(state.options), 'custom');
  assert.equal(state.options.extractionMode, 'custom');

  const stripped = stripSiteScopedOptions({
    ...state.options,
    smartFirstChapterUrl: 'https://book.example/c1',
    smartSecondChapterUrl: 'https://book.example/c2',
    customNextSelector: 'a.next-ep'
  });
  assert.equal(stripped.smartFirstChapterUrl, '');
  assert.equal(stripped.smartSecondChapterUrl, '');
  assert.equal(stripped.customNextSelector, '');
});

test('buildGitHubParserIssueUrl populates 04_parser_support.yml parameters respecting privacy toggle', () => {
  mountRealWorkspaceBody();
  state.metadata.startingUrl = 'https://custom-site.example/series/alpha';
  globalThis.document.getElementById('starting-url').value = 'https://custom-site.example/series/alpha';
  state.chapters = [{ url: 'https://custom-site.example/series/alpha/c1' }];

  const withUrl = new URL(buildGitHubParserIssueUrl({ includeUrl: true }));
  assert.equal(withUrl.searchParams.get('template'), '04_parser_support.yml');
  assert.equal(withUrl.searchParams.get('site_name'), 'custom-site.example');
  assert.equal(withUrl.searchParams.get('index_url'), 'https://custom-site.example/series/alpha');
  assert.equal(withUrl.searchParams.get('chapter_url'), 'https://custom-site.example/series/alpha/c1');

  const withoutUrl = new URL(buildGitHubParserIssueUrl({ includeUrl: false }));
  assert.equal(withoutUrl.searchParams.get('template'), '04_parser_support.yml');
  assert.equal(withoutUrl.searchParams.get('site_name'), null);
  assert.equal(withoutUrl.searchParams.get('index_url'), null);
});

test('1st-chapter URL section lives inside Assistant card for Universal Smart Extractor and hides notice when chapters exist', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  wireSmartAssistantEvents();

  const assistantCard = globalThis.document.getElementById('smart-assistant-card');
  const seedSection = globalThis.document.getElementById('smart-seed-section');
  const notice = globalThis.document.getElementById('smart-seed-required-notice');
  const firstInput = globalThis.document.getElementById('smart-first-url');
  assert.equal(assistantCard.contains(seedSection), true);

  state.chapters = [];
  state.activeParser = genericHtmlParser;
  state.metadata = { ...state.metadata, isMergedTabs: false };
  state.options.smartFirstChapterUrl = '';
  renderSmartAssistant();
  assert.equal(seedSection.classList.contains('hidden'), false);
  assert.equal(notice.classList.contains('hidden'), false);
  assert.equal(notice.textContent.trim(), 'Por favor, coloque também a URL do primeiro capítulo.');

  const EventCtor = globalThis.document.defaultView.Event;
  firstInput.value = 'https://scans.example/series/obra/capitulo-1';
  firstInput.dispatchEvent(new EventCtor('input'));
  assert.equal(notice.classList.contains('hidden'), true);

  firstInput.value = '';
  firstInput.dispatchEvent(new EventCtor('input'));
  assert.equal(notice.classList.contains('hidden'), false);

  state.chapters = [{ url: 'https://scans.example/series/obra/cap-1', displayTitle: 'Cap 1', included: true }];
  renderSmartAssistant();
  assert.equal(notice.classList.contains('hidden'), true);

  state.activeParser = novelBinParser;
  renderSmartAssistant();
  assert.equal(seedSection.classList.contains('hidden'), true);

  state.activeParser = genericHtmlParser;
  state.metadata.isMergedTabs = true;
  renderSmartAssistant();
  assert.equal(seedSection.classList.contains('hidden'), true);
});

test('buildGitHubParserIssueUrl appends AI issueSummary when present in state.aiResult', () => {
  mountRealWorkspaceBody();
  state.metadata.startingUrl = 'https://unsupported.example/series/1';
  state.activeParser = { id: 'generic-html', name: 'Universal Smart Extractor' };
  state.aiResult = {
    ok: false,
    recommendReport: true,
    plan: {
      needsDedicatedParser: true,
      issueSummary: 'Requires authenticated GraphQL cursor pagination'
    }
  };
  const issueUrl = buildGitHubParserIssueUrl({ includeUrl: true });
  const parsed = new URL(issueUrl);
  assert.match(parsed.searchParams.get('notes') || '', /AI analysis: Requires authenticated GraphQL cursor pagination/);
  state.aiResult = null;
});

test('Visual picker Pause lets popup close clicks pass through and isolated non-link hides Paste button', () => {
  const { doc, sentMessages, uiStrings } = setupPickerTestEnv(`
    <div class="popup-modal"><button id="ad-close" type="button">X</button></div>
    <ul class="chapters">
      <li><a href="https://example.com/book/ch-1">Cap 1</a></li>
      <li><a href="https://example.com/book/ch-2">Cap 2</a></li>
    </ul>
  `);
  let popupCloseClicked = false;
  let popupDefaultPrevented = true;
  const closeBtn = doc.getElementById('ad-close');
  closeBtn.addEventListener('click', (e) => {
    popupCloseClicked = true;
    popupDefaultPrevented = e.defaultPrevented;
    doc.querySelector('.popup-modal').remove();
  });

  injectWebPullBookPicker('req_1', 'Clique na lista de capítulos', 'Cancelar', 'list', uiStrings);
  const hud = doc.getElementById('wpb-picker-hud');
  const hudBtns = Array.from(hud.querySelectorAll('button'));
  const findBtn = (label) => hudBtns.find((b) => b.textContent.includes(label));

  const MouseEv = doc.defaultView.MouseEvent;
  closeBtn.dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  assert.equal(popupCloseClicked, false);
  assert.equal(findBtn('Colar 1º cap. no WebPullBook').style.display, 'none');
  assert.match(hud.textContent, /não é um link de capítulo/);

  findBtn('Pausar seleção').click();
  assert.equal(Boolean(findBtn('Retomar seleção')), true);
  closeBtn.dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  assert.equal(popupCloseClicked, true);
  assert.equal(popupDefaultPrevented, false);
  assert.equal(doc.querySelector('.popup-modal'), null);

  findBtn('Retomar seleção').click();
  doc.querySelector('.chapters a').dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  const doneBtn = findBtn('Concluir (2)');
  assert.equal(Boolean(doneBtn), true);
  assert.equal(doneBtn.style.display, '');
  doneBtn.click();

  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].type, 'wpb-selector-picked');
  assert.equal(sentMessages[0].matchedCount, 2);
  assert.equal(sentMessages[0].autoReload, true);
});

test('Visual picker Cancel stays on site tab and content/exclude modes confirm via Done', () => {
  const { doc, sentMessages, uiStrings } = setupPickerTestEnv(`
    <article class="chapter-prose">
      <div class="ad-banner">Banner</div>
      <p>Corpo do texto do capítulo.</p>
    </article>
  `);
  const MouseEv = doc.defaultView.MouseEvent;

  injectWebPullBookPicker('req_content', 'Clique no texto', 'Cancelar', 'content', uiStrings);
  const hudContent = doc.getElementById('wpb-picker-hud');
  doc.querySelector('.chapter-prose').dispatchEvent(new MouseEv('click', { bubbles: true, cancelable: true }));
  assert.equal(sentMessages.length, 0);
  const doneContentBtn = Array.from(hudContent.querySelectorAll('button')).find((b) => b.textContent === 'Concluir');
  assert.equal(doneContentBtn.style.display, '');
  doneContentBtn.click();
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].type, 'wpb-selector-picked');

  let messageListener = null;
  let switchedTabCount = 0;
  mountRealWorkspaceBody();
  globalThis.chrome = {
    runtime: {
      sendMessage: async (payload) => {
        sentMessages.push(payload);
      },
      onMessage: {
        addListener: (fn) => {
          messageListener = fn;
        }
      }
    },
    tabs: {
      getCurrent: (cb) => cb({ id: 99 }),
      update: async () => {
        switchedTabCount++;
      }
    }
  };
  registerPickerMessageListener();
  state.pickerRequest = { requestId: 'req_cancel', field: 'list', tabId: 42 };
  injectWebPullBookPicker('req_cancel', 'Clique na lista', 'Cancelar', 'list', uiStrings);
  const hudCancel = doc.getElementById('wpb-picker-hud');
  const cancelBtn = Array.from(hudCancel.querySelectorAll('button')).find((b) => b.textContent === 'Cancelar');
  cancelBtn.click();
  const cancelMsg = sentMessages.find((m) => m.requestId === 'req_cancel');
  assert.equal(cancelMsg?.type, 'wpb-selector-cancelled');
  messageListener(cancelMsg, { tab: { id: 42 } });
  assert.equal(switchedTabCount, 0);
  assert.equal(state.pickerRequest, null);
});

test('AI Assistant shows dismissible inline notice near Analyze button, disables key for Ollama, and populates model datalist', async () => {
  mountRealWorkspaceBody();
  wireSmartAssistantEvents();
  wireSettingsIoEvents({ applyLanguageChoice: () => {} });

  state.options.aiConsentAccepted = true;
  state.options.aiEnabled = false;
  syncOptionsToUi();
  await handleSmartAnalyzeWithAi();

  const notice = globalThis.document.getElementById('smart-ai-notice');
  const openBtn = globalThis.document.getElementById('btn-smart-open-ai-settings');
  const dismissBtn = globalThis.document.getElementById('btn-dismiss-smart-ai-notice');
  assert.equal(notice.classList.contains('hidden'), false);
  assert.equal(openBtn.classList.contains('hidden'), false);
  assert.match(notice.textContent, /Configurações/);

  openBtn.click();
  assert.equal(notice.classList.contains('hidden'), true);
  assert.equal(globalThis.document.getElementById('tab-btn-advanced').classList.contains('active'), true);
  assert.equal(globalThis.document.getElementById('tab-advanced').classList.contains('hidden'), false);
  assert.equal(globalThis.document.getElementById('ai-settings-details').hasAttribute('open'), true);

  await handleSmartAnalyzeWithAi();
  assert.equal(notice.classList.contains('hidden'), false);
  dismissBtn.click();
  assert.equal(notice.classList.contains('hidden'), true);

  const provEl = globalThis.document.getElementById('opt-ai-provider');
  const keyInput = globalThis.document.getElementById('opt-ai-api-key');
  const keyBtn = globalThis.document.getElementById('btn-save-ai-key');
  const helpEl = globalThis.document.getElementById('ai-provider-help');

  state.options.aiApiKey = '';
  provEl.value = 'ollama';
  updateAiProviderFieldsUi();
  assert.equal(keyInput.disabled, true);
  assert.equal(keyBtn.disabled, true);
  assert.match(helpEl.textContent, /OLLAMA_ORIGINS/);

  provEl.value = 'gemini';
  updateAiProviderFieldsUi();
  assert.equal(keyInput.disabled, false);
  assert.equal(keyBtn.disabled, false);
  assert.equal(keyInput.placeholder, 'AIza...');

  populateAiModelSuggestions(['gemini-3.6-flash', 'gemini-2.5-flash']);
  const opts = Array.from(globalThis.document.querySelectorAll('#opt-ai-model-list option')).map((o) => o.value);
  assert.deepEqual(opts, ['gemini-3.6-flash', 'gemini-2.5-flash']);
});

test('Assistant, AI, and Report buttons stay visible independently and GitHub issue prefill populates domain, title, URLs, and notes accurately', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  wireSmartAssistantEvents();

  const btnAssistant = globalThis.document.getElementById('btn-toggle-smart-assistant');
  const btnAi = globalThis.document.getElementById('btn-toggle-ai-assistant');
  const btnReport = globalThis.document.getElementById('btn-smart-report-issue');
  const cardAssistant = globalThis.document.getElementById('smart-assistant-card');
  const cardAi = globalThis.document.getElementById('ai-assistant-card');

  assert.equal(btnAssistant.classList.contains('hidden'), false);
  assert.equal(btnAi.classList.contains('hidden'), false);
  assert.equal(btnReport.classList.contains('hidden'), false);
  assert.equal(Boolean(cardAssistant.contains(btnReport)), false);
  assert.equal(Boolean(cardAi.contains(btnReport)), false);

  state.smartAssistantOpen = false;
  state.aiAssistantOpen = false;
  renderSmartAssistant();
  assert.equal(cardAssistant.classList.contains('hidden'), true);
  assert.equal(cardAi.classList.contains('hidden'), true);

  btnAssistant.click();
  assert.equal(cardAssistant.classList.contains('hidden'), false);
  assert.equal(cardAi.classList.contains('hidden'), true);
  assert.equal(btnAssistant.getAttribute('aria-pressed'), 'true');
  assert.equal(btnAi.getAttribute('aria-pressed'), 'false');

  btnAi.click();
  assert.equal(cardAssistant.classList.contains('hidden'), false);
  assert.equal(cardAi.classList.contains('hidden'), false);
  assert.equal(btnAi.getAttribute('aria-pressed'), 'true');

  globalThis.document.getElementById('btn-close-ai-assistant').click();
  assert.equal(cardAi.classList.contains('hidden'), true);
  assert.equal(cardAssistant.classList.contains('hidden'), false);

  globalThis.document.getElementById('starting-url').value = 'https://novel-hub.example/series/starlight';
  state.metadata.startingUrl = 'https://novel-hub.example/series/starlight';
  state.activeParser = genericHtmlParser;
  state.smartDiagnostics = { reason: 'js_chapter_rows_need_seed', autoSeedUrl: 'https://novel-hub.example/series/starlight/cap-1' };
  state.chapters = [];
  state.aiResult = null;

  const prefill = resolveReportAutoPrefill();
  assert.equal(prefill.domain, 'novel-hub.example');
  assert.equal(prefill.firstChap, 'https://novel-hub.example/series/starlight/cap-1');

  const urlWithSeed = new URL(buildGitHubParserIssueUrl({ includeUrl: true }));
  assert.equal(urlWithSeed.searchParams.get('title'), '[Parser]: novel-hub.example');
  assert.equal(urlWithSeed.searchParams.get('site_name'), 'novel-hub.example');
  assert.equal(urlWithSeed.searchParams.get('generic_test'), 'Yes - failed completely');
  assert.equal(urlWithSeed.searchParams.get('chapter_url'), 'https://novel-hub.example/series/starlight/cap-1');

  state.activeParser = { id: 'madara-theme', name: 'Madara WordPress Theme' };
  state.smartDiagnostics = null;
  state.chapters = [{ url: 'https://novel-hub.example/series/starlight', status: 'error' }, { url: 'https://novel-hub.example/series/starlight/ch-2', status: 'error' }];
  const urlDedicated = new URL(buildGitHubParserIssueUrl({ includeUrl: true }));
  assert.equal(urlDedicated.searchParams.get('request_type'), 'Fix broken existing parser');
  assert.equal(urlDedicated.searchParams.get('generic_test'), 'No');
  assert.equal(urlDedicated.searchParams.get('chapter_url'), 'https://novel-hub.example/series/starlight/ch-2');
  assert.match(urlDedicated.searchParams.get('notes') || '', /Chapters detected: 2 \(2 failed\)/);

  const urlPrivate = new URL(buildGitHubParserIssueUrl({ includeUrl: false }));
  assert.equal(urlPrivate.searchParams.get('title'), null);
  assert.equal(urlPrivate.searchParams.get('site_name'), null);
  assert.equal(urlPrivate.searchParams.get('index_url'), null);
  assert.equal(urlPrivate.searchParams.get('chapter_url'), null);

  openReportIssueModal();
  assert.equal(globalThis.document.getElementById('report-index-url').value, 'https://novel-hub.example/series/starlight');
  assert.equal(globalThis.document.getElementById('report-chapter-url').value, 'https://novel-hub.example/series/starlight/ch-2');
  assert.match(globalThis.document.getElementById('report-prefill-summary').textContent, /novel-hub\.example/);
});

test('AI result card renders start/end preview, button explanation, and paginated View more modal across pages', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');

  const previewDialog = globalThis.document.getElementById('ai-preview-modal');
  const EventCtor = globalThis.document.defaultView.Event;
  previewDialog.showModal = () => previewDialog.setAttribute('open', '');
  previewDialog.close = (val) => {
    previewDialog.returnValue = val || '';
    previewDialog.removeAttribute('open');
    previewDialog.dispatchEvent(new EventCtor('close'));
  };

  wireSmartAssistantEvents();

  const chapters = Array.from({ length: 60 }, (_, idx) => ({
    url: `https://example.org/cap-${idx + 1}`,
    numText: String(idx + 1),
    titleText: `Capítulo ${idx + 1}`,
    dateText: '',
    displayTitle: `Capítulo ${idx + 1}`,
    volume: 'Volume 01',
    included: true
  }));

  state.aiAssistantOpen = true;
  state.aiResult = {
    ok: true,
    plan: {
      strategy: 'css_links',
      listSelector: '.toc a',
      contentSelector: '.chapter-body',
      excludeSelector: '',
      nextSelector: '',
      requiresTabRender: false,
      explanation: 'Lista principal limpa.'
    },
    validation: {
      valid: true,
      chapters,
      contentChars: 4200,
      filteredNoiseCount: 60,
      reorderedToAscending: true
    }
  };

  renderSmartAssistant();

  const cardText = globalThis.document.getElementById('ai-result-area').textContent;
  assert.match(cardText, /#1 Capítulo 1/);
  assert.match(cardText, /#60 Capítulo 60/);
  assert.match(cardText, /Ordem crescente/);
  assert.match(cardText, /60 link\(s\) extra\(s\) ignorado\(s\)/);
  assert.match(cardText, /Regras por Domínio/);

  const viewMoreBtn = globalThis.document.getElementById('btn-smart-ai-view-more');
  assert.ok(viewMoreBtn);
  assert.match(viewMoreBtn.textContent, /Ver mais \(60\)/);

  viewMoreBtn.click();
  assert.equal(previewDialog.hasAttribute('open'), true);
  assert.match(globalThis.document.getElementById('ai-preview-page-info').textContent, /Página 1 de 3/);
  assert.equal(globalThis.document.querySelectorAll('#ai-preview-list .ai-preview-item').length, 25);

  globalThis.document.getElementById('btn-ai-preview-next').click();
  assert.match(globalThis.document.getElementById('ai-preview-page-info').textContent, /Página 2 de 3/);
  assert.match(globalThis.document.getElementById('ai-preview-list').textContent, /Capítulo 26/);

  const pageSelect = globalThis.document.getElementById('ai-preview-page-select');
  pageSelect.value = '3';
  pageSelect.dispatchEvent(new EventCtor('change', { bubbles: true }));
  assert.match(globalThis.document.getElementById('ai-preview-page-info').textContent, /Página 3 de 3/);
  assert.equal(globalThis.document.querySelectorAll('#ai-preview-list .ai-preview-item').length, 10);
  assert.match(globalThis.document.getElementById('ai-preview-list').textContent, /Capítulo 60/);

  assert.ok(globalThis.document.querySelector('#tab-advanced .settings-layout'));
  assert.equal(globalThis.document.querySelectorAll('#tab-advanced #settings-nav .settings-nav-item').length, 9);
});

test('AI Refine button appears when an AI result exists and sends previousPlan with live step progress', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  wireSmartAssistantEvents();

  state.chapters = [];
  state.smartDiagnostics = null;
  state.aiRunning = false;
  state.options.smartFirstChapterUrl = '';

  const refineBtn = globalThis.document.getElementById('btn-smart-ai-refine');
  assert.equal(refineBtn.classList.contains('hidden'), true);

  state.options.aiConsentAccepted = true;
  state.options.aiEnabled = true;
  state.options.aiProvider = 'ollama';
  syncOptionsToUi();

  globalThis.document.getElementById('starting-url').value = 'https://refine.example/book';
  state.metadata.startingUrl = 'https://refine.example/book';

  const indexDoc = new globalThis.DOMParser().parseFromString(
    '<!doctype html><html><body><ul class="toc"><li><a href="/c/1">Ch 1</a></li><li><a href="/c/2">Ch 2</a></li></ul></body></html>',
    'text/html'
  );
  state.pageDomCache.set('https://refine.example/book', indexDoc);

  state.aiAssistantOpen = true;
  state.aiResult = {
    ok: true,
    stepsUsed: 2,
    plan: {
      strategy: 'css_links',
      listSelector: '.toc a',
      titleExcludeSelector: '.date',
      urlExcludeRegex: '/pdf/'
    },
    validation: {
      valid: true,
      chapters: [
        { url: 'https://refine.example/c/1', displayTitle: 'Ch 1' },
        { url: 'https://refine.example/c/2', displayTitle: 'Ch 2' }
      ],
      contentChars: 0,
      filteredNoiseCount: 0,
      reorderedToAscending: false
    }
  };

  renderSmartAssistant();
  assert.equal(refineBtn.classList.contains('hidden'), false);
  assert.match(globalThis.document.getElementById('ai-result-area').textContent, /2 etapas/);

  let seenPrompt = '';
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    seenPrompt = body.messages[1].content;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        message: {
          content: JSON.stringify({
            supported: true,
            needsDedicatedParser: false,
            strategy: 'css_links',
            listSelector: '.toc a',
            excludeSelector: '.translator-note',
            explanation: 'Refined with excludeSelector.'
          })
        }
      }),
      text: async () => '{}'
    };
  };

  try {
    globalThis.document.getElementById('smart-ai-hint').value = 'Remova .translator-note';
    refineBtn.click();
    const deadline = Date.now() + 2000;
    while (state.aiRunning && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    globalThis.fetch = prevFetch;
  }

  assert.match(seenPrompt, /Previous plan to refine/);
  assert.equal(state.aiResult.ok, true);
  assert.equal(state.aiResult.plan.excludeSelector, '.translator-note');
});

test('renderSmartAssistant shows aiBadgeFallbackModel badge when fallbackModelUsed is present', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  state.aiAssistantOpen = true;
  state.aiResult = {
    ok: true,
    stepsUsed: 1,
    fallbackModelUsed: 'gemini-2.5-flash',
    plan: {
      strategy: 'css_links',
      listSelector: '.toc a'
    },
    validation: {
      valid: true,
      chapters: [
        { url: 'https://fb.example/c/1', displayTitle: 'Ch 1' },
        { url: 'https://fb.example/c/2', displayTitle: 'Ch 2' }
      ],
      contentChars: 500,
      filteredNoiseCount: 0,
      reorderedToAscending: false
    }
  };
  renderSmartAssistant();
  assert.match(globalThis.document.getElementById('ai-result-area').textContent, /Fallback: gemini-2\.5-flash/);
});
