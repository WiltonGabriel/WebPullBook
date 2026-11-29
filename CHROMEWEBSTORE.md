# Chrome Web Store & Mozilla Add-ons Listing Readiness — WebPullBook

> Last Updated: 2026-11-29
> Current Release Status: **Beta (`v1.10.0-beta`)** — published on [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/webpullbook/) and [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases); Chrome Web Store submission prepared.

## Store Listing

**Extension Name** [REQUIRED]
WebPullBook

**Short Description** [REQUIRED] (129 characters — matches `manifest.json` limit ≤ 132 chars)
Extract serialized web fiction and multi-chapter pages into clean, volume-organized EPUB ebooks directly in your browser.

**Detailed Description** [REQUIRED]
WebPullBook converts web novels, author-published serialized fiction, documentation, articles, blogs, and open browser tabs into volume-organized EPUB 2, EPUB 3, print-ready PDF, single-file HTML, Markdown, and plain text (TXT) files for offline reading.

FEATURES
• Chapter & Volume Extraction — Open a table of contents or chapter page and load detected chapters grouped by volume.
• Multi-Format Export Profiles — Choose Standard, Compact, Text Only, Compatibility (EPUB 2), or Custom across EPUB, PDF, HTML, Markdown, and TXT without resetting your selected format.
• Complete Book Structure & Navigation — Generates covers (including a responsive Cover Editor with zoom, crop, rotate/flip, and edge fill, or an automatic default cover), customizable Information Page, clickable Table of Contents, configurable book start page, EPUB 3 pop-up footnotes, and End-of-Book page with live preview.
• Chapter Preview, Quick Edit & Merge — Preview extracted chapters before exporting, edit titles or paragraphs inline, or merge multiple chapters into one.
• Merge Open Tabs (Merge & Batch) — Combine articles or chapters across open tabs into one book or separate files (Merge), or load each tab as a standalone multi-chapter book with its own parser and cover (Batch).
• Visual Selector Picker & Domain Rules — Point and click directly on a page to select the chapter list, chapter body, or unwanted elements, and save rules per domain.
• Adaptive Safe Mode & Resumable Local Cache — Automatically paces requests when servers slow down and lets you resume interrupted downloads from local cache without re-fetching saved chapters.
• Saved Library & Batch Updates — Save ongoing works locally and check for newly published chapters across saved entries.

HOW TO USE
1. Navigate to a story's table of contents, an article series, or open the tabs you want to save.
2. Click the WebPullBook toolbar icon to open the workspace tab.
3. Choose a Reader Profile and output format (EPUB, PDF, HTML, Markdown, or TXT).
4. Select all volumes or choose specific chapters using Ctrl+Click and Shift+Click.
5. Click Pack EPUB to save the file to your Downloads folder.

PRIVACY & RESPONSIBLE USE
WebPullBook processes extracted content 100% locally inside your browser. It uses no external backend servers, no analytics, and no telemetry. Preferences and saved Library entries stay on your device, and network requests are sent directly from your browser only to the origin websites you choose to extract. WebPullBook works only with standard accessible web pages and never bypasses DRM, paywalls, or anti-bot verification gates.

PERMISSIONS SUMMARY
• Active & open tabs — Reads the starting page URL when you open WebPullBook, lists open pages for Merge Tabs, and uses a single background tab when needed for dynamic pages.
• Page content capture — Captures the rendered content of pages you choose to extract and runs the visual selector picker when you trigger it.
• Websites you choose — Fetches chapter pages and illustrations directly from the websites you select at runtime.
• Temporary request headers — Keeps cover and chapter image loading working smoothly during active extraction without affecting unrelated browsing.
• Downloads — Saves generated EPUB, HTML, Markdown, TXT, and log files to your Downloads folder.
• Local storage — Saves your Reader Profiles, preferences, saved Library, and domain rules on your device.

SUPPORT
Found a bug or want to suggest an improvement? Open an issue at https://github.com/WiltonGabriel/WebPullBook/issues or visit https://wiltongabriel.github.io/WebPullBook/

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Extracts multi-chapter web pages and open browser tabs into offline EPUB, HTML, Markdown, and TXT files.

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
- **Screenshot 1 (`workspace-main.png`):** Main Workspace showing book metadata, generated cover with edit button, Compact Export Profile, Output Format selector, and detected volume chips.
  - *PT-BR:* Tela principal mostrando metadados da obra, capa com botão de edição, Perfil de Exportação Compacto, Formato de Saída e volumes detectados.
