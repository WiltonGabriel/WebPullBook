import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/dom-env.js';
import {
  analyzePageWithAi,
  assertSafeAiEndpointUrl,
  buildAiDomDigest,
  executeAiToolCall,
  listAiProviderModels,
  testAiProviderConnection,
  validateAiExtractionPlan
} from '../../src/core/parser-engine.js';

let restoreDom;

beforeEach(() => {
  restoreDom = installDomGlobals();
});

afterEach(() => {
  restoreDom?.();
});

function parseHtml(html) {
  return new globalThis.DOMParser().parseFromString(html, 'text/html');
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => data,
    text: async () => JSON.stringify(data)
  };
}

test('assertSafeAiEndpointUrl permits HTTPS and loopback HTTP, rejects remote HTTP and non-HTTP schemes', () => {
  assert.equal(
    assertSafeAiEndpointUrl('', 'gemini'),
    'https://generativelanguage.googleapis.com/v1beta'
  );
  assert.equal(assertSafeAiEndpointUrl('http://localhost:11434/', 'ollama'), 'http://localhost:11434');
  assert.equal(assertSafeAiEndpointUrl('http://127.0.0.1:1234/v1/', 'local-openai'), 'http://127.0.0.1:1234/v1');
  assert.equal(assertSafeAiEndpointUrl('http://[::1]:11434', 'ollama'), 'http://[::1]:11434');

  assert.throws(() => assertSafeAiEndpointUrl('http://api.example.com/v1', 'openai'), /HTTPS/i);
  assert.throws(() => assertSafeAiEndpointUrl('file:///etc/passwd', 'gemini'), /HTTPS/i);
  assert.throws(() => assertSafeAiEndpointUrl('javascript:alert(1)', 'gemini'), /HTTPS/i);
});

test('buildAiDomDigest captures structure and userHint without leaking script bodies or full chapter prose', () => {
  const indexDoc = parseHtml(`<!doctype html><html><head><title>Novel Alpha</title></head><body>
    <main>
      <h1>Novel Alpha</h1>
      <script>window.SECRET_TOKEN = "do-not-leak-script";</script>
      <a href="/series/alpha/cap-1" class="cta-start">Começar a ler</a>
      <ul class="chap-list">
        <li><a href="/series/alpha/cap-1">Capítulo 1</a></li>
        <li><a href="/series/alpha/cap-2">Capítulo 2</a></li>
        <li><a href="/series/alpha/cap-3">Capítulo 3</a></li>
      </ul>
    </main>
  </body></html>`);
  const longProse = 'Era uma manhã tranquila na vila dos leitores. '.repeat(40);
  const chapterDoc = parseHtml(`<!doctype html><html><head><title>Capítulo 1</title></head><body>
    <article class="reading-body">
      <h1>Capítulo 1</h1>
      <p>${longProse}</p>
      <p>Segundo parágrafo da história com detalhes suficientes.</p>
      <a class="next-btn" href="/series/alpha/cap-2">Próximo</a>
    </article>
  </body></html>`);

  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl: 'https://novel.example/series/alpha',
    chapterDoc,
    chapterUrl: 'https://novel.example/series/alpha/cap-1',
    userHint: 'Ignore notas do tradutor no fim'
  });

  const serialized = JSON.stringify(digest);
  assert.equal(serialized.includes('do-not-leak-script'), false);
  assert.equal(serialized.includes(longProse), false);
  assert.equal(digest.userHint, 'Ignore notas do tradutor no fim');
  assert.equal(digest.index.ctaLinks.length >= 1, true);
  assert.equal(digest.index.linkClusters.length >= 1, true);
  assert.equal(digest.chapter.proseCandidates.length >= 1, true);
  assert.equal(digest.chapter.nextCandidates[0].text, 'Próximo');
});

test('buildAiDomDigest marks chapter.renderedByTab when chapterDoc was SPA-rendered', () => {
  const indexDoc = parseHtml('<html><body><main><a href="/ch-1">Ch 1</a><a href="/ch-2">Ch 2</a></main></body></html>');
  const chapterDoc = parseHtml('<html><body><article><p>Dynamic SPA chapter prose.</p></article></body></html>');
  chapterDoc._wpbRenderedByTab = true;
  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl: 'https://spa.example/novel',
    chapterDoc,
    chapterUrl: 'https://spa.example/ch-1'
  });
  assert.equal(digest.chapter.renderedByTab, true);
});

test('analyzePageWithAi sends Gemini request with x-goog-api-key header and validates css_links against real DOM', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <div class="chapters-box">
        <a href="/book/ch-1">Cap 1 - O Início</a>
        <a href="/book/ch-2">Cap 2 - A Jornada</a>
        <a href="/book/ch-3">Cap 3 - O Encontro</a>
      </div>
    </main>
  </body></html>`);
  const chapterDoc = parseHtml(`<!doctype html><html><body>
    <div class="chapter-text"><p>Primeiro parágrafo longo do capítulo um com bastante texto narrativo.</p><p>Segundo parágrafo longo.</p></div>
  </body></html>`);

  const seenCalls = [];
  const mockFetch = async (url, init) => {
    seenCalls.push({ url, init });
    return jsonResponse({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  supported: true,
                  needsDedicatedParser: false,
                  unsupportedReason: '',
                  strategy: 'css_links',
                  listSelector: '.chapters-box a',
                  contentSelector: '.chapter-text',
                  excludeSelector: '.ads',
                  nextSelector: '',
                  firstChapterUrl: 'https://novel.example/book/ch-1',
                  urlTemplate: '',
                  minChapter: null,
                  maxChapter: null,
                  requiresTabRender: false,
                  explanation: 'Lista de capítulos dentro de .chapters-box a.',
                  issueSummary: ''
                })
              }
            ]
          }
        }
      ]
    });
  };

  const res = await analyzePageWithAi({
    provider: 'gemini',
    apiKey: 'AIzaTestSecretKey123',
    model: 'gemini-3.6-flash',
    indexDoc,
    indexUrl: 'https://novel.example/book',
    chapterDoc,
    chapterUrl: 'https://novel.example/book/ch-1',
    fetchImpl: mockFetch
  });

  assert.equal(seenCalls.length, 1);
  assert.equal(
    seenCalls[0].url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent'
  );
  assert.equal(seenCalls[0].url.includes('AIzaTestSecretKey123'), false);
  assert.equal(seenCalls[0].init.headers['x-goog-api-key'], 'AIzaTestSecretKey123');
  const body = JSON.parse(seenCalls[0].init.body);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');

  assert.equal(res.ok, true);
  assert.equal(res.recommendReport, false);
  assert.equal(res.retried, false);
  assert.equal(res.validation.chapters.length, 3);
  assert.deepEqual(res.validation.sampleTitles, ['Cap 1 - O Início', 'Cap 2 - A Jornada', 'Cap 3 - O Encontro']);
  assert.equal(res.validation.contentChars > 50, true);
});

test('analyzePageWithAi supports OpenAI-compatible Bearer auth and self-corrects after 1 DOM validation failure', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <ul class="real-toc">
      <li><a href="/read/1">Capítulo 1</a></li>
      <li><a href="/read/2">Capítulo 2</a></li>
    </ul>
  </body></html>`);

  let callNum = 0;
  const payloads = [
    {
      supported: true,
      needsDedicatedParser: false,
      strategy: 'css_links',
      listSelector: '.non-existent-selector a',
      explanation: 'Palpite inicial incorreto'
    },
    {
      supported: true,
      needsDedicatedParser: false,
      strategy: 'css_links',
      listSelector: '.real-toc a',
      explanation: 'Seletor corrigido para .real-toc a'
    }
  ];

  const seenAuth = [];
  const mockFetch = async (url, init) => {
    seenAuth.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    const reply = payloads[callNum++];
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify(reply) } }]
    });
  };

  const res = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test-token',
    indexDoc,
    indexUrl: 'https://book.example/series',
    fetchImpl: mockFetch
  });

  assert.equal(callNum, 2);
  assert.equal(seenAuth[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(seenAuth[0].auth, 'Bearer sk-test-token');
  assert.equal(seenAuth[0].body.response_format.type, 'json_object');
  assert.match(seenAuth[1].body.messages[1].content, /failed local DOM validation/i);
  assert.equal(res.retried, true);
  assert.equal(res.ok, true);
  assert.equal(res.validation.chapters.length, 2);
});

