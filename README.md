# <img src="icons/icon.svg" width="32" height="32" align="absmiddle" alt="WebPullBook"> WebPullBook

**English** | [Português](README.pt.md)

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4338ca?style=flat-square)](manifest.json)
[![Chrome & Firefox](https://img.shields.io/badge/Browsers-Chrome%20%7C%20Edge%20%7C%20Firefox%20128%2B-2563eb?style=flat-square)](#-getting-started)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Available-4285F4?style=flat-square)](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Available-FF7139?style=flat-square)](https://addons.mozilla.org/firefox/addon/webpullbook/)
[![Version](https://img.shields.io/badge/Version-1.12.0--beta-0ea5e9?style=flat-square)](https://github.com/WiltonGabriel/WebPullBook/releases)
[![Dependencies](https://img.shields.io/badge/Dependencies-Zero-16a34a?style=flat-square)](src/core/packaging/zip.js)
[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-f59e0b?style=flat-square)](LICENSE)
[![CI Validation](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml/badge.svg)](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml)

**WebPullBook** is an open-source browser extension (Chrome, Edge, Brave, and Firefox 128+) with zero runtime dependencies that turns **web pages, articles, wikis, multi-chapter books, manga/comics, and open tabs** into clean offline **EPUB 2 / EPUB 3** (reflowable or Fixed-Layout), **CBZ**, **PDF**, **Single-File HTML**, **Markdown**, and **TXT** e-books for e-readers (**Kindle**, **Kobo**, **PocketBook**, **Calibre**), comic apps, and desktop/mobile devices.

Chrome Web Store: https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag  
Firefox Add-ons (AMO): https://addons.mozilla.org/firefox/addon/webpullbook/  
Website: https://wiltongabriel.github.io/WebPullBook/  
Repository: https://github.com/WiltonGabriel/WebPullBook

[Features](#-key-features) • [Installation](#-getting-started) • [Compatibility](#-compatibility) • [FAQ](#-frequently-asked-questions-faq) • [Contribute](#-authorship-maintainers--contributing)

---

## Overview

WebPullBook fetches, cleans, and packages web chapters directly inside your browser—with no developer backend or telemetry—producing e-books with cover art, volume grouping, clean paragraphs, and standard EPUB/Print typography.

### Key Highlights

- **Smart Extraction & Tab Capture:** Dedicated structural adapters (including **MediaWiki**) plus the **Universal Smart Extractor** (URL pattern inference, Next-chapter crawling, **SPA / Tab Mode** with lazy-load auto-scroll, comic/webtoon image container scoring, and **Select on page** visual picking).
- **Declarative Domain Rules v2 & Agentic AI (Optional):** Built-in **AI Assistant** (write-only API key for Gemini or OpenAI-compatible HTTPS, plus Ollama/LM Studio) with read-only local DOM inspection tools and iterative refinement, plus a full **Domain Rules** CRUD manager (URL regex filters, title cleanup, pause/resume, and JSON import/export).
- **Multi-Format Export Profiles & Comics:** Four format-independent profiles (**Standard**, **Compact**, **Text Only**, **Compatibility**) across **EPUB 2/3** (including **Fixed-Layout** RTL/LTR & **Webtoon** vertical strip), **CBZ** (`ComicInfo.xml` v2.0), **Print-to-PDF**, **Single-File HTML**, **Markdown**, and **TXT**.
- **Built-in Cover Editor & Image Pipeline:** Crop, zoom (`30%`–`300%`), pan, rotate, flip, or auto-generate covers; inline images run through magic-byte sniffing, deduplication, and fallbacks.
- **Volume Control & Tab Merging (`Merge` / `Batch`):** Bulk volume editing, **Edit URLs**, confirmed **Remove unchecked** + **Undo**, **Clear Series**, and **Merge Tabs** (combine tabs or queue independent books in **Batch**).
- **Safe Mode, Library & Offline Cache:** Adaptive **Safe Mode**, **7-day IndexedDB resume cache**, **Library** update tracking, filterable logs, and **4 themes** across Chrome, Firefox 128+, and Firefox for Android 142+.

### Visual Preview

![WebPullBook Main Workspace](website/assets/screenshots/workspace-main.png)

<details>
<summary>More Workspace Views (Cover Editor, Preview &amp; Edit, Library &amp; Cache, Settings, EPUB Export)</summary>

| Responsive Cover Editor | Chapter Preview & Inline Edit |
| :---: | :---: |
| ![Responsive Cover Editor](website/assets/screenshots/workspace-cover-editor.png) | ![Chapter Preview and Edit](website/assets/screenshots/workspace-preview-edit.png) |

| Library & 7-Day IndexedDB Cache | Settings & Export Profiles |
| :---: | :---: |
| ![Library and Local Cache](website/assets/screenshots/workspace-library.png) | ![Export Settings](website/assets/screenshots/workspace-settings.png) |

| Completed EPUB Packaging | |
| :---: | :---: |
| ![Completed EPUB Export](website/assets/screenshots/workspace-epub-export.png) | |

</details>

---

## Compatibility

The four-tier compatibility table (**Verified & Tested**, **Added / Not Officially Tested**, **Potentially Compatible**, and **Not Compatible**) lives in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) and can be updated via Pull Request as new sites are tested.

---

## Getting Started

> **Release Status (`v1.12.0-beta`):** Published on the [Chrome Web Store](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag) (Chrome, Edge, Brave, Vivaldi, Opera, and Chromium) and [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/webpullbook/) (Firefox 128+ Desktop and Firefox for Android 142+ in `manifest.json`). Manual ZIP packages are also available on [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases).

### Installation (Mozilla Firefox)

Compatible with **Firefox 128+** (Desktop) and **Firefox for Android 142+** (Manifest V3):

1. Open the [WebPullBook listing on Firefox Add-ons](https://addons.mozilla.org/firefox/addon/webpullbook/).
2. Click **Add to Firefox** and confirm permissions. Updates arrive automatically via Firefox Add-ons.

### Installation (Chrome / Chromium)

Compatible with **Google Chrome**, **Microsoft Edge**, **Brave**, **Vivaldi**, **Opera**, and other Chromium-based browsers (Manifest V3):

1. Open the [WebPullBook listing on the Chrome Web Store](https://chromewebstore.google.com/detail/webpullbook/eailegajfmmhmacieflbeaccidiobgag).
2. Click **Add to Chrome** (or the equivalent button in your browser) and confirm permissions. Updates arrive automatically via the Chrome Web Store.

> **Manual / Offline Installation:** You can also download `WebPullBook-v*-chrome.zip` from [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases), extract it to a permanent folder, enable **Developer mode** at `chrome://extensions/` (`edge://extensions/` / `brave://extensions/`), click **Load unpacked**, and select the extracted folder containing [manifest.json](manifest.json).

> **For Developers:** If you want to modify or contribute code, clone the repository (`git clone https://github.com/WiltonGabriel/WebPullBook.git`) and load it unpacked in Chromium or temporarily via `about:debugging#/runtime/this-firefox` in Firefox. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Basic Usage

1. Open a book's index or chapter page in your browser and click the **WebPullBook** toolbar icon.
2. Choose **By Volume** or **Single File**, pick your **Export Profile** and format (**EPUB**, **CBZ**, **PDF**, **HTML**, **MD**, **TXT**), and adjust selection or cover crop if needed.
3. Click **Pack EPUB** (or press `Ctrl+Enter`). Output saves to `Downloads/WebPullBook/<Title>/` by default (configurable in **Settings**).
4. Click **Save to Library** if you want to check for new chapters later.

### Unfamiliar Websites Without Code

When a site has no dedicated adapter, the **Universal Smart Extractor** offers **SPA / Tab Mode**, **1st-chapter URL** seeding, interactive **Select on page** highlighting, the optional **AI Assistant**, and persistent **Domain Rules** in **Settings** (`Automatic`, `Assisted`, `Manual`, or `Custom`). See [docs/SMART_EXTRACTOR.md](docs/SMART_EXTRACTOR.md).

### Output Formats

- **EPUB 2 / EPUB 3 (`.epub`):** Standard OCF archive with cover, clickable TOC, volume metadata, optional pop-up footnotes, plus **EPUB 3 Fixed-Layout** (`pre-paginated` RTL/LTR) and **Webtoon** continuous strip modes for visual series.
- **CBZ (`.cbz`):** Comic book archive with strict page order, optional small-icon filtering, double-page spread detection, and `ComicInfo.xml` v2.0 metadata.
- **PDF (`.pdf`), HTML (`.html`), Markdown (`.md`), TXT (`.txt`):** Print-ready PDF via browser print dialog, self-contained HTML, note-ready Markdown (optional YAML frontmatter), or plain text.

---

## Project Structure

```text
WebPullBook/
├── .github/            # Issue/PR templates, Security, CoC, Dependabot & CI/Release/Pages/CodeQL workflows
├── _locales/           # Browser extension manifest localization (en, pt_BR)
├── AGENTS.md           # Instructions, architectural rules & guardrails for AI coding agents
├── CHANGELOG.md        # Release history (parsed by scripts/extract-release-notes.mjs)
├── CONTRIBUTING.md     # Development setup, pipeline overview & parser authoring guide
├── LICENSE             # Project license
├── README.md / README.pt.md  # Repository overview (EN / PT-BR)
├── manifest.json       # Cross-browser Manifest V3 declaration (Chrome + Firefox gecko)
├── docs/               # COMPATIBILITY.md, CHROMEWEBSTORE.md, PRIVACY.md, SMART_EXTRACTOR.md, READER_PRESETS*.md & docs/pt/ mirrors
├── icons/              # Extension toolbar and store icons (SVG + PNG)
├── scripts/            # Linter (check.mjs), website sync/verifier & release notes extractor
├── src/
│   ├── background/     # MV3 background service worker / event script + Firefox Origin DNR rule
│   ├── core/           # Extraction base, net-fetcher, sanitizer, XHTML, image processor, EPUB, cache & ZIP
│   ├── exporters/      # Polymorphic exporters (EPUB 2/3, CBZ, Print-to-PDF, Single-File HTML, Markdown, TXT)
│   ├── parsers/        # ParserRegistry, GenericHtmlParser & structural adapters (see docs/COMPATIBILITY.md)
│   └── workspace/      # Extension workspace UI, 4 adaptive themes, Cover Editor, Batch Queue & PT/EN locales
├── tests/              # Native node:test unit/snapshot suites, anonymized fixtures & Playwright Chromium/Firefox E2E
└── website/            # Static bilingual GitHub Pages site (synced from docs/; excluded from extension ZIP)
```

For the full pipeline walkthrough, module summary, and step-by-step parser & profile contribution guide, see [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

---

## Getting Help

- **Inspect execution logs:** Open the **Logs** tab inside the extension workspace and click **Download Log** to save a timestamped trace of network or parsing events.
- **Compatibility table:** Check [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for verified and potentially compatible site structures.
- **Bug reports & site requests:** Open an issue in the repository's GitHub **Issues** tab describing the HTML structure (container classes for chapter list and chapter text) and attach any relevant log output.
- **Developer documentation & tests:** See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for architecture details, the automated test suite (`node:test`, `EPUBCheck`, Playwright E2E), and instructions on adding new parser adapters.
- **Security:** See [SECURITY.md](.github/SECURITY.md) for privately reporting security vulnerabilities.

---

## Frequently Asked Questions (FAQ)

- **Does it work with Kindle, Kobo, and mobile readers?** Yes—pick **Compatibility** (EPUB 2 for *Send to Kindle* / older readers), **Compact** (EPUB 3 compressed JPEG for Kobo / Calibre / PocketBook), **Standard** (original resolution), or **Text Only** ([guide](docs/READER_PRESETS.md)).
- **How are my data and requests handled?** No developer servers, analytics, or telemetry. Parsing, sanitization, and packaging run locally in your browser; only your configured AI endpoint receives a compact DOM digest if you click **Analyze with AI** ([Privacy](docs/PRIVACY.md)).
- **What if a site doesn't load automatically?** Enable **SPA Mode**, use **Select on page**, try the **1st-chapter URL** seed or **AI Assistant**, or open an issue ([Smart Extractor guide](docs/SMART_EXTRACTOR.md)).

---

## Authorship, Maintainers & Contributing

WebPullBook was created and is maintained by **Wilton Gabriel** ([@WiltonGabriel](https://github.com/WiltonGabriel)), with contributions from the open-source community. The project is licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0-or-later)](LICENSE) and follows our [Code of Conduct](.github/CODE_OF_CONDUCT.md).

### Ways to Help — Special Focus on Parser Development

Contributions to **parser development**—whether improving the shared generic extractor or adding new structural parser adapters—are the most impactful way to expand WebPullBook across the web:

- **Develop and add new parser adapters (`src/parsers/`):** When a web novel platform, CMS, or documentation engine uses paginated JSON APIs, AJAX chapter lists, or custom DOM layouts that generic heuristics cannot cover, create a new `BaseParser` subclass in [src/parsers/](src/parsers/index.js) and register it with anonymized HTML test fixtures in [tests/fixtures/](tests/fixtures/snapshots.json). See the step-by-step parser guide in [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-parser-adapter) or on the [Contributing page](https://wiltongabriel.github.io/WebPullBook/contributing.html).
- **Improve generic DOM extraction heuristics (`src/core/` & `src/parsers/generic-html.js`):** Enhance [`BaseParser`](src/core/parser/base-parser.js), [`GenericHtmlParser`](src/parsers/generic-html.js), or [`HtmlSanitizer`](src/core/sanitizer/sanitizer.js) so arbitrary websites, blogs, and mirror domains work out of the box without site-specific rules.
- **Test websites & expand compatibility:** Test sites with WebPullBook and open a PR updating [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) (which automatically updates the official website's compatibility tables).
- **Report layouts or bugs with execution logs:** Open an issue in [Issues](https://github.com/WiltonGabriel/WebPullBook/issues) using the *New Site Layout / Adapter Support* or *Bug Report* template and attach the log file saved via **Logs → Download Log**.