- **Screenshot 2 (`workspace-cover-editor.png`):** Responsive Cover Editor modal with corner crop handles, `30%–300%` zoom slider, blurred border fill, aspect presets, rotation, and flip controls.
  - *PT-BR:* Editor de Capa responsivo com alças de recorte nos cantos, zoom de 30% a 300%, preenchimento desfocado nas bordas, proporções, rotação e espelhamento.
- **Screenshot 3 (`workspace-preview-edit.png`):** Chapter Preview and inline Quick Edit modal showing sanitized prose, footnotes, word/image counts, and parser badge.
  - *PT-BR:* Pré-visualização e edição rápida de capítulo com texto limpo, notas de rodapé, contagem de palavras/imagens e indicador de parser.
- **Screenshot 4 (`workspace-library.png`):** Library & Local Cache tab displaying local IndexedDB resume storage and tracked series with `+1 new` chapter update badge.
  - *PT-BR:* Aba Biblioteca e Cache Local exibindo sessões retomáveis em IndexedDB e obras acompanhadas com selo de atualização (+1 novo).
- **Screenshot 5 (`workspace-settings.png`):** Settings tab showing General & Export Profile, Interface Language/Theme, Files & Destination templates, and Export & Book Structure controls.
  - *PT-BR:* Aba Configurações exibindo Perfis de Exportação, Idioma/Tema, Arquivos & Destino e controles de estrutura do EPUB e formatos.
- **Screenshot 6 (`workspace-epub-export.png` — AMO):** Completed 100% EPUB packaging showing volume export mode, Safe Mode toggle, progress bar, and per-chapter download/cache badges.
  - *PT-BR:* Exportação EPUB concluída em 100% com modo por volume, Modo Seguro, barra de progresso e status por capítulo.

---