test('analyzePageWithAi calls Ollama /api/chat locally and surfaces CORS OLLAMA_ORIGINS hint on network failure', async () => {
  const indexDoc = parseHtml('<html><body><a href="/c/1">Ch 1</a><a href="/c/2">Ch 2</a></body></html>');
  let capturedUrl = '';
  let capturedFormat = '';

  const res = await analyzePageWithAi({
    provider: 'ollama',
    indexDoc,
    indexUrl: 'https://local-test.example/',
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedFormat = JSON.parse(init.body).format;
      return jsonResponse({
        message: {
          content: JSON.stringify({
            supported: true,
            needsDedicatedParser: false,
            strategy: 'css_links',
            listSelector: 'a',
            explanation: 'Links diretos na página.'
          })
        }
      });
    }
  });
  assert.equal(capturedUrl, 'http://localhost:11434/api/chat');
  assert.equal(capturedFormat, 'json');
  assert.equal(res.ok, true);

  await assert.rejects(
    () =>
      testAiProviderConnection({
        provider: 'ollama',
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        }
      }),
    /OLLAMA_ORIGINS/
  );
});

test('analyzePageWithAi stops immediately without retry and sets recommendReport when needsDedicatedParser is true', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <div class="js-chapter-row">CAP. 1</div>
    <div class="js-chapter-row">CAP. 2</div>
    <div class="js-chapter-row">CAP. 3</div>
  </body></html>`);

  let calls = 0;
  const res = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-abc',
    indexDoc,
    indexUrl: 'https://spa-locked.example/series/1',
    fetchImpl: async () => {
      calls++;
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                supported: false,
                needsDedicatedParser: true,
                unsupportedReason: 'Os capítulos usam botões JavaScript com IDs aleatórios sem URL previsível.',
                strategy: 'unsupported',
                explanation: 'O WebPullBook não tem uma URL semente ou API dedicada para resolver UUIDs.',
                issueSummary: 'Site usa botões JS com UUID opaco na listagem e requer parser dedicado.'
              })
            }
          }
        ]
      });
    }
  });

  assert.equal(calls, 1);
  assert.equal(res.retried, false);
  assert.equal(res.ok, false);
  assert.equal(res.recommendReport, true);
  assert.equal(res.plan.issueSummary, 'Site usa botões JS com UUID opaco na listagem e requer parser dedicado.');
});

test('testAiProviderConnection verifies remote provider health', async () => {
  const res = await testAiProviderConnection({
    provider: 'local-openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'qwen',
    fetchImpl: async () => jsonResponse({ choices: [{ message: { content: '{"ok": true}' } }] })
  });
  assert.deepEqual(res, {
    ok: true,
    provider: 'local-openai',
    endpoint: 'http://127.0.0.1:1234/v1',
    model: 'qwen',
    availableModels: [],
    autoFilledModel: false
  });
});

test('listAiProviderModels filters non-text models and testAiProviderConnection auto-fills model and preserves clean 503 messages', async () => {
  const geminiListed = await listAiProviderModels({
    provider: 'gemini',
    apiKey: 'AIzaTestKey',
    fetchImpl: async () =>
      jsonResponse({
        models: [
          { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }
        ]
      })
  });
  assert.deepEqual(geminiListed.models, ['gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-2.5-pro']);
  assert.equal(geminiListed.recommendedModel, 'gemini-2.5-flash');

  // Ollama auto-fills first local model when configured model is empty or absent
  const ollamaConn = await testAiProviderConnection({
    provider: 'ollama',
    model: '',
    fetchImpl: async (url) => {
      if (url.endsWith('/api/tags')) {
        return jsonResponse({ models: [{ name: 'llama3.2:latest' }, { name: 'qwen2.5:7b' }] });
      }
      return jsonResponse({ message: { content: '{"ok": true}' } });
    }
  });
  assert.equal(ollamaConn.ok, true);
  assert.equal(ollamaConn.model, 'llama3.2:latest');
  assert.equal(ollamaConn.autoFilledModel, true);
  assert.deepEqual(ollamaConn.availableModels, ['llama3.2:latest', 'qwen2.5:7b']);

  // Gemini 503 overload preserves full clean error message AND attaches availableModels
  let capturedErr = null;
  try {
    await testAiProviderConnection({
      provider: 'gemini',
      apiKey: 'AIzaTestKey',
      model: 'gemini-3.6-flash',
      fetchImpl: async (url) => {
        if (url.endsWith('/models')) {
          return jsonResponse({
            models: [
              { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }
            ]
          });
        }
        return jsonResponse(
          {
            error: {
              code: 503,
              message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
              status: 'UNAVAILABLE'
            }
          },
          503
        );
      }
    });
  } catch (err) {
    capturedErr = err;
  }
  assert.ok(capturedErr);
  assert.equal(
    capturedErr.message,
    'Google Gemini HTTP 503 (UNAVAILABLE): This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'
  );
  assert.deepEqual(capturedErr.availableModels, ['gemini-2.5-flash', 'gemini-3.6-flash']);
});

test('buildAiDomDigest flags multi-link rows, action links, and last samples; validator triggers retry and normalizes descending order', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <div class="bixbox bxcl">
        <ul>
          <li><a href="/war-queen-capitulo-3/">Vol. 1 Cap. 3</a> <a href="/war-queen-capitulo-3/pdf/"></a></li>
          <li><a href="/war-queen-capitulo-2/">Vol. 1 Cap. 2</a> <a href="/war-queen-capitulo-2/pdf/"></a></li>
          <li><a href="/war-queen-capitulo-1/">Vol. 1 Cap. 1</a> <a href="/war-queen-capitulo-1/pdf/"></a></li>
        </ul>
      </div>
    </main>
  </body></html>`);

  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl: 'https://novel.example/series/war-queen',
    existingExtraction: {
      parserId: 'wp-lightnovel',
      parserName: 'WordPress Novel Theme (Auto)',
      isDedicatedParser: true,
      chapterCount: 3
    }
  });

  const cluster = digest.index.linkClusters[0];
  assert.equal(cluster.multiLinkRows, true);
  assert.equal(cluster.actionLinkCount, 3);
  assert.equal(cluster.emptyTextCount, 3);
  assert.equal(cluster.distinctTemplates.length, 2);
  assert.ok(cluster.primaryLinkSelectorHint.includes('li > a:first-of-type'));
  assert.ok(Array.isArray(cluster.sampleLast) && cluster.sampleLast.length >= 1);
  assert.equal(digest.existingExtraction.isDedicatedParser, true);

  let callCount = 0;
  const res = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test-123',
    indexDoc,
    indexUrl: 'https://novel.example/series/war-queen',
    fetchImpl: async () => {
      callCount++;
      const selector = callCount === 1 ? 'div.bixbox.bxcl ul a[href]' : 'div.bixbox.bxcl ul li > a:first-of-type';
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                supported: true,
                needsDedicatedParser: false,
                strategy: 'css_links',
                listSelector: selector,
                explanation: 'Primary chapter links inside list items.'
              })
            }
          }
        ]
      });
    }
  });

  assert.equal(callCount, 2);
  assert.equal(res.retried, true);
  assert.equal(res.ok, true);
  assert.equal(res.validation.reorderedToAscending, true);
  assert.deepEqual(
    res.validation.chapters.map((c) => c.displayTitle),
    ['Vol. 1 Cap. 1', 'Vol. 1 Cap. 2', 'Vol. 1 Cap. 3']
  );
  assert.equal(res.validation.firstChapterTitle, 'Vol. 1 Cap. 1');
  assert.equal(res.validation.lastChapterTitle, 'Vol. 1 Cap. 3');
});

