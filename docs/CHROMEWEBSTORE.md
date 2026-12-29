# Chrome Web Store & Mozilla Add-ons Listing Readiness — WebPullBook

> Last Updated: 2026-12-29
> Current Release Status: **Beta (`v1.12.2-beta`)** — published on the [Chrome Web Store](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag) (ID: `eailegajfmmhmacieflbeaccidiobgag`), [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/webpullbook/), and [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases).

## Store Listing

**Extension Name** [REQUIRED]
WebPullBook

**Short Description** [REQUIRED] (99 characters — matches `manifest.json` limit ≤ 132 chars)
Save web articles, multi-chapter pages, and open browser tabs as clean e-books for offline reading.

**Detailed Description** [REQUIRED]
WebPullBook turns web pages, articles, serialized stories, manga, and open browser tabs into clean e-books for offline reading directly inside your browser.

What you can do:
- Build organized e-books from multi-page articles, documentation, comics, or serialized stories with automatic chapter and volume grouping.
- Save standard reflowable or fixed-layout EPUB books, comic archives for manga and webtoons, or printable PDF and standalone offline reading files.
- Combine multiple open browser tabs into one compiled book, or queue each open tab as its own separate book.
- Preview and edit chapters before saving, and adjust your book cover with the built-in crop, zoom, and rotation editor.
- Use guided extraction modes, first-chapter hints, an interactive point-and-click selector, or an optional user-configured AI assistant (using your own API key or local model server) to handle unfamiliar layouts and save reusable per-site rules.
- Keep a local library of saved books to check for new chapters and resume interrupted downloads.

How it works:
1. Open the page or browser tabs you want to turn into a book.
2. Click the WebPullBook toolbar icon to open the workspace.
3. Review the detected chapters and save your e-book.

Support and source code:
https://github.com/WiltonGabriel/WebPullBook/issues
https://wiltongabriel.github.io/WebPullBook/

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Converts multi-page web content and open browser tabs into clean e-books for offline reading.