## Permissions Justification (Chrome Web Store Dashboard)

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | `activeTab` is insufficient because clicking the toolbar icon opens a dedicated `src/workspace/workspace.html` tab rather than acting solely inside a popup. `tabs` is needed to read the originating tab's URL, list open HTTP/HTTPS tabs in the user-triggered "Merge Tabs" dialog, focus the target tab during the visual selector picker, and manage a single reusable background tab when rendering dynamic single-page application (SPA) chapters. |
| `scripting` | permissions | WebPullBook declares zero automatic `content_scripts` in `manifest.json`. `chrome.scripting.executeScript` runs strictly on explicit user interaction: capturing the live rendered DOM of the originating tab when opening the workspace, reading hydrated HTML in SPA mode, and injecting the temporary point-and-click CSS selector picker overlay on demand. |
| `storage` | permissions | Persists user preferences (`wpbOptions`), tracked Library series (`wpbLibrary`), and user-defined domain rules (`wpbDomainRules`) strictly on the local device via `chrome.storage.local` (`chrome.storage.sync` is never used). |
| `downloads` | permissions | Saves user-generated `.epub`, `.html`, `.md`, `.txt`, and diagnostic log files into the user's Downloads folder and configured relative subfolders. |
| `declarativeNetRequestWithHostAccess` | permissions | Applies temporary session-scoped rules (IDs `100..129`) only during active extraction so navigation headers and hotlink-protected cover/chapter image `Referer` fallbacks succeed on origin servers. Rules are automatically cleared when extraction ends or workspace tabs close, never affecting unrelated browsing traffic. |
| `https://*/*`, `http://*/*` | host_permissions | WebPullBook is a general-purpose Web-to-EPUB converter designed for any website, personal blog, documentation portal, or local archive selected by the user. `activeTab` alone cannot fetch multi-chapter sequences, cross-origin CDN images, or saved Library update checks across domains chosen dynamically by the user at runtime. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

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
| Website content | No (Processed 100% locally on device to build user's ebook) | No | Local ebook generation | No |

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

**Visibility**: Published on Firefox Add-ons (AMO); Chrome Web Store submission prepared (`-chrome.zip`)
**Regions**: All regions
**Publisher Name**: Wilton Gabriel (WebPullBook Contributors)
**Support URL**: `https://github.com/WiltonGabriel/WebPullBook/issues`
**Homepage URL**: `https://wiltongabriel.github.io/WebPullBook/`

---

## Notes for Chrome Web Store Reviewers & Testing Guide

> Copy and paste the note below into the **Reviewer Notes** field in the Chrome Web Store Developer Dashboard:
>
> WebPullBook is a 100% client-side, zero-dependency Manifest V3 extension with no build step, no minification, no obfuscation, and no remote code execution (all JavaScript in `src/` runs unmodified under `script-src 'self'`).
> - **Zero Data Collection:** The extension has no developer backend, no analytics, no telemetry, and does not use `chrome.storage.sync`. All webpage extraction, HTML sanitization, image validation, and EPUB/HTML/Markdown/TXT packaging happen strictly inside the user's browser. Network requests go solely from the user's browser to the target websites explicitly chosen by the user.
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
  - **Summary (≤ 250 chars):** Extract web novels, serialized fiction, articles, and open browser tabs into volume-organized EPUB 2/3, single-file HTML, Markdown, and TXT ebooks offline in your browser.
  - **Categories:** *Download Management*, *Other*
  - **Homepage / Support / Privacy Policy:** `https://wiltongabriel.github.io/WebPullBook/`, `https://github.com/WiltonGabriel/WebPullBook/issues`, `https://wiltongabriel.github.io/WebPullBook/privacy.html`
  - **Screenshots (`1280×800` PNG):** Reuse the 5 screenshots listed under `website/assets/screenshots/`
- **Ready-to-Paste Notes for Reviewers:**
  > WebPullBook is a 100% client-side, zero-dependency Manifest V3 extension with no build step or remote code execution (`src/` runs unmodified). `tabs` and `scripting` are used only when the user clicks the extension action (to read the active tab URL or DOM cleanly, populate the Merge Tabs dialog, run the user-initiated CSS selector picker, or reuse one background tab when extracting React/JS-hydrated SPAs). Any `document.documentElement.outerHTML` read in `src/core/net-fetcher.js` is strictly read-only (never assigned to the DOM; returned strings are parsed in memory via `DOMParser` and filtered through the whitelist `HtmlSanitizer`). Additionally, in `src/parsers/scribblehub.js`, if a direct extension fetch cannot retrieve the full paginated table of contents, `chrome.scripting.executeScript` runs a read-only same-origin `POST /wp-admin/admin-ajax.php` (`action=wi_getreleases_pagination`, `pagenum=-1`) strictly to read the chapter list HTML when the user initiates extraction on that work. `declarativeNetRequestWithHostAccess` sets Firefox session rule ID `1` to remove `Origin: moz-extension://` on extension-initiated fetches so images/chapters are not rejected by CORS, plus temporary rules ID `100..129` for navigation and hotlink-protected image Referer headers during active extraction. `http://*/*` and `https://*/*` host permissions are required because users extract books and articles from arbitrary websites of their choice. No user telemetry or analytics are collected by the extension.
- **Target Platforms & Firefox for Android Readiness:**
  - Currently published for **Firefox Desktop (128+)** on AMO (keep *Firefox for Android* unchecked during AMO submission until real-device mobile testing is complete).
  - **Firefox for Android (`gecko_android`, 142+):** `browser_specific_settings.gecko_android` (`strict_min_version: "142.0"` for `data_collection_permissions`), `<a download>` fallback when `chrome.downloads` is unavailable or unsupported, `tabs.create` index fallback in `service-worker.js`, and mobile/touch responsive layouts in `src/workspace/workspace.css` and `src/workspace/tab-picker.js` are implemented and ready for physical Android verification before enabling the Firefox for Android toggle on AMO.

---

## Ficha das Lojas (Português — pt-BR)

Use os campos abaixo na aba **Português (Brasil) (`pt-BR`)** do Mozilla Add-ons Developer Hub e da Chrome Web Store:

**Nome da Extensão** [OBRIGATÓRIO]
WebPullBook

**Descrição Curta (Chrome Web Store / `_locales/pt_BR`)** (129 caracteres — limite ≤ 132)
Extraia web novels, ficções seriadas e páginas com múltiplos capítulos em ebooks EPUB organizados por volume direto no navegador.

**Resumo (AMO — Firefox Add-ons)** (128 caracteres — limite ≤ 250)
Extraia web novels, ficções seriadas, artigos e abas abertas do navegador em ebooks EPUB 2/3, HTML único, Markdown e TXT offline.

**Descrição Detalhada** [OBRIGATÓRIO]
O WebPullBook converte web novels, ficções seriadas publicadas por autores, artigos, documentações, blogs e abas abertas do navegador em arquivos EPUB 2, EPUB 3, PDF pronto para impressão, HTML único, Markdown e texto puro (TXT) organizados por volume para leitura offline.

FUNCIONALIDADES
• Extração por Capítulos e Volumes — Abra a página de sumário ou um capítulo da obra e carregue automaticamente os capítulos agrupados por volume.
• Perfis de Exportação Multiformato — Escolha Padrão, Compacto, Somente Texto, Compatibilidade (EPUB 2) ou Personalizado válidos em EPUB, PDF, HTML, Markdown e TXT sem alterar o formato escolhido.
• Estrutura Completa & Editor de Capa — Gera capa (com Editor de Capa responsivo de zoom, recorte, rotação/espelhamento e preenchimento ou capa padrão automática), Página de Informações, Sumário clicável, escolha de onde o livro abre, notas pop-up em EPUB 3 e Página Final com prévia ao vivo.
• Pré-visualização, Edição Rápida e Mesclagem — Revise capítulos antes de exportar, edite títulos ou parágrafos diretamente ou mescle vários capítulos selecionados em um só.
• Juntar Abas Abertas (Unificar & Lote) — Reúna abas abertas em um único livro ou livros separados (Unificar), ou carregue várias obras independentes com parser e capa próprios (Lote).
• Seletor Visual e Regras por Domínio — Aponte diretamente na página para capturar lista de capítulos, corpo do texto ou elementos a excluir e salve regras por domínio.
• Modo Seguro Adaptativo e Cache Local Retomável — Adapta o ritmo das requisições quando o servidor responde devagar e permite retomar downloads interrompidos a partir do cache local sem baixar tudo de novo.
• Biblioteca Salva e Atualizações — Acompanhe obras em andamento localmente e identifique novos capítulos com um clique.

COMO USAR
1. Acesse a página de índice ou um capítulo da obra desejada, ou deixe abertos os artigos que quer reunir.
2. Clique no ícone do WebPullBook na barra do navegador para abrir a aba de trabalho.
3. Escolha o Perfil de Leitor e o formato de saída (EPUB, PDF, HTML, Markdown ou TXT).
4. Selecione todos os volumes ou capítulos específicos com Ctrl+Clique e Shift+Clique.
5. Clique em Empacotar EPUB para salvar o arquivo na pasta Downloads.

PRIVACIDADE E USO RESPONSÁVEL
O WebPullBook processa todo o conteúdo 100% localmente dentro do seu navegador. Não utiliza servidores próprios, telemetria ou rastreamento. Suas preferências e obras salvas permanecem apenas no seu dispositivo, e as requisições vão diretamente do navegador apenas para os sites escolhidos por você. O WebPullBook funciona apenas em páginas acessíveis normalmente e nunca contorna DRM, paywalls ou verificações anti-robô.

RESUMO DAS PERMISSÕES
• Abas abertas — Lê a URL da página inicial ao abrir a extensão, lista abas abertas em Juntar Abas e usa uma única aba auxiliar quando necessário em páginas dinâmicas.
• Captura da página — Captura o conteúdo já renderizado da página escolhida e executa o seletor visual apenas quando você aciona.
• Sites escolhidos por você — Baixa capítulos e ilustrações diretamente dos endereços selecionados por você durante a extração.
• Cabeçalhos temporários — Ajuda o carregamento de capas e imagens durante a extração ativa sem afetar o restante da navegação.
• Downloads — Salva os arquivos EPUB, HTML, Markdown, TXT e logs na sua pasta Downloads.
• Armazenamento local — Guarda seus Perfis de Leitor, preferências, Biblioteca e regras por domínio no próprio dispositivo.

SUPORTE
Encontrou algum problema ou deseja sugerir melhoria? Abra uma issue em https://github.com/WiltonGabriel/WebPullBook/issues ou visite https://wiltongabriel.github.io/WebPullBook/pt/

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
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

The unified repository supports both browsers without duplicate source code. [scripts/package-extension.mjs](scripts/package-extension.mjs) and [.github/workflows/release.yml](.github/workflows/release.yml) generate two store-clean archives from the same codebase:

```bash
npm run package:chrome   # -> dist/WebPullBook-v<version>-chrome.zip  (strips background.scripts & browser_specific_settings; omits README*.md)
npm run package:firefox  # -> dist/WebPullBook-v<version>-firefox.zip (strips background.service_worker; keeps gecko & gecko_android)
npm run package:all      # -> builds both target archives
```

Both packages exclude `.git/`, `node_modules/`, `docs/`, `tests/`, `scripts/`, `website/`, `dist/`, and `CHROMEWEBSTORE.md`. Because the Chrome Web Store rejects `background.scripts` under Manifest V3 while Mozilla Add-ons requires `background.scripts` and `browser_specific_settings`, shipping separate tailored manifests keeps both stores warning/error-free from one repository.