test('Agentic AI loop inspects HTML, detects trailing dates in test_rule, submits Declarative Rule v2, and supports Refine with previousPlan', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <div class="bixbox bxcl">
        <ul>
          <li>
            <a href="/novel-cap-2/">
              <span class="epl-num">Cap. 2</span>
              <span class="epl-title">A Floresta</span>
              <span class="epl-date">junho 21, 2026</span>
            </a>
            <a href="/novel-cap-2/pdf/"></a>
          </li>
          <li>
            <a href="/novel-cap-1/">
              <span class="epl-num">Cap. 1</span>
              <span class="epl-title">O Portal</span>
              <span class="epl-date">junho 21, 2026</span>
            </a>
            <a href="/novel-cap-1/pdf/"></a>
          </li>
        </ul>
      </div>
    </main>
  </body></html>`);

  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl: 'https://novel.example/series/portal'
  });
  assert.match(digest.index.linkClusters[0].sampleFirstHtml || '', /class="epl-date"/);

  const progressEvents = [];
  const geminiBodies = [];
  let turn = 0;
  const agenticReplies = [
    {
      action: 'inspect_html',
      target: 'index',
      selector: 'div.bixbox.bxcl ul li',
      limit: 2
    },
    {
      action: 'test_rule',
      rule: {
        listSelector: 'div.bixbox.bxcl ul li',
        urlExcludeRegex: '/pdf/',
        titleExcludeSelector: ''
      }
    },
    {
      action: 'submit_rule',
      plan: {
        supported: true,
        needsDedicatedParser: false,
        strategy: 'css_links',
        listSelector: 'div.bixbox.bxcl ul li',
        urlExcludeRegex: '/pdf/',
        titleSelector: '.epl-num, .epl-title',
        titleExcludeSelector: '.epl-date',
        chapterOrder: 'auto',
        explanation: 'Exclui links /pdf/ e datas .epl-date.'
      }
    }
  ];

  const res = await analyzePageWithAi({
    provider: 'gemini',
    apiKey: 'AIzaTestKey',
    indexDoc,
    indexUrl: 'https://novel.example/series/portal',
    onProgress: (info) => progressEvents.push(info),
    fetchImpl: async (_url, init) => {
      geminiBodies.push(JSON.parse(init.body));
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: JSON.stringify(agenticReplies[turn++]) }] } }]
      });
    }
  });

  assert.equal(turn, 3);
  assert.equal(res.ok, true);
  assert.equal(res.stepsUsed, 3);
  assert.equal(res.toolTrace.length, 2);
  assert.equal(progressEvents.some((e) => e.action === 'inspect_html'), true);
  assert.equal(progressEvents.some((e) => e.action === 'test_rule'), true);

  // Turn 2 received HTML from inspect_html; Turn 3 received test_rule suspiciousTitles with junho 21, 2026
  assert.equal(geminiBodies[1].contents[1].role, 'model');
  assert.match(geminiBodies[1].contents[2].parts[0].text, /epl-date/);
  assert.match(geminiBodies[2].contents[4].parts[0].text, /suspiciousTitles/);
  assert.match(geminiBodies[2].contents[4].parts[0].text, /junho 21, 2026/);

  assert.deepEqual(
    res.validation.chapters.map((c) => ({ title: c.displayTitle, url: c.url })),
    [
      { title: 'Cap. 1 O Portal', url: 'https://novel.example/novel-cap-1/' },
      { title: 'Cap. 2 A Floresta', url: 'https://novel.example/novel-cap-2/' }
    ]
  );

  // Iterative refinement passes previousPlan cleanly
  let refinePromptSeen = '';
  const refined = await analyzePageWithAi({
    provider: 'ollama',
    indexDoc,
    indexUrl: 'https://novel.example/series/portal',
    previousPlan: res.plan,
    userHint: 'Mantenha apenas Cap. 1 e 2',
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      refinePromptSeen = body.messages[1].content;
      return jsonResponse({
        message: {
          content: JSON.stringify({
            ...res.plan,
            excludeSelector: '.translator-note'
          })
        }
      });
    }
  });
  assert.match(refinePromptSeen, /Previous plan to refine/);
  assert.equal(refined.ok, true);
  assert.equal(refined.plan.excludeSelector, '.translator-note');
});

test('analyzePageWithAi maps request timeouts cleanly, supports AbortController cancel, and emits [AI] debug logs', async () => {
  const indexDoc = parseHtml('<!doctype html><html><body><ul class="toc"><li><a href="/1">1</a></li><li><a href="/2">2</a></li></ul></body></html>');

  await assert.rejects(
    () =>
      analyzePageWithAi({
        provider: 'gemini',
        apiKey: 'AIzaTestKey',
        model: 'gemini-3.6-flash',
        indexDoc,
        indexUrl: 'https://slow.example/book',
        timeoutMs: 120,
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const e = new Error('signal is aborted without reason');
              e.name = 'AbortError';
              reject(e);
            });
          })
      }),
    /timed out after \d+s waiting for "gemini-3\.6-flash"/i
  );

  const ac = new AbortController();
  setTimeout(() => ac.abort(), 30);
  let cancelErr = null;
  try {
    await analyzePageWithAi({
      provider: 'gemini',
      apiKey: 'AIzaTestKey',
      indexDoc,
      indexUrl: 'https://slow.example/book',
      signal: ac.signal,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const e = new Error('signal is aborted without reason');
            e.name = 'AbortError';
            reject(e);
          });
        })
    });
  } catch (err) {
    cancelErr = err;
  }
  assert.ok(cancelErr);
  assert.equal(cancelErr.name, 'AbortError');
  assert.equal(cancelErr.isUserCancel, true);

  const logs = [];
  await analyzePageWithAi({
    provider: 'ollama',
    indexDoc,
    indexUrl: 'https://fast.example/book',
    onLog: (msg, level) => logs.push({ msg, level }),
    fetchImpl: async () =>
      jsonResponse({
        message: {
          content: JSON.stringify({
            supported: true,
            needsDedicatedParser: false,
            strategy: 'css_links',
            listSelector: '.toc a'
          })
        }
      })
  });
  assert.equal(logs.some((l) => /\[AI\] Digest:/.test(l.msg) && l.level === 'debug'), true);
  assert.equal(logs.some((l) => /\[AI\] Etapa 1\/\d+:/.test(l.msg) && l.level === 'debug'), true);
});

test('AI digest and validator never suggest or override book covers', () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <h1 class="book-title">Título Teste</h1>
    <div class="thumb"><img src="/img/wrong-cover.jpg" alt="Cover"></div>
    <ul class="toc"><li><a href="/c/1">Ch 1</a></li><li><a href="/c/2">Ch 2</a></li></ul>
  </body></html>`);

  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl: 'https://cover.example/book'
  });
  assert.equal(Object.hasOwn(digest.index.metadataHints || {}, 'coverSelector'), false);

  const val = validateAiExtractionPlan(
    {
      supported: true,
      needsDedicatedParser: false,
      strategy: 'css_links',
      listSelector: '.toc a',
      bookTitleSelector: 'h1.book-title',
      coverSelector: '.thumb img'
    },
    { indexDoc, indexUrl: 'https://cover.example/book' }
  );
  assert.equal(val.valid, true);
  assert.equal(val.plan.coverSelector, '');
  assert.equal(val.metadata.title, 'Título Teste');
  assert.equal(val.metadata.coverUrl, undefined);
  assert.equal(val.metadata.coverThumbUrl, undefined);
});