**Primary Language** [REQUIRED]
Portuguese (Brazil) & English (Bilingual UI)

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | Ready | `icons/icon-128.png` |
| Screenshot 1 [CWS #1 + AMO #1] | 1280×800 PNG (24-bit RGB) | Ready | `website/assets/screenshots/workspace-main.png` |
| Screenshot 2 [CWS #2 + AMO #2] | 1280×800 PNG (24-bit RGB) | Ready | `website/assets/screenshots/workspace-cover-editor.png` |
| Screenshot 3 [CWS #3 + AMO #3] | 1280×800 PNG (24-bit RGB) | Ready | `website/assets/screenshots/workspace-preview-edit.png` |
| Screenshot 4 [CWS #4 + AMO #4] | 1280×800 PNG (24-bit RGB) | Ready | `website/assets/screenshots/workspace-library.png` |
| Screenshot 5 [CWS #5 + AMO #5] | 1280×800 PNG (24-bit RGB) | Ready | `website/assets/screenshots/workspace-settings.png` |
| Screenshot 6 [AMO #6] | 1280×800 PNG (24-bit RGB) | Ready | `website/assets/screenshots/workspace-epub-export.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG (24-bit RGB, no alpha) | Ready | `website/assets/images/cws-promo-small-440x280.png` |
| GitHub / Open Graph Social Preview | 1280×640 PNG | Ready | `website/assets/images/social-preview.png` |
| Marquee Promo Tile | 1400×560 | Not created | Optional for future featured placements |

### Screenshot Notes (Chrome Web Store max = 5; Mozilla Add-ons = all 6)
- **Screenshot 1 (`workspace-main.png`):** Main Workspace showing book metadata, generated cover with edit button, Clear Series button, Compact Export Profile, segmented Export Mode, and Chapters toolbar with Assistant, AI, and Report site on GitHub controls.
  - *PT-BR:* Tela principal mostrando metadados da obra, capa com botão de edição, Limpar Obra, Perfil de Exportação Compacto, modo de saída compacto e barra de capítulos com Assistente, IA e Reportar site no GitHub.
- **Screenshot 2 (`workspace-cover-editor.png`):** Responsive Cover Editor modal with corner crop handles, `30%–300%` zoom slider, blurred border fill, aspect presets, rotation, and flip controls.
  - *PT-BR:* Editor de Capa responsivo com alças de recorte nos cantos, zoom de 30% a 300%, preenchimento desfocado nas bordas, proporções, rotação e espelhamento.
- **Screenshot 3 (`workspace-preview-edit.png`):** Chapter Preview and inline Quick Edit modal showing sanitized prose, footnotes, word/image counts, and parser badge.
  - *PT-BR:* Pré-visualização e edição rápida de capítulo com texto limpo, notas de rodapé, contagem de palavras/imagens e indicador de parser.
- **Screenshot 4 (`workspace-library.png`):** Library & Local Cache tab displaying local IndexedDB resume storage and tracked series with `+1 new` chapter update badge.
  - *PT-BR:* Aba Biblioteca e Cache Local exibindo sessões retomáveis em IndexedDB e obras acompanhadas com selo de atualização (+1 novo).
- **Screenshot 5 (`workspace-settings.png`):** Settings tab showing General & Profiles (Export Profile and Extraction Mode), Interface Language/Theme, Files & Destination templates, Export & Formats controls, and write-only AI key feedback.
  - *PT-BR:* Aba Configurações exibindo Geral & Perfis (Perfil de Exportação e Modo de Extração), Idioma/Tema, Arquivos & Destino, Exportação & Formatos e confirmação de chave da IA somente gravação.
- **Screenshot 6 (`workspace-epub-export.png` — AMO):** Completed EPUB packaging showing volume export mode, Safe Mode toggle, progress bar, and per-chapter download/cache badges.
  - *PT-BR:* Exportação EPUB concluída com modo por volume, Modo Seguro, barra de progresso e status por capítulo.

---

## Permissions Justification (Chrome Web Store Dashboard)

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | `activeTab` is insufficient because clicking the toolbar icon opens a dedicated `src/workspace/workspace.html` tab rather than acting solely inside a popup. `tabs` is needed to read the originating tab's URL, list open HTTP/HTTPS tabs in the user-triggered "Merge Tabs" dialog, focus the target tab during the visual selector picker, and manage a single reusable background tab when rendering dynamic single-page application (SPA) chapters. |
| `scripting` | permissions | WebPullBook declares zero automatic `content_scripts` in `manifest.json`. `chrome.scripting.executeScript` runs strictly on explicit user interaction: capturing the live rendered DOM of the originating tab when opening the workspace, reading hydrated HTML in SPA mode, and injecting the temporary point-and-click CSS selector picker overlay on demand. |
| `storage` | permissions | Persists user preferences (`wpbOptions`), tracked Library series (`wpbLibrary`), and user-defined domain rules (`wpbDomainRules`) strictly on the local device via `chrome.storage.local` (`chrome.storage.sync` is never used). |
| `downloads` | permissions | Saves user-generated e-book, comic archive, printable document, plain offline copy, and diagnostic log files into the user's Downloads folder and configured relative subfolders. |
| `declarativeNetRequestWithHostAccess` | permissions | Applies temporary session-scoped rules (IDs `100..129`) only during active extraction so navigation headers and hotlink-protected cover/chapter image `Referer` fallbacks succeed on origin servers. Rules are automatically cleared when extraction ends or workspace tabs close, never affecting unrelated browsing traffic. |
| `https://*/*`, `http://*/*` | host_permissions | WebPullBook is a general-purpose Web-to-EPUB converter designed for any website, personal blog, documentation portal, or local archive selected by the user. `activeTab` alone cannot fetch multi-chapter sequences, cross-origin CDN images, or saved Library update checks across domains chosen dynamically by the user at runtime. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

> **Optional User-Configured AI Assistant Note:** WebPullBook remains entirely developer-server-free with zero data collection. As an optional off-by-default feature inside **Settings -> AI Assistant**, a user may configure their own write-only API key (Google Gemini / OpenAI-compatible) or local model endpoint (Ollama / LM Studio). Only when explicitly invoked by the user—after a disclosure dialog—does the extension send a compact structural DOM digest directly from the browser to that user-chosen endpoint (local `inspect_html` / `test_rule` tool calls execute strictly against the in-memory DOM). Stored API keys never leave the user's browser profile via extension telemetry, have no reveal toggle, and are stripped from exported JSON backups.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | No | No | N/A | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | N/A | No |
| User activity | No | No | N/A | No |
| Website content | No (Processed in browser on device to build user's ebook) | No | Local ebook generation | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
- English: `https://wiltongabriel.github.io/WebPullBook/privacy.html`
- Portuguese (PT-BR): `https://wiltongabriel.github.io/WebPullBook/pt/privacy.html`

---

## Distribution & Developer Info

**Visibility**: Published (Public) on Chrome Web Store & Firefox Add-ons (AMO)
**Chrome Web Store URL**: `https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag`
**Extension ID**: `eailegajfmmhmacieflbeaccidiobgag`
**Regions**: All regions
**Publisher Name**: Wilton Gabriel (WebPullBook Contributors)
**Support URL**: `https://github.com/WiltonGabriel/WebPullBook/issues`
**Homepage URL**: `https://wiltongabriel.github.io/WebPullBook/`

---

## Notes for Chrome Web Store Reviewers & Testing Guide

> Copy and paste the note below into the **Reviewer Notes** field in the Chrome Web Store Developer Dashboard:
>
> WebPullBook is a client-side, zero-runtime-dependency Manifest V3 extension with no build step, no minification, no obfuscation, and no remote code execution (all JavaScript in `src/` runs unmodified under `script-src 'self'`).
> - **Zero Data Collection:** The extension has no developer backend, no analytics, no telemetry, and does not use `chrome.storage.sync`. Webpage extraction, HTML sanitization, image validation, and EPUB/HTML/Markdown/TXT packaging run inside the user's browser. Network requests go solely from the user's browser to the target websites explicitly chosen by the user (and, only if the user explicitly enables and triggers the optional off-by-default AI Assistant inside the Universal Smart Extractor, structural DOM digests go directly to the user's own configured API provider or local Ollama/LM Studio server). Any stored API key is omitted when exporting settings backups.
> - **Why `activeTab` is Insufficient:** Clicking the action icon opens a full workspace tab (`src/workspace/workspace.html`). From there, the user extracts multi-page series, fetches cross-origin cover/chapter images, runs Library update checks, and combines open tabs via "Merge Tabs". There are zero automatic `content_scripts`; `chrome.scripting` executes only on explicit user actions.
> - **Compliance:** WebPullBook does not circumvent DRM, paywalls, authentication gates, or CAPTCHA/anti-bot challenges; protected or gated sites stop with a notice for the user.
> - **How to Test Quickly (Safe Public Pages):**
>   1. Open 2–3 public documentation or encyclopedia tabs (for example, any two Wikipedia articles).
>   2. Click the WebPullBook toolbar icon to open the workspace tab.
>   3. Click **Merge Tabs** (top bar), confirm the selected tabs, and click **Pack EPUB**.
>   4. Alternatively, paste any public multi-chapter index URL (or single article URL) into the workspace URL bar, click **Load Series**, preview a chapter, and click **Pack EPUB** to download a valid EPUB 3 file locally.

---

## Mozilla Add-ons (AMO — Firefox) Listing & Review Notes

Mozilla Add-ons (`addons.mozilla.org`) does not charge a developer registration fee and accepts the Firefox-tailored Manifest V3 package directly:

- **Published Listing URL:** https://addons.mozilla.org/firefox/addon/webpullbook/
- **Add-on ID (`gecko.id`):** `webpullbook@wiltongabriel.github.io` (configured under `browser_specific_settings.gecko` in `manifest.json`)
- **Minimum Versions & Event Script:** Desktop `strict_min_version: "128.0"`, Android `gecko_android.strict_min_version: "142.0"`, and `background.scripts` (`src/background/service-worker.js`)
- **Data Collection Consent:** `data_collection_permissions: { "required": ["none"] }` (matches `addons-linter` canonical zero-collection declaration)
- **Submission Package:** Upload `WebPullBook-v<version>-firefox.zip` from GitHub Releases directly at `https://addons.mozilla.org/developers/` (no separate source code archive is required because WebPullBook uses native ES modules with zero build steps, zero bundlers, and zero minification)
- **Listing Metadata:**
  - **License:** GNU AGPLv3 (`AGPL-3.0-or-later`)
  - **Summary (≤ 250 chars):** Extract web novels, serialized fiction, manga, documentation, and open browser tabs into clean volume-organized EPUB books, comic archives, and offline reading files in your browser.
  - **Categories:** *Download Management*, *Other*
  - **Homepage / Support / Privacy Policy:** `https://wiltongabriel.github.io/WebPullBook/`, `https://github.com/WiltonGabriel/WebPullBook/issues`, `https://wiltongabriel.github.io/WebPullBook/privacy.html`
  - **Screenshots (`1280×800` PNG):** Reuse the 5 screenshots listed under `website/assets/screenshots/`
- **Ready-to-Paste Notes for Reviewers:**
  > WebPullBook is a client-side, zero-runtime-dependency Manifest V3 extension with no build step or remote code execution (`src/` runs unmodified). `tabs` and `scripting` are used only when the user clicks the extension action (to read the active tab URL or DOM cleanly, populate the Merge Tabs dialog, run the user-initiated CSS selector picker, or reuse one background tab when extracting React/JS-hydrated SPAs). Any `document.documentElement.outerHTML` read in `src/core/net-fetcher.js` is strictly read-only (never assigned to the DOM; returned strings are parsed in memory via `DOMParser` and filtered through the whitelist `HtmlSanitizer`). Additionally, in `src/parsers/scribblehub.js`, if a direct extension fetch cannot retrieve the full paginated table of contents, `chrome.scripting.executeScript` runs a read-only same-origin `POST /wp-admin/admin-ajax.php` (`action=wi_getreleases_pagination`, `pagenum=-1`) strictly to read the chapter list HTML when the user initiates extraction on that work. `declarativeNetRequestWithHostAccess` sets Firefox session rule ID `1` to remove `Origin: moz-extension://` on extension-initiated fetches so images/chapters are not rejected by CORS, plus temporary rules ID `100..129` for navigation and hotlink-protected image Referer headers during active extraction. `http://*/*` and `https://*/*` host permissions are required because users extract books and articles from arbitrary websites of their choice. If the user explicitly enables and invokes the optional off-by-default AI Assistant inside the Universal Smart Extractor, only a compact structural DOM summary is sent directly from the browser to the user's own configured API provider or local Ollama/LM Studio endpoint (stored API keys never appear in config exports). No developer server, telemetry, or analytics are operated by the extension.
- **Target Platforms & Firefox for Android Readiness:**
  - Currently published for **Firefox Desktop (128+)** on AMO (keep *Firefox for Android* unchecked during AMO submission until real-device mobile testing is complete).
  - **Firefox for Android (`gecko_android`, 142+):** `browser_specific_settings.gecko_android` (`strict_min_version: "142.0"` for `data_collection_permissions`), `<a download>` fallback when `chrome.downloads` is unavailable or unsupported, `tabs.create` index fallback in `service-worker.js`, and mobile/touch responsive layouts in `src/workspace/workspace.css` and `src/workspace/tab-picker.js` are implemented and ready for physical Android verification before enabling the Firefox for Android toggle on AMO.

---

## Ficha das Lojas (Português — pt-BR)

Use os campos abaixo na aba **Português (Brasil) (`pt-BR`)** do Mozilla Add-ons Developer Hub e da Chrome Web Store:

**Nome da Extensão** [OBRIGATÓRIO]
WebPullBook

**Descrição Curta (Chrome Web Store / `_locales/pt_BR`)** (101 caracteres — limite ≤ 132)
Salve artigos, páginas em capítulos e abas abertas do navegador como e-books limpos para ler offline.

**Resumo (AMO — Firefox Add-ons)** (139 caracteres — limite ≤ 250)
Converta artigos, documentações, mangás, histórias em capítulos e abas abertas em e-books EPUB ou arquivos offline direto no navegador.

**Descrição Detalhada** [OBRIGATÓRIO]
O WebPullBook transforma páginas da web, artigos, documentações, histórias em capítulos, mangás e abas abertas do navegador em e-books limpos e organizados por volume para leitura offline.

FUNCIONALIDADES
• Extração por Capítulos e Volumes — Abra a página de índice ou um capítulo da obra e carregue automaticamente os capítulos agrupados por volume.
• Perfis de Exportação Multiformato — Escolha Padrão, Compacto, Somente Texto, Compatibilidade ou Personalizado válidos em livros EPUB refluíveis ou de layout fixo, arquivos CBZ para quadrinhos e cópias para impressão ou leitura offline sem alterar o formato escolhido.
• Estrutura Completa & Editor de Capa — Gera capa (com Editor de Capa responsivo de zoom, recorte, rotação e preenchimento ou capa padrão automática), Página de Informações, Sumário clicável, escolha de onde o livro abre, notas de rodapé em pop-up e Página Final com prévia ao vivo.
• Pré-visualização, Edição Rápida e Mesclagem — Revise capítulos antes de exportar, edite títulos ou parágrafos diretamente ou mescle vários capítulos selecionados em um só.
• Juntar Abas Abertas (Unificar & Lote) — Reúna abas abertas em um único livro ou livros separados, ou carregue várias obras independentes com capa e metadados próprios em fila.
• Assistente Inteligente, Seletor Visual & IA Opcional — Use modos guiados de extração, aponte diretamente na página para capturar capítulos ou texto e, se quiser, use sua própria chave de IA ou modelo local para sugerir e salvar regras reutilizáveis por site.
• Modo Seguro Adaptativo & Cache Local Retomável — Adapta o ritmo das requisições quando o servidor responde devagar e permite retomar downloads interrompidos sem baixar tudo de novo.
• Biblioteca Salva & Atualizações — Acompanhe obras em andamento localmente e identifique novos capítulos com um clique.

COMO USAR
1. Acesse a página de índice ou um capítulo da obra desejada, ou deixe abertos os artigos que quer reunir.
2. Clique no ícone do WebPullBook na barra do navegador para abrir a aba de trabalho.
3. Escolha o Perfil de Exportação e o formato de saída desejado.
4. Selecione os volumes ou capítulos específicos com Ctrl+Clique e Shift+Clique.
5. Clique para empacotar e salvar o livro na sua pasta Downloads.

PRIVACIDADE E USO RESPONSÁVEL
O WebPullBook processa extração, limpeza e geração dos livros dentro do próprio navegador, sem servidor do desenvolvedor, telemetria ou rastreamento. Suas preferências e obras salvas permanecem no seu dispositivo, e as requisições vão diretamente para os sites escolhidos por você (e, caso você opte por ativar e acionar manualmente o Assistente de IA, apenas um resumo estrutural da página é enviado diretamente ao provedor configurado por você, sem incluir chaves em backups exportados). O WebPullBook funciona apenas em páginas acessíveis normalmente e nunca contorna DRM, paywalls ou verificações anti-robô.

RESUMO DAS PERMISSÕES
• Abas abertas — Lê a URL da página inicial ao abrir a extensão, lista abas abertas em Juntar Abas e usa uma única aba auxiliar quando necessário em páginas dinâmicas.
• Captura da página — Captura o conteúdo já renderizado da página escolhida e executa o seletor visual apenas quando você aciona.
• Sites escolhidos por você — Baixa capítulos e ilustrações diretamente dos endereços selecionados por você durante a extração.
• Cabeçalhos temporários — Ajuda o carregamento de capas e imagens durante a extração ativa sem afetar o restante da navegação.
• Downloads — Salva os e-books gerados, arquivos de imagem empacotados, cópias offline e logs na sua pasta Downloads.
• Armazenamento local — Guarda seus Perfis de Exportação, preferências, Biblioteca e regras por domínio no próprio dispositivo.

SUPORTE
Encontrou algum problema ou deseja sugerir melhoria? Abra uma issue em https://github.com/WiltonGabriel/WebPullBook/issues ou visite https://wiltongabriel.github.io/WebPullBook/pt/

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| `1.12.1` (`1.12.1-beta`) | 2026-12-27 | Clean styled visible TOC (`toc-list` without `<ol>` double-numbering), volume divider pages (`vol_XXXX.xhtml`) with unique NCX `playOrder`/targets so Calibre/Kindle conversions keep Chapter 1 of every volume, flat single-volume TOCs, dead `cover.xhtml` link removed from TOC/NCX, `<dc:date>` and EPUB 3 `lang` attributes, redundant XHTML `xmlns` bloat stripping, prose `\u00a0` normalization, synopsis disclaimer stripping, and CJK/Latin author deduplication. | Prepared for Release (`v1.12.1`) |
| `1.12.0` (`1.12.0-beta`) | 2026-12-17 | Bookkor structural parser, `TabRenderPool` stale-DOM & pause cleanup fixes, smart silent-decoy pause banner, Firefox OOM crash fix (in-place table updates, cooperative yields, parallel ZIP deflate, progressive DOM release), windowed 150-row table with event delegation & lazy volume selects, key-only IndexedDB checks (`hasChapterKeys`), streamlined Library **Load in Book** / conditional **Cached Only** workflow, and configurable Output Mode preference/persistence. | Released (Chrome Web Store, Firefox Add-ons & GitHub Release Beta) |
| `1.11.0` (`1.11.0-beta`) | 2026-12-13 | Manga/CBZ (`ComicInfo.xml` v2.0) & EPUB 3 Fixed-Layout (`manga-rtl`, `comic-ltr`, gapless `webtoon`), SPA lazy-image auto-scroll, Declarative Parser Rules v2 & full Domain Rules CRUD modal, Agentic AI v2 (`inspect_html`/`test_rule` tool loop, write-only API key, multi-match `resolveCustomContentRoot` & anti-truncation guard), Universal Smart Extractor extraction modes & MediaWiki verified adapter, plus `Yellow Argon` store description cleanup. | Released (Chrome Web Store, Firefox Add-ons & GitHub Release Beta) |
| `1.10.0` (`1.10.0-beta`) | 2026-11-28 | Multi-format Export Profiles (`standard`, `compact`, `textonly`, `compat`), `<br />` → `<p>` paragraph normalization, clickable `toc.xhtml` & `bookStartPage` navigation, Merge Tabs `Merge`/`Batch` with per-tab parser detection, responsive Cover Editor, and confirmation modals. | Released (GitHub Release Beta) |
| `1.9.0` (`1.9.0-beta`) | 2026-11-28 | Settings reorganization (`Files & Destination` / `Export & Formats`), PDF & Markdown YAML options, expanded About tab, post-export path toast, log reset confirmation, and verified Firefox for Android downloads. | Released (GitHub Release Beta) |
| `1.8.1` (`1.8.1-beta`) | 2026-11-28 | Tab SVG icons, localized output formats, Sphinx/MkDocs heading anchor stripping, and reorganized browser download cards. | Released (GitHub Release Beta) |
| `1.8.0` (`1.8.0-beta`) | 2026-11-28 | Print-to-PDF export with book pagination styles, short-chapter report warnings, `Ctrl/Cmd+Enter` pack shortcut, Firefox for Android (142+) support, dual Chrome/Firefox ZIP packaging, `440×280` CWS promo tile, and reviewer-hardened privacy/store docs. | Released (GitHub Release Beta & Store Submission) |
| `1.7.2` (`1.7.2-beta`) | 2026-11-24 | Minimalist SVG icons across the workspace, Madara synopsis cleanup, EPUB 2/3 & footnote fixes, lean release archive, automated CI quality/E2E checks, and restructured 14-page bilingual website with refreshed 1280×800 screenshots. | Released (GitHub Release Beta & Firefox Add-ons) |
| `1.7.1` (`1.7.1-beta`) | 2026-11-23 | Security, concurrency, XHTML/EPUB 2/3 & ZIP32 integrity hardening, ref-counted image Referer fallback, offline HTML image embedding, Madara AJAX chapter lists, localized book labels, and automated website sync. | Released (GitHub Release Beta) |
| `1.7.0` (`1.7.0-beta`) | 2026-11-23 | Firefox MV3 localization (`_locales/`), optional Firefox website-access banner, image Referer fallback, inline Test Selectors diagnostic, parser/helper deduplication, Chromium E2E coverage, automated website sync, and GNU AGPLv3 (`AGPL-3.0-or-later`) migration. | Released (GitHub Release Beta) |
| `1.6.1` (`1.6.1-beta`) | 2026-11-20 | Reload Cover button (restores the original series cover in high resolution), vertical 2:3 cover preview, emoji-free language/theme selectors, versioning policy and Firefox for Android roadmap documentation. | Released (GitHub Release Beta & Firefox Add-ons) |
| `1.6.0` (`1.6.0-beta`) | 2026-11-20 | Verified NovelBin React SPA adapter, generic SPA tab pool & DOM stability upgrades, `.sr-only`/duplicate-heading sanitizer hardening, security fixes, 5-theme website improvements, and updated policies/docs. | Released (GitHub Release Beta) |
| `1.5.0` (`1.5.0-beta`) | 2026-11-20 | Automatic default cover fallback with WebPullBook logo, official bilingual GitHub Pages site with dynamic version detection and direct `.zip` download, `AGENTS.md`, `CHROMEWEBSTORE.md`, and minimalist documentation review. | Released (GitHub Release Beta) |
| `1.4.0` (`1.4.0-beta`) | 2026-11-20 | Reader Profiles for Kindle (Legacy/Modern) & Kobo, Start-of-Book TOC, customizable Information & End-of-Book pages, active-tab live DOM capture, resilient image pipeline, Ctrl/Shift range selection, per-site selector isolation, Library batch updates, and modular architecture. | Released (GitHub Release Beta) |
| `1.3.0` (`1.3.0-beta`) | 2026-11-15 | Mozilla Firefox 128+ MV3 compatibility, heuristic CSS selector assistant, Royal Road / Novel Mania / Scribble Hub verified adapters, 2-column UI, and 4 color themes. | Released (GitHub Release Beta) |

---

## Packaging Verification

The unified repository supports both browsers without duplicate source code. [scripts/package-extension.mjs](../scripts/package-extension.mjs) and [.github/workflows/release.yml](../.github/workflows/release.yml) generate two store-clean archives from the same codebase:

```bash
npm run package:chrome   # -> dist/WebPullBook-v<version>-chrome.zip  (strips background.scripts & browser_specific_settings; omits README*.md)
npm run package:firefox  # -> dist/WebPullBook-v<version>-firefox.zip (strips background.service_worker; keeps gecko & gecko_android)
npm run package:all      # -> builds both target archives
```

Both packages exclude `.git/`, `node_modules/`, `docs/`, `tests/`, `scripts/`, `website/`, `dist/`, and `CHROMEWEBSTORE.md`. Because the Chrome Web Store rejects `background.scripts` under Manifest V3 while Mozilla Add-ons requires `background.scripts` and `browser_specific_settings`, shipping separate tailored manifests keeps both stores warning/error-free from one repository.
