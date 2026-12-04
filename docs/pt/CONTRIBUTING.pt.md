# Como Contribuir com o WebPullBook

[English](../../CONTRIBUTING.md) | **Português**

Este documento é a versão em português do guia oficial de contribuição ([CONTRIBUTING.md](../../CONTRIBUTING.md)). Para regras específicas voltadas a agentes de programação com IA, consulte [AGENTS.md](../../AGENTS.md).

> **Área de Maior Impacto — Desenvolvimento de Parsers:** Ajudar a desenvolver, aprimorar e adicionar **parsers** (tanto na camada genérica `BaseParser` / `GenericHtmlParser` quanto em adaptadores estruturais em `src/parsers/`) é a principal forma de expandir a compatibilidade do WebPullBook. Veja o passo a passo completo em [Como Adicionar um Adaptador de Parser](#como-adicionar-um-adaptador-de-parser).

## Configuração para Desenvolvimento

O WebPullBook utiliza módulos ES nativos e APIs padrão do navegador, **sem etapa de compilação e sem dependências de execução (`dependencies: {}`)**. Qualquer alteração em `src/` passa a valer imediatamente ao recarregar a extensão.

1. Clone o repositório:
   ```bash
   git clone https://github.com/WiltonGabriel/WebPullBook.git
   cd WebPullBook
   ```
2. **Chrome / Chromium / Edge / Brave:** Acesse `chrome://extensions/`, ative o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e selecione a pasta raiz `WebPullBook/`.
3. **Firefox (128+):** Acesse `about:debugging#/runtime/this-firefox`, clique em **Carregar extensão temporária...** e selecione [manifest.json](../../manifest.json).
4. Após editar qualquer arquivo em `src/`, recarregue a extensão na respectiva página de extensões (e recarregue abas abertas do workspace).

## Como o WebPullBook Funciona (Fluxo Completo)

Entender as 5 etapas do pipeline ajuda a encontrar rapidamente onde cada alteração se encaixa:

1. **Disparo pelo Ícone ([service-worker.js](../../src/background/service-worker.js)):** Ao clicar no ícone da extensão, ela abre `src/workspace/workspace.html?url=<urlDaAba>&sourceTabId=<tabId>`. No Firefox (`moz-extension://`), também registra a regra de sessão `declarativeNetRequest` (ID `1`) para limpar o cabeçalho `Origin` em requisições cross-origin.
2. **Inicialização do Workspace ([workspace.js](../../src/workspace/workspace.js)):** [theme-init.js](../../src/workspace/theme-init.js) aplica o tema salvo sem piscar a tela; opções, biblioteca e regras por domínio são carregadas de `chrome.storage.local`, entradas expiradas no `IndexedDB` são limpas e `handleLoadSeries()` inicia o carregamento da obra.
3. **Captura de DOM & Seleção de Parser ([net-fetcher.js](../../src/core/network/net-fetcher.js) e [parsers/index.js](../../src/parsers/index.js)):** Primeiro tenta ler o DOM vivo diretamente de `sourceTabId` (`readOpenTabDocument`), depois faz fallback para `fetchWithRetry()` respeitando charset e, em páginas SPA/dinâmicas, usa uma aba auxiliar reutilizável (`TabRenderPool`). O `parserRegistry.detect()` pontua cada adaptador com `matchScore(doc, url)` e escolhe o melhor (ou `GenericHtmlParser`).
4. **Curadoria, Editor de Capa, Juntar Abas & Perfis de Exportação ([src/workspace/](../../src/workspace/workspace.html)):** A pessoa usuária filtra/seleciona capítulos e volumes (`Ctrl+Click` / `Shift+Click`), pré-visualiza e edita capítulos rapidamente, ajusta a capa no **Editor de Capa** ([cover-editor.js](../../src/workspace/book/cover-editor.js)), combina abas abertas nos modos **Unificar** ou **Lote** ([tab-picker.js](../../src/workspace/tabs/tab-picker.js) + [batch-queue-ui.js](../../src/workspace/export/batch-queue-ui.js)), captura seletores na página (`Apontar`) ou aplica um perfil fixo orientado à função de `READER_PRESETS` ([state.js](../../src/workspace/state.js)).
5. **Sanitização & Empacotamento ([sanitizer.js](../../src/core/sanitizer/sanitizer.js), [xhtml-serializer.js](../../src/core/sanitizer/xhtml-serializer.js), [src/exporters/](../../src/exporters/index.js)):** O `AdaptiveRateLimiter` controla o ritmo entre requisições; o `HtmlSanitizer` remove scripts, anúncios, URIs inseguras e classes decoy e normaliza prosa separada por `<br />` em parágrafos `<p>...</p>` (preservando poemas curtos) antes da serialização XHTML e cache em `IndexedDB`; por fim o `exporterRegistry` gera **EPUB 2/3** (`packaging/epub-builder.js` + `packaging/zip.js`, separando `nav.xhtml` da página clicável `toc.xhtml` e respeitando `bookStartPage` e modos de front-matter), **PDF** (`pdf-exporter.js`), **HTML Único**, **Markdown** ou **TXT**, gravando via `chrome.downloads`, `<a download>` ou `showDirectoryPicker()`.

## Estrutura do Repositório e Módulos

```text
WebPullBook/
├── .github/                  # Workflows de CI, Release, Pages e CodeQL, templates de Issue/PR, SECURITY e CoC
├── AGENTS.md                 # Regras e mapa arquitetural para agentes de IA
├── CHANGELOG.md              # Histórico de versões (lido por scripts/extract-release-notes.mjs)
├── CONTRIBUTING.md           # Guia oficial de contribuição (em inglês)
├── manifest.json             # Manifesto MV3 multi-navegador (Chrome + Firefox gecko)
├── package.json              # Scripts NPM e devDependencies (jsdom, fake-indexeddb, @biomejs/biome, addons-linter, playwright)
├── docs/                     # Matriz de compatibilidade, Perfis de Exportação, guia de SEO e espelhos docs/pt/
├── icons/                    # Ícones da extensão (SVG + PNG)
├── scripts/                  # check.mjs (lint/CSP/i18n), sync-website.mjs, verify-website.mjs, extract-release-notes.mjs
├── src/                      # Código da extensão (sem compilação/bundler)
│   ├── background/           # Service worker / script de fundo MV3
│   ├── core/                 # Motor de extração, rede, sanitização, imagens, cache e EPUB
│   ├── exporters/            # Exportadores polimórficos (epub, pdf, html, md, txt)
│   ├── parsers/              # ParserRegistry, GenericHtmlParser e adaptadores estruturais
│   └── workspace/            # UI da extensão, 4 temas, Editor de Capa, fila Lote e locales PT/EN
├── tests/                    # Testes nativos node:test, fixtures/, helpers/ e E2E Playwright
└── website/                  # Site bilíngue no GitHub Pages (não vai no .zip da extensão)
```

Principais arquivos:

- [manifest.json](../../manifest.json) — Configuração MV3 (`service_worker` + `background.scripts` e `gecko` para Firefox).
- [src/background/service-worker.js](../../src/background/service-worker.js) — Abertura do workspace e regra `Origin` no Firefox.
- [src/core/](../../src/core/parser-engine.js) — Módulos de responsabilidade única agrupados por domínio (`parser-engine.js` fachada, `cache-store.js`, `text-utils.js`): `parser/` (`base-parser.js`, `metadata-extractor.js`, `parser-helpers.js`, `selector-utils.js`), `network/` (`net-fetcher.js`, `http-client.js`, `tab-renderer.js`, `rate-limiter.js`, `dnr-rules.js`), `smart/` (`smart-extractor.js` + submódulos), `ai/` (`ai-analyzer.js`, `ai-digest.js`, `ai-client.js`), `sanitizer/` (`sanitizer.js`, `br-normalizer.js`, `media.js`, `xhtml-serializer.js`) e `packaging/` (`epub-css.js`, `epub-templates.js`, `epub-frontmatter-templates.js`, `epub-builder.js`, `image-processor.js`, `zip.js`).
- [src/exporters/](../../src/exporters/index.js) — `BaseExporter` e `ExporterRegistry` (`epub`, `pdf`, `html`, `md`, `txt`).
- [src/parsers/](../../src/parsers/index.js) — `ParserRegistry`, resolução multi-domínio de capítulos (`resolveParserForChapterUrl`), `GenericHtmlParser` e os adaptadores estruturais inventariados em [docs/COMPATIBILITY.md](../COMPATIBILITY.md#parser-regression-fixtures).
- [src/workspace/](../../src/workspace/workspace.html) — Workspace modular em subpastas de domínio (`theme-init.js`, `state.js`, `icons.js`, `i18n.js` + `locales/`, `workspace.js`): `assistant/` (`smart-assistant-ui.js`, `smart-assistant-actions.js`, `ai-assistant-ui.js`, `ai-preview-modal.js`, `report-issue-ui.js`), `book/` (`series-loader.js`, `selector-tester-ui.js`, `chapters-ui.js`, `volumes-ui.js`, `chapter-modals.js`, `volume-modals.js`, `cover-ui.js`, `cover-editor.js`, `cover-geometry.js`), `export/` (`export-runner.js`, `batch-queue-ui.js`, `download-storage.js`, `directory-handle.js`), `library/` (`library-ui.js`, `library-view.js`, `cache-sessions-ui.js`), `settings/` (`options-storage.js`, `options-ui.js`, `options-previews-ui.js`, `domain-rules-ui.js`, `settings-io.js`), `tabs/` (`tab-picker.js` sobre `merge-tabs-ui.js`/`visual-picker.js`) e `ui/` (`logger.js` sobre `confirm-modal.js`, `log-stream.js` e `notifications-ui.js`).
- **Perfis de Exportação ([docs/pt/READER_PRESETS.pt.md](READER_PRESETS.pt.md) & `READER_PRESETS` em [state.js](../../src/workspace/state.js)):** Os perfis são intencionalmente quatro predefinições fixas, orientadas à função e independentes do formato (`standard`, `compact`, `textonly`, `compat`, além de `custom`), sem sobrescrever `outputFormat`. Não adicione perfis presos a marcas ou modelos de aparelho; priorize melhorias compartilhadas nos exportadores, sanitizador ou tipografia, e só altere perfis se houver uma necessidade funcional distinta entre formatos (mantendo `READER_PRESETS`, ambos os `READER_PRESETS*.md`, chaves `preset*` nos locales PT/EN e `npm run sync:website` alinhados).
- `website/` — Site estático bilíngue publicado no GitHub Pages (sincronizado via `npm run sync:website` e validado pelo `npm run lint`).

## Padrões de Idioma, Estilo e Segurança

- **Inglês como Padrão:** Issues, Pull Requests, mensagens de commit, comentários no código e documentação principal (`README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `docs/*.md`) devem ser escritos em **inglês**.
- **Espelhos em Português:** Traduções de referência ficam em `README.pt.md`, `docs/pt/` (incluindo `READER_PRESETS.pt.md`) e `website/pt/`. Strings da UI (`locales/pt.js` / `en.js`) e páginas de `website/pt/` exigem paridade estrita entre PT e EN (verificada pelo `npm run lint`).
- **CSP do Manifest V3 & Higiene:** Nunca use `<script>` inline nem atributos `on*` em `src/**/*.html`, nunca deixe `console.log()` ou `debugger` em `src/`, e mantenha quebras de linha LF sem espaços sobrando no fim das linhas.
- **HTML Não Confiável:** Todo capítulo extraído deve passar por `HtmlSanitizer` e `serializeChapterXhtml`. Nunca contorne validação de protocolos (`assertSafeHttpUrl`), DRM ou desafios anti-bot.

## Como Adicionar um Adaptador de Parser

### Filosofia: Compatibilidade Genérica Primeiro

O WebPullBook busca ser o **mais genérico possível**, priorizando compatibilidade ampla em vez de regras frágeis por site:

- **Melhore a camada genérica primeiro:** Verifique `BaseParser`, `GenericHtmlParser` e `HtmlSanitizer` para padrões web comuns (JSON-LD, Open Graph, `<dl>`, `itemprop`, pontuação de contêineres, limpeza de `.sr-only` e âncoras internas).
- **Crie um adaptador dedicado apenas quando a heurística genérica não bastar** (APIs JSON paginadas, payloads ofuscados, AJAX específico ou hidratação SPA incomum).
- **Detecte por sinais estruturais de DOM** (`matchScore`), evitando prender o adaptador a nomes de domínio ou URLs fixas sempre que possível.

### Passo a Passo

1. **Crie o módulo do adaptador** em `src/parsers/<nome-do-adaptador>.js` estendendo `BaseParser` de [src/core/parser-engine.js](../../src/core/parser-engine.js):

   ```js
   import { BaseParser } from '../core/parser-engine.js';

   export class CustomAdapter extends BaseParser {
     constructor() {
       super({ id: 'custom-adapter', name: 'Nome Descritivo do Adaptador' });
     }

     matchScore(doc, _url) {
       return doc.querySelector('.my-chapter-list') ? 80 : 0;
     }

     extractSiteMetadata(doc, targetUrl) {
       return {};
     }

     collectChapterNodes(doc, targetUrl, _options, _context) {
       return [];
     }

     findChapterContentRoot(doc) {
       return doc.querySelector('.my-chapter-body');
     }
   }
   ```

2. **Registre a instância** em `parserRegistry` ([src/parsers/index.js](../../src/parsers/index.js)) **antes** de `genericHtmlParser`. A lista nas opções de `workspace.html` é preenchida automaticamente.
3. **Adicione fixtures anonimizadas e snapshots de regressão:**
   - Salve HTMLs anonimizados (com domínios fictícios como `example.org`) em `tests/fixtures/<adaptador>-index.html` e `tests/fixtures/<adaptador>-chapter.html`.
   - Registre o resultado esperado em [tests/fixtures/snapshots.json](../../tests/fixtures/snapshots.json).
   - Adicione um teste em [tests/parsers/parsers.test.js](../../tests/parsers/parsers.test.js) e documente o padrão em [docs/COMPATIBILITY.md](../COMPATIBILITY.md) (respeitando as 4 faixas de compatibilidade e sem incluir URLs ou domínios reais).
4. **Valide tudo** rodando `npm run check` (e `npm run sync:website` se tiver alterado `docs/COMPATIBILITY.md`).

## Testes Automatizados e Verificações

O código da extensão não tem dependências de runtime nem etapa de compilação (`npm run lint`, `npm run lint:fix` e `npm run sync:website` usam apenas Node.js padrão). Os testes unitários usam `jsdom` + `fake-indexeddb` e o teste E2E em navegador Chromium usa Playwright (`devDependencies`, instalados via `npm install`).

| Comando | Requisitos | O que Valida |
| :--- | :--- | :--- |
| `npm run check` | `npm install` (`Node.js` + `devDependencies`) | Executa `npm run lint && npm test` (recomendado antes de todo commit/PR). |
| `npm run lint` | Apenas Node.js | Paridade `manifest.json`/`package.json`, chaves MV3 do Firefox, sintaxe JS, CSP MV3, links Markdown, paridade PT/EN no i18n, IDs do DOM, LF/espaços e `verify-website.mjs`. |
| `npm run lint:biome` | `npm install` (`@biomejs/biome`) | Análise estática rápida (variáveis/imports não usados, globais não declaradas, código morto) sem alterar formatação. |
| `npm run lint:amo` | `npm install` (`addons-linter`) + `zip` | Monta um ZIP comprimido de prévia (`manifest.json`, `_locales`, `icons`, `src`, `LICENSE`, `README*.md`) e valida no `addons-linter`. |
| `npm run lint:fix` | Apenas Node.js | Corrige automaticamente fins de linha LF e espaços no fim das linhas. |
| `npm test` | `npm install` (`jsdom`, `fake-indexeddb`) | Suíte nativa de testes unitários e snapshots (`node:test`) cobrindo `HtmlSanitizer`, `createZipBlob`, `ParserRegistry`, `ExporterRegistry`, `CacheStore`, `ImageProcessor`, `AdaptiveRateLimiter`, `TabRenderPool`, além de `EPUBCheck` quando disponível. |
| `npm run sync:website` | Apenas Node.js | Sincroniza tabelas e versões de `website/` a partir de `docs/` e `manifest.json` (`--check` verifica se está atualizado). |
| `REQUIRE_EPUBCHECK=1 npm run test:epubcheck` | Java 21+ e EPUBCheck | Valida EPUB 2 e EPUB 3 gerados (0 erros, 0 avisos). |
| `npm run test:e2e` | `npm install` + `npx playwright install chromium` | Abre o Chromium com a extensão carregada (`WPB_E2E_HEADED=1` em modo visível) e testa extração, seleção, perfis, exportadores, fallback DNR de imagens, retry/pausa/cancelamento, biblioteca, regras por domínio, download real, SPA e mesclagem de abas. |
| `npm run test:e2e:firefox` | Firefox instalado (ou Playwright Firefox) | Abre o Firefox real via Marionette com a extensão carregada temporariamente e valida MV3 (`firefoxPermMissing`, regra DNR `1` + hotlink `120..129`, `downloads`, perfis, exportadores + EPUBCheck, retry/pausa/cancelamento, cache/biblioteca e SPA). |

> **Suíte Local em Sites Reais (`.local-e2e/`, Ignorada pelo Git):** URLs reais de terceiros, obras usadas em testes manuais e EPUBs baixados ficam fora do repositório em `.local-e2e/` (ignorado via `.gitignore`). Crie um `.local-e2e/targets.json` local e reutilize [epub-inspector.mjs](../../tests/e2e/helpers/epub-inspector.mjs) e [firefox-driver.mjs](../../tests/e2e/helpers/firefox-driver.mjs) ao validar novos parsers antes de atualizar [docs/COMPATIBILITY.md](../COMPATIBILITY.md).

## Checklist de Pull Request & Release

### Versionamento (`MAJOR.MINOR.PATCH`)

- **`MAJOR` (`1.x.x` → `2.0.0`):** Apenas quando houver um grande marco após muita evolução.
- **`MINOR` (`1.6.0` → `1.7.0`):** Atualizações relevantes de recursos ou novos adaptadores.
- **`PATCH` (`1.6.0` → `1.6.1`):** Pequenas correções, ajustes leves ou manutenção pontual.
- **Quem lança releases é o mantenedor:** Contribuidores não precisam alterar versões nem criar tags nos Pull Requests.

### Checklist

- Execute `npm run check` sem erros antes de abrir um PR.
- Se alterar textos da UI ou HTML, mantenha paridade PT/EN em `src/workspace/locales/`, respeite a CSP (sem `<script>` inline nem `on*`) e confira os 4 temas (`light`, `dark`, `sepia`, `midnight`).
- Se alterar `docs/COMPATIBILITY.md`, `docs/READER_PRESETS*.md` ou a versão em `manifest.json`, rode `npm run sync:website`.
- Antes de criar uma tag de release (`v*`):
  1. Confirme todos os testes (unitários, lint, EPUBCheck e E2E) verdes no CI.
  2. Garanta que `version` em [manifest.json](../../manifest.json) e [package.json](../../package.json) bata com a tag (`vX.Y.Z`).
  3. Inclua a seção `## [X.Y.Z]` em [CHANGELOG.md](../../CHANGELOG.md) (usada automaticamente por [extract-release-notes.mjs](../../scripts/extract-release-notes.mjs)) e espelhe em [CHANGELOG.pt.md](CHANGELOG.pt.md).
  4. Confira os pacotes por loja via `npm run package:all` (`-chrome.zip` e `-firefox.zip`, excluindo `docs/`, `website/`, `tests/` e `node_modules/`), além dos arquivos `.sha256` e `npm run lint:amo`.