test('AI validation and test_rule reject truncated contentSelector and trigger self-correction against baseline', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <ul class="toc">
      <li><a href="https://novel.example/ch-1">Chapter 1</a></li>
      <li><a href="https://novel.example/ch-2">Chapter 2</a></li>
    </ul>
  </body></html>`);
  const fullBody = Array.from({ length: 12 }, (_, i) =>
    `<p>Paragraph ${i + 1}: This is substantial narrative prose inside the actual chapter body with enough detail to exceed six hundred characters cleanly.</p>`
  ).join('');
  const chapterDoc = parseHtml(`<!doctype html><html><body>
    <div class="chapter-summary"><p>Brief 80-char teaser note before the real text starts.</p></div>
    <article class="chapter-body">${fullBody}</article>
  </body></html>`);

  const toolOut = await executeAiToolCall(
    {
      action: 'test_rule',
      rule: { listSelector: '.toc a', contentSelector: '.chapter-summary' }
    },
    { indexDoc, indexUrl: 'https://novel.example/book', chapterDoc, chapterUrl: 'https://novel.example/ch-1' }
  );
  assert.equal(toolOut.ok, false);
  assert.equal(toolOut.chapterPreview.baselineChars > 1000, true);
  assert.equal(toolOut.errors.some((e) => /captured only \d+ chars/.test(e)), true);

  let attempt = 0;
  const res = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book',
    chapterDoc,
    chapterUrl: 'https://novel.example/ch-1',
    fetchImpl: async () => {
      attempt++;
      const bad = {
        supported: true,
        needsDedicatedParser: false,
        strategy: 'css_links',
        listSelector: '.toc a',
        contentSelector: '.chapter-summary'
      };
      const good = {
        supported: true,
        needsDedicatedParser: false,
        strategy: 'css_links',
        listSelector: '.toc a',
        contentSelector: '.chapter-body'
      };
      return jsonResponse({
        choices: [{ message: { content: JSON.stringify(attempt === 1 ? bad : good) } }]
      });
    }
  });

  assert.equal(attempt, 2);
  assert.equal(res.retried, true);
  assert.equal(res.ok, true);
  assert.equal(res.plan.contentSelector, '.chapter-body');
  assert.equal(res.validation.contentChars > 1000, true);
});

test('callAiProvider retries transient HTTP 503 and succeeds on recovery', async () => {
  const { callAiProvider } = await import('../../src/core/ai/ai-client.js');
  let calls = 0;
  const parsed = await callAiProvider({
    provider: 'gemini',
    apiKey: 'AIzaTestKey',
    model: 'gemini-3.6-flash',
    systemPrompt: 'sys',
    userPrompt: 'usr',
    maxRetries: 2,
    retryDelayMs: 1,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) {
        return jsonResponse({ error: { code: 503, message: 'High demand', status: 'UNAVAILABLE' } }, 503);
      }
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"ok": true}' }] } }]
      });
    }
  });
  assert.equal(calls, 2);
  assert.deepEqual(parsed, { ok: true });
});

test('AI digest handles >600 links and div prose; test_rule dry-runs stripPatterns and guards over-stripping', async () => {
  const manyLinks = Array.from({ length: 700 }, (_, i) => `<a href="/reader/${i + 1}">Chapter ${i + 1}</a>`).join('');
  const indexDoc = new DOMParser().parseFromString(`<html><body><main><div class="chapter">${manyLinks}</div></main></body></html>`, 'text/html');
  const chBody = Array.from(
    { length: 8 },
    (_, i) => `<div id="paragraph-${i}" role="button"><span>Paragraph ${i} with enough readable prose, commas, and clear dialogue for testing.</span></div>`
  ).join('');
  const chapterDoc = new DOMParser().parseFromString(
    `<html><body><article id="chapter-body">${chBody}<p>Translator Note: Join our Discord!</p></article></body></html>`,
    'text/html'
  );

  const digest = buildAiDomDigest({
    indexDoc,
    indexUrl: 'https://example.com/page/1',
    chapterDoc,
    chapterUrl: 'https://example.com/reader/1'
  });
  assert.ok(digest.index.linkClusters.some((c) => c.count === 700), 'Digest must keep clusters up to 5000 links');
  assert.ok(digest.chapter.proseCandidates.length >= 1, 'Digest must surface div-paragraph prose candidates');

  const safeStrip = await executeAiToolCall(
    {
      action: 'test_rule',
      rule: {
        listSelector: '.chapter a',
        contentSelector: '#chapter-body',
        stripPatterns: 'Translator Note: Join our Discord!'
      }
    },
    { indexDoc, indexUrl: 'https://example.com/page/1', chapterDoc, chapterUrl: 'https://example.com/reader/1' }
  );
  assert.equal(safeStrip.ok, true);
  assert.ok(safeStrip.chapterPreview.stripPreview.removedBlocks >= 1);
  assert.ok(safeStrip.chapterPreview.stripPreview.afterChars < safeStrip.chapterPreview.stripPreview.beforeChars);

  const destructiveStrip = await executeAiToolCall(
    {
      action: 'test_rule',
      rule: {
        listSelector: '.chapter a',
        contentSelector: '#chapter-body',
        stripPatterns: '/.*/g'
      }
    },
    { indexDoc, indexUrl: 'https://example.com/page/1', chapterDoc, chapterUrl: 'https://example.com/reader/1' }
  );
  assert.equal(destructiveStrip.ok, false);
  assert.ok(destructiveStrip.errors.some((e) => /stripPatterns removed too much prose/i.test(e)));
});

test('callAiProvider falls back to healthy Gemini model on persistent HTTP 503/404', async () => {
  const { callAiProvider } = await import('../../src/core/ai/ai-client.js');
  const seenUrls = [];
  const res = await callAiProvider({
    provider: 'gemini',
    apiKey: 'AIzaTestKey',
    model: 'gemini-unavailable-model',
    systemPrompt: 'sys',
    userPrompt: 'usr',
    maxRetries: 0,
    allowModelFallback: true,
    fetchImpl: async (url) => {
      const s = String(url);
      seenUrls.push(s);
      if (s.includes('/models/gemini-unavailable-model:')) {
        return jsonResponse({ error: { code: 404, message: 'Model not found' } }, 404);
      }
      if (s.endsWith('/models')) {
        return jsonResponse({
          models: [
            { name: 'models/gemini-unavailable-model', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }
          ]
        });
      }
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"ok": true}' }] } }]
      });
    }
  });
  assert.deepEqual(res, { ok: true });
  assert.equal(res._fallbackModelUsed, 'gemini-2.5-flash');
  assert.ok(seenUrls.some((u) => u.includes('/models/gemini-2.5-flash:generateContent')));
});

test('AI digest emits metadataHints/paginationHints, whole-block strip removes formatted notes, and validator rejects over-stripping', async () => {
  const { applyCustomTextStripPatterns } = await import('../../src/core/parser-engine.js');
  const indexDoc = new DOMParser().parseFromString(
    `<html><body><main>
      <h1>Book Title</h1>
      <div class="writer-author">Author: Jane Doe</div>
      <div class="book-synopsis">An epic journey across uncharted oceans where forgotten kingdoms rise once more.</div>
      <div class="toc">
        <a href="/book/ch-1">Chapter 1</a>
        <a href="/book/ch-2">Chapter 2</a>
        <a href="/book/ch-3">Chapter 3</a>
      </div>
      <button>Load 20 more</button>
    </main></body></html>`,
    'text/html'
  );
  const digest = buildAiDomDigest({ indexDoc, indexUrl: 'https://example.com/book' });
  assert.equal(digest.index.metadataHints.authorCandidates?.[0]?.text, 'Author: Jane Doe');
  assert.ok(digest.index.metadataHints.synopsisCandidates?.length >= 1);
  assert.equal(digest.index.paginationHints.hasLoadMoreButton, true);

  const chapterDoc = new DOMParser().parseFromString(
    `<html><body><article class="chapter-body">
      <p><strong>Translator:</strong> TestGroup</p>
      <p>${'A long readable story paragraph with clear punctuation, vivid imagery, and smooth pacing. '.repeat(12)}</p>
    </article></body></html>`,
    'text/html'
  );
  const nodes = Array.from(chapterDoc.querySelectorAll('p'));
  applyCustomTextStripPatterns(nodes, 'Translator: TestGroup');
  assert.equal(nodes.length, 1, 'Whole-block strip must remove formatted <strong>Translator:</strong> block cleanly');

  const badPlan = validateAiExtractionPlan(
    {
      supported: true,
      needsDedicatedParser: false,
      strategy: 'css_links',
      listSelector: '.toc a',
      contentSelector: '.chapter-body',
      stripPatterns: '/.*/g'
    },
    { indexDoc, indexUrl: 'https://example.com/book', chapterDoc, chapterUrl: 'https://example.com/book/ch-1' }
  );
  assert.equal(badPlan.valid, false);
  assert.ok(badPlan.errors.some((e) => /stripPatterns removed too much prose/i.test(e)));
});

test('listAiProviderModels filters non-text Gemini models and prefers stable fallback models', async () => {
  const { listAiProviderModels } = await import('../../src/core/ai/ai-client.js');
  const listed = await listAiProviderModels({
    provider: 'gemini',
    apiKey: 'AIzaTestKey',
    fetchImpl: async () =>
      jsonResponse({
        models: [
          { name: 'models/gemini-omni-flash-preview', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/lyria-3-pro-preview', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-transcribe-1', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-nano-banana-3', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/antigravity-preview-05-2026', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.1-pro-preview-customtools', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }
        ]
      })
  });
  assert.equal(listed.recommendedModel, 'gemini-2.5-flash');
  assert.deepEqual(listed.models, ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.8-flash']);
});

test('AI digest surfaces client-side pagination hints; test_rule supports url_template; search_links and probe_url work safely', async () => {
  const chLinks = Array.from({ length: 12 }, (_, i) => `<a href="/my-book-chapter-${i + 1}">Chapter ${i + 1}: Title ${i + 1}</a>`).join('');
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <div>1–12 of 622 chapters</div>
      <a href="/my-book-chapter-1">Start reading</a>
      <a href="/my-book-chapter-622">Latest chapter</a>
      <div class="chapters">${chLinks}</div>
      <div class="novel-pagination"><button>1</button><button>2</button><button>Next</button></div>
    </main>
  </body></html>`);
  const indexUrl = 'https://novel.example/novel/my-book/?chapterSort=oldest';

  const digest = buildAiDomDigest({ indexDoc, indexUrl });
  assert.equal(digest.index.paginationHints.hasClientSidePagination, true);
  assert.equal(digest.index.paginationHints.latestChapterUrl, 'https://novel.example/my-book-chapter-622');
  assert.equal(digest.index.paginationHints.totalChapterCountHint, 622);

  const tplOut = await executeAiToolCall(
    {
      action: 'test_rule',
      rule: {
        strategy: 'url_template',
        urlTemplate: 'https://novel.example/my-book-chapter-{N}',
        minChapter: 1,
        maxChapter: 622
      }
    },
    { indexDoc, indexUrl }
  );
  assert.equal(tplOut.ok, true);
  assert.equal(tplOut.chapterCount, 622);
  assert.equal(tplOut.last3[2].url, 'https://novel.example/my-book-chapter-622');

  const searchOut = await executeAiToolCall(
    { action: 'search_links', target: 'index', query: 'latest' },
    { indexDoc, indexUrl }
  );
  assert.equal(searchOut.ok, true);
  assert.equal(searchOut.matchCount, 1);
  assert.equal(searchOut.items[0].href, 'https://novel.example/my-book-chapter-622');

  const crossOrigin = await executeAiToolCall(
    { action: 'probe_url', url: 'https://evil.example/chapter-1' },
    { indexDoc, indexUrl, probeBudget: { used: 0, max: 3 } }
  );
  assert.equal(crossOrigin.ok, false);
  assert.match(crossOrigin.error, /same-origin/i);

  const sameOrigin = await executeAiToolCall(
    { action: 'probe_url', url: 'https://novel.example/my-book-chapter-622' },
    {
      indexDoc,
      indexUrl,
      probeBudget: { used: 0, max: 3 },
      fetchImpl: async () => new Response('<html><head><title>Ch 622</title></head><body><article><p>Final battle prose that is long enough to measure.</p></article></body></html>', { status: 200 })
    }
  );
  assert.equal(sameOrigin.ok, true);
  assert.equal(sameOrigin.status, 200);
  assert.equal(sameOrigin.title, 'Ch 622');
});

test('inspect_embedded_json, CTA filtering in url_template, titleStripRegex, and Self-Review audit loop', async () => {
  const chLinks = Array.from(
    { length: 12 },
    (_, i) => `<a href="/book-ch-${i + 1}"><span>${i + 1}</span><span>Real Title ${i + 1}</span><span>31/01/2026</span></a>`
  ).join('');
  const nextData = JSON.stringify({
    props: { pageProps: { total: 622, chapters: [{ num: 1, title: 'Ch 1' }] } }
  });
  const indexDoc = parseHtml(`<!doctype html><html><head>
    <script id="__NEXT_DATA__" type="application/json">${nextData}</script>
  </head><body><main>
    <div>1–12 of 622 chapters</div>
    <a href="/book-ch-1">Start reading</a>
    <a href="/book-ch-622">Latest chapter</a>
    <div class="list">${chLinks}</div>
    <div class="pagination"><button>1</button><button>Next</button></div>
  </main></body></html>`);
  const indexUrl = 'https://novel.example/book/';

  const inv = await executeAiToolCall({ action: 'inspect_embedded_json', target: 'index' }, { indexDoc, indexUrl });
  assert.equal(inv.ok, true);
  assert.equal(inv.sources[0].source, '__NEXT_DATA__');

  const pathRes = await executeAiToolCall(
    { action: 'inspect_embedded_json', target: 'index', path: 'props.pageProps.total' },
    { indexDoc, indexUrl }
  );
  assert.equal(pathRes.ok, true);
  assert.equal(pathRes.preview, '622');

  const tplOut = await executeAiToolCall(
    {
      action: 'test_rule',
      rule: {
        strategy: 'url_template',
        urlTemplate: 'https://novel.example/book-ch-{N}',
        minChapter: 1,
        maxChapter: 622
      }
    },
    { indexDoc, indexUrl }
  );
  assert.equal(tplOut.ok, true);
  assert.equal(tplOut.first3[0].title, '1 Real Title 1');
  assert.equal(tplOut.last3[2].title, 'Capítulo 622');

  // Self-Review audit catches partial list (12 vs 622) and requests 1 refinement turn
  let callNum = 0;
  const res = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl,
    maxSteps: 4,
    fetchImpl: async () => {
      callNum++;
      const partial = {
        supported: true,
        strategy: 'css_links',
        listSelector: '.list a'
      };
      const fixed = {
        supported: true,
        strategy: 'url_template',
        urlTemplate: 'https://novel.example/book-ch-{N}',
        minChapter: 1,
        maxChapter: 622
      };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(callNum === 1 ? partial : fixed) } }] });
    }
  });
  assert.equal(callNum, 2);
  assert.equal(res.ok, true);
  assert.equal(res.validation.chapters.length, 622);
});

test('Phase 2: normalizeDomSteps, sameOriginApi (multi-page & safety), text replacements, and chatHistory', async () => {
  const {
    applyCustomTextReplacements,
    extractChaptersFromSameOriginApi,
    normalizeDomSteps,
    normalizeSameOriginApiConfig,
    parseTextReplacements
  } = await import('../../src/core/parser-engine.js');

  const steps = normalizeDomSteps([
    { action: 'click', selector: 'button[role="tab"]', textMatch: 'Chapters', waitMs: 500 },
    { action: 'click_all', selector: '.acc', maxClicks: 999 },
    { action: 'scroll_bottom', repeat: 99 },
    { action: 'eval_bad', selector: 'body' }
  ]);
  assert.equal(steps.length, 3);
  assert.equal(steps[1].maxClicks, 40);
  assert.equal(steps[2].repeat, 6);

  // Reject cross-origin & prototype keys in sameOriginApi
  assert.equal(
    normalizeSameOriginApiConfig({ endpoint: 'https://evil.example/api', urlField: 'url' }, 'https://novel.example/book'),
    null
  );
  assert.equal(
    normalizeSameOriginApiConfig(
      { endpoint: '/api/chapters', itemsPath: '__proto__.polluted', urlField: 'url' },
      'https://novel.example/book'
    ),
    null
  );

  const pages = {
    'https://novel.example/api/chapters?page=1': { items: [{ id: 1, title: 'Ch 1' }, { id: 2, title: 'Ch 2' }] },
    'https://novel.example/api/chapters?page=2': { items: [{ id: 3, title: 'Ch 3' }] },
    'https://novel.example/api/chapters?page=3': { items: [] }
  };
  const apiRes = await extractChaptersFromSameOriginApi(
    {
      endpoint: '/api/chapters?page={page}',
      itemsPath: 'items',
      titleField: 'title',
      urlTemplate: '/book/ch-{id}',
      startPage: 1,
      maxPages: 5
    },
    'https://novel.example/book',
    {
      fetchImpl: async (url) => {
        const body = pages[String(url)];
        return body ? jsonResponse(body) : jsonResponse({ items: [] });
      }
    }
  );
  assert.equal(apiRes.error, '');
  assert.equal(apiRes.chapters.length, 3);
  assert.equal(apiRes.chapters[2].url, 'https://novel.example/book/ch-3');

  // Per-book Find & Replace skips <code>/<pre>
  const doc = parseHtml('<p>OldName met OldName. <code>OldName</code></p><p>TL Note: remove me</p>');
  const nodes = Array.from(doc.querySelectorAll('p'));
  assert.equal(parseTextReplacements('OldName => NewName\n/TL Note:.*/i =>').length, 2);
  applyCustomTextReplacements(nodes, 'OldName => NewName\n/TL Note:.*/i =>');
  assert.equal(nodes[0].textContent, 'NewName met NewName. OldName');
  assert.equal(nodes[1].textContent, '');

  // analyzePageWithAi forwards chatHistory context
  let capturedBody = '';
  const indexDoc = parseHtml('<html><body><ul class="toc"><li><a href="/ch-1">Ch 1</a></li><li><a href="/ch-2">Ch 2</a></li></ul></body></html>');
  const aiRes = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book',
    chatHistory: [
      { role: 'user', content: 'Strip trailing notes' },
      { role: 'assistant', content: 'Used css_links on .toc a' }
    ],
    fetchImpl: async (_url, opts) => {
      capturedBody = String(opts?.body || '');
      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({ supported: true, strategy: 'css_links', listSelector: '.toc a' }) } }]
      });
    }
  });
  assert.equal(aiRes.ok, true);
  assert.match(capturedBody, /Prior conversation context/);
  assert.match(capturedBody, /Strip trailing notes/);
});

test('autonomous AI Self-Review sends real sampled output, supports approve_rule, enables self-fixing anomalies, and falls back safely', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <div class="hero">
        <h1>Shadow Realm</h1>
        <div class="byline"><span>Author</span><span>Unknown? No: RealAuthor</span></div>
      </div>
      <ul class="toc">
        <li><a href="/ch-1">Chapter 1: Begin Read 3w ago</a></li>
        <li><a href="/ch-2">Chapter 2: Rise Read 2w ago</a></li>
      </ul>
    </main>
  </body></html>`);
  const chapterDoc = parseHtml(`<!doctype html><html><body>
    <article class="reader">
      <p>Chapter 1: Begin</p>
      <p>${'A vivid opening scene stretches across the quiet valley with steady pacing and clear prose. '.repeat(12)}</p>
      <p>Thanks for reading!</p>
    </article>
  </body></html>`);

  const digest = buildAiDomDigest({ indexDoc, indexUrl: 'https://novel.example/shadow', chapterDoc, chapterUrl: 'https://novel.example/ch-1' });
  assert.ok(digest.index.metadataHints.currentMetadata);
  assert.equal(typeof digest.index.metadataHints.currentMetadata.author, 'string');

  const dryRun = await executeAiToolCall(
    { action: 'test_rule', rule: { strategy: 'css_links', listSelector: '.toc a', contentSelector: '.reader' } },
    { indexDoc, indexUrl: 'https://novel.example/shadow', chapterDoc, chapterUrl: 'https://novel.example/ch-1' }
  );
  assert.ok(dryRun.effectiveMetadata);
  assert.ok(Array.isArray(dryRun.chapterPreview?.firstBlocks));
  assert.ok(dryRun.chapterPreview.firstBlocks.length >= 2);

  // Case A: clean output approved via approve_rule
  let callsA = 0;
  const cleanIndex = parseHtml('<html><body><main><h1>Clean</h1><div rel="author">Writer A</div><ul class="toc"><li><a href="/c1">Chapter 1</a></li><li><a href="/c2">Chapter 2</a></li></ul></main></body></html>');
  const resA = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc: cleanIndex,
    indexUrl: 'https://novel.example/clean',
    chapterDoc,
    chapterUrl: 'https://novel.example/c1',
    alwaysSelfReview: true,
    maxSteps: 4,
    fetchImpl: async () => {
      callsA++;
      const payload =
        callsA === 1
          ? { supported: true, strategy: 'css_links', listSelector: '.toc a' }
          : { action: 'approve_rule' };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    }
  });
  assert.equal(callsA, 2);
  assert.equal(resA.ok, true);
  assert.equal(resA.validation.chapters.length, 2);

  // Case B: AI spots "Read 3w ago" and refines with titleStripRegex autonomously
  let callsB = 0;
  let seenAuditPrompt = '';
  const resB = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/shadow',
    chapterDoc,
    chapterUrl: 'https://novel.example/ch-1',
    alwaysSelfReview: true,
    maxSteps: 4,
    fetchImpl: async (_url, init) => {
      callsB++;
      const body = JSON.parse(init.body);
      if (callsB === 2) {
        seenAuditPrompt = body.messages[body.messages.length - 1].content;
      }
      const payload =
        callsB === 1
          ? { supported: true, strategy: 'css_links', listSelector: '.toc a' }
          : {
              supported: true,
              strategy: 'css_links',
              listSelector: '.toc a',
              titleStripRegex: '\\s*Read\\s+\\d+[wdhm]\\s+ago$'
            };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    }
  });
  assert.equal(callsB, 2);
  assert.match(seenAuditPrompt, /sampleFirst/);
  assert.match(seenAuditPrompt, /effectiveMetadata/);
  assert.match(seenAuditPrompt, /sampleChapter/);
  assert.equal(resB.ok, true);
  assert.equal(resB.plan.titleStripRegex, '\\s*Read\\s+\\d+[wdhm]\\s+ago$');

  // Case C: invalid rule on final Self-Review turn falls back safely to lastValidValidation
  let callsC = 0;
  const resC = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc: cleanIndex,
    indexUrl: 'https://novel.example/clean',
    alwaysSelfReview: true,
    maxSteps: 2,
    fetchImpl: async () => {
      callsC++;
      const payload =
        callsC === 1
          ? { supported: true, strategy: 'css_links', listSelector: '.toc a' }
          : { supported: true, strategy: 'css_links', listSelector: '.does-not-exist a' };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    }
  });
  assert.equal(callsC, 2);
  assert.equal(resC.ok, true);
  assert.equal(resC.validation.chapters.length, 2);
});

test('Fase 0/1/2 regressions: embeddedJsonSources, approve_rule after test_rule, wrapped same_origin_api, empty contentSelector preview, invalid regex errors', async () => {
  const indexDoc = parseHtml(`<!doctype html><html><head>
    <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { total: 4 } } })}</script>
  </head><body><main>
    <ul class="toc">
      <li><a href="/ch-1">Chapter 1</a></li>
      <li><a href="/ch-2">Chapter 2</a></li>
    </ul>
  </main></body></html>`);
  const chapterDoc = parseHtml(`<!doctype html><html><body>
    <article><p>${'Readable chapter prose paragraph with clear pacing and vivid imagery. '.repeat(14)}</p></article>
  </body></html>`);

  // 1. embeddedJsonSources inventory
  const digest = buildAiDomDigest({ indexDoc, indexUrl: 'https://novel.example/book/' });
  assert.ok(Array.isArray(digest.index.embeddedJsonSources));
  assert.equal(digest.index.embeddedJsonSources[0].source, '__NEXT_DATA__');
  assert.deepEqual(digest.index.embeddedJsonSources[0].keys, ['props']);

  // 2. invalid regex syntax rejected explicitly
  const badRx = await executeAiToolCall(
    { action: 'test_rule', rule: { strategy: 'css_links', listSelector: '.toc a', titleStripRegex: '[unclosed' } },
    { indexDoc, indexUrl: 'https://novel.example/book/' }
  );
  assert.equal(badRx.ok, false);
  assert.ok(badRx.errors.some((e) => /Invalid regex syntax in titleStripRegex/i.test(e)));

  // 3. empty contentSelector still populates chapterPreview via smart content root fallback
  const emptyContentPreview = await executeAiToolCall(
    { action: 'test_rule', rule: { strategy: 'css_links', listSelector: '.toc a', contentSelector: '' } },
    { indexDoc, indexUrl: 'https://novel.example/book/', chapterDoc, chapterUrl: 'https://novel.example/ch-1' }
  );
  assert.equal(emptyContentPreview.ok, true);
  assert.ok(emptyContentPreview.chapterPreview?.firstBlocks?.length >= 1);

  // 4. approve_rule directly after successful test_rule returns the tested rule (not unsupported!)
  let callNum = 0;
  const approvedFromTest = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book/',
    chapterDoc,
    chapterUrl: 'https://novel.example/ch-1',
    alwaysSelfReview: true,
    maxSteps: 4,
    fetchImpl: async () => {
      callNum++;
      const payload =
        callNum === 1
          ? { action: 'test_rule', rule: { strategy: 'css_links', listSelector: '.toc a' } }
          : { action: 'approve_rule' };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    }
  });
  assert.equal(callNum, 2);
  assert.equal(approvedFromTest.ok, true);
  assert.equal(approvedFromTest.validation.chapters.length, 2);

  // 5. wrapped submit_rule with same_origin_api populates sampleTitles/sampleFirst/sampleLast
  const wrappedApi = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book/',
    maxSteps: 2,
    fetchImpl: async (url) => {
      if (String(url).includes('/api/list')) {
        return jsonResponse({
          items: [
            { id: 1, title: 'Ch 1: Dawn' },
            { id: 2, title: 'Ch 2: Dusk' },
            { id: 3, title: 'Ch 3: Night' },
            { id: 4, title: 'Ch 4: Morning' }
          ]
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: 'submit_rule',
                plan: {
                  supported: true,
                  strategy: 'same_origin_api',
                  sameOriginApi: {
                    endpoint: '/api/list?page={page}',
                    itemsPath: 'items',
                    titleField: 'title',
                    urlTemplate: '/ch-{id}',
                    startPage: 1,
                    maxPages: 1
                  }
                }
              })
            }
          }
        ]
      });
    }
  });
  assert.equal(wrappedApi.ok, true);
  assert.equal(wrappedApi.validation.chapters.length, 4);
  assert.deepEqual(wrappedApi.validation.sampleTitles, ['Ch 1: Dawn', 'Ch 2: Dusk', 'Ch 3: Night']);
  assert.equal(wrappedApi.validation.firstChapterTitle, 'Ch 1: Dawn');
  assert.equal(wrappedApi.validation.lastChapterTitle, 'Ch 4: Morning');
});

test('Core AI upgrades: search_dom_text, JSON-aware probe_url, eco vs deep Self-Review, resolvedSummary/unresolvedNotes, and friendly 429', async () => {
  const { AI_PROVIDERS, formatAiHttpError } = await import('../../src/core/ai/ai-client.js');

  const indexDoc = parseHtml(`<!doctype html><html><body>
    <main>
      <div class="hero">
        <h1>Skyward</h1>
        <div class="meta-pair"><span>Author</span><span class="person">Aria Lin</span></div>
      </div>
      <ul class="toc">
        <li><a href="/ch-1">Chapter 1</a></li>
        <li><a href="/ch-2">Chapter 2</a></li>
      </ul>
    </main>
  </body></html>`);

  // 1. search_dom_text finds non-link metadata labels
  const foundText = await executeAiToolCall(
    { action: 'search_dom_text', target: 'index', query: 'Author' },
    { indexDoc, indexUrl: 'https://novel.example/book/' }
  );
  assert.equal(foundText.ok, true);
  assert.equal(foundText.matchCount, 1);
  assert.equal(foundText.items[0].tag, 'span');
  assert.match(foundText.items[0].parentHtml, /Aria Lin/);

  // 2. JSON-aware probe_url parses same-origin JSON API endpoints
  const jsonProbe = await executeAiToolCall(
    { action: 'probe_url', url: 'https://novel.example/api/chapters' },
    {
      indexDoc,
      indexUrl: 'https://novel.example/book/',
      probeBudget: { used: 0, max: 3 },
      fetchImpl: async () =>
        new Response(JSON.stringify({ items: [{ id: 1 }, { id: 2 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' }
        })
    }
  );
  assert.equal(jsonProbe.ok, true);
  assert.equal(jsonProbe.contentType, 'json');
  assert.deepEqual(jsonProbe.keys, ['items']);

  // 3. eco mode skips redundant Self-Review when submitted rule matches last successful test_rule
  let ecoCalls = 0;
  const ecoRes = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book/',
    depthMode: 'eco',
    alwaysSelfReview: true,
    fetchImpl: async () => {
      ecoCalls++;
      const payload =
        ecoCalls === 1
          ? { action: 'test_rule', rule: { strategy: 'css_links', listSelector: '.toc a' } }
          : { supported: true, strategy: 'css_links', listSelector: '.toc a', resolvedSummary: 'Extracted 2 clean chapters.' };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    }
  });
  assert.equal(ecoCalls, 2);
  assert.equal(ecoRes.ok, true);
  assert.equal(ecoRes.plan.resolvedSummary, 'Extracted 2 clean chapters.');

  // 4. deep mode still runs Self-Review and preserves resolvedSummary/unresolvedNotes from approve_rule
  let deepCalls = 0;
  const deepRes = await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book/',
    depthMode: 'deep',
    alwaysSelfReview: true,
    fetchImpl: async () => {
      deepCalls++;
      const payload =
        deepCalls === 1
          ? { action: 'test_rule', rule: { strategy: 'css_links', listSelector: '.toc a' } }
          : deepCalls === 2
            ? { supported: true, strategy: 'css_links', listSelector: '.toc a' }
            : {
                action: 'approve_rule',
                resolvedSummary: 'Extracted 2 chapters cleanly.',
                unresolvedNotes: 'No synopsis found on index page.'
              };
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    }
  });
  assert.equal(deepCalls, 3);
  assert.equal(deepRes.ok, true);
  assert.equal(deepRes.plan.resolvedSummary, 'Extracted 2 chapters cleanly.');
  assert.equal(deepRes.plan.unresolvedNotes, 'No synopsis found on index page.');

  // 5. friendly HTTP 429 error formatting
  const msg429 = formatAiHttpError(
    AI_PROVIDERS.gemini,
    429,
    'Too Many Requests',
    JSON.stringify({
      error: {
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded. Please retry in 59.2s. https://aistudio.google.com/docs/rate-limits'
      }
    })
  );
  assert.match(msg429, /HTTP 429/);
  assert.match(msg429, /~60s/);
  assert.doesNotMatch(msg429, /https:\/\/aistudio\.google\.com/);

  // 6. formatAiDigestForClipboard and lastChapterDoc sampling in deep audit
  const { formatAiDigestForClipboard } = await import('../../src/core/ai/ai-analyzer.js');
  const digest = buildAiDomDigest({ indexDoc, indexUrl: 'https://novel.example/book/' });
  const clip = formatAiDigestForClipboard(digest);
  assert.equal(JSON.parse(clip).index.url, 'https://novel.example/book/');
  assert.equal(formatAiDigestForClipboard(null), '');

  const firstChDoc = parseHtml('<html><body><article><p>First chapter body prose with enough words to read cleanly.</p></article></body></html>');
  const lastChDoc = parseHtml('<html><body><article><p>Latest chapter body prose with promo footer.</p><p>Subscribe now!</p></article></body></html>');
  let sawLastChapter = false;
  let lastCalls = 0;
  await analyzePageWithAi({
    provider: 'openai',
    apiKey: 'sk-test',
    indexDoc,
    indexUrl: 'https://novel.example/book/',
    chapterDoc: firstChDoc,
    chapterUrl: 'https://novel.example/ch-1',
    lastChapterDoc: lastChDoc,
    lastChapterUrl: 'https://novel.example/ch-2',
    depthMode: 'deep',
    alwaysSelfReview: true,
    fetchImpl: async (_url, init) => {
      lastCalls++;
      const body = JSON.parse(init.body);
      if (lastCalls === 2) {
        sawLastChapter = JSON.stringify(body.messages).includes('sampleLastChapter');
      }
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify(
                lastCalls === 1
                  ? { supported: true, strategy: 'css_links', listSelector: '.toc a' }
                  : { action: 'approve_rule' }
              )
            }
          }
        ]
      });
    }
  });
  assert.equal(sawLastChapter, true);
});
