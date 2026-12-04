# <img src="icons/icon.svg" width="32" height="32" align="absmiddle" alt="WebPullBook"> WebPullBook

**English** | [Português](README.pt.md)

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4338ca?style=flat-square)](manifest.json)
[![Chrome & Firefox](https://img.shields.io/badge/Browsers-Chrome%20%7C%20Edge%20%7C%20Firefox%20128%2B-2563eb?style=flat-square)](#-getting-started)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Available-FF7139?style=flat-square)](https://addons.mozilla.org/firefox/addon/webpullbook/)
[![Version](https://img.shields.io/badge/Version-1.10.0--beta-0ea5e9?style=flat-square)](https://github.com/WiltonGabriel/WebPullBook/releases)
[![Dependencies](https://img.shields.io/badge/Dependencies-Zero-16a34a?style=flat-square)](src/core/packaging/zip.js)
[![License: AGPLv3](https://img.shields.io/badge/License-AGPLv3-f59e0b?style=flat-square)](LICENSE)
[![CI Validation](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml/badge.svg)](https://github.com/WiltonGabriel/WebPullBook/actions/workflows/ci.yml)

**WebPullBook** is an open-source browser extension (Chrome, Edge, Brave, and Firefox 128+) with zero runtime dependencies that turns **web pages, articles, wikis, multi-chapter books, and open tabs** into clean offline **EPUB 2 / EPUB 3**, **PDF**, **Single-File HTML**, **Markdown**, and **TXT** e-books for e-readers (**Kindle**, **Kobo**, **PocketBook**, **Calibre**) and mobile/desktop apps.

Firefox Add-ons (AMO): https://addons.mozilla.org/firefox/addon/webpullbook/  
Website: https://wiltongabriel.github.io/WebPullBook/  
Repository: https://github.com/WiltonGabriel/WebPullBook

[Features](#-key-features) • [Installation](#-getting-started) • [Compatibility](#-compatibility) • [FAQ](#-frequently-asked-questions-faq) • [Contribute](#-authorship-maintainers--contributing)

---

## Overview

Reading long serialized works, documentation, or multi-part articles in browser tabs is often inconvenient offline or on E-Ink devices, and printing chapter-by-chapter PDFs introduces broken line wraps and pagination clutter. WebPullBook fetches and sanitizes HTML directly inside your browser (with no developer backend servers) and packages reflowable ebooks with cover art, nested Table of Contents, and standard EPUB series metadata.

### Common Use Cases

- **Web Novels, Light Novels & Fanfiction:** Save multi-chapter series grouped by volume in EPUB 3 or EPUB 2 (*Send to Kindle*, Kobo, PocketBook, Calibre).
- **Wikis, Articles, Blogs & Docs:** Extract structured wiki articles and subpage book indexes (with editorial/navbox cleanup and footnote preservation), or open multiple tabs and use **Merge Tabs** in **Merge** mode (single anthology or separate books with individual metadata/covers) or **Batch** mode (queue each tab as an independent multi-chapter book).
- **Dynamic Sites / Sequential Chapters:** Use automatic **"Next Chapter"** link crawling or **SPA / JavaScript Tab Mode** when sites render dynamically or lack a table-of-contents page.

### Key Features

- **Automatic Extraction, MediaWiki Support, Guided Assistant & SPA Mode:** Captures the live DOM from the active tab, detects chapters and volumes across structural adapters (including a **MediaWiki** adapter for articles and subpage books) and the **Universal Smart Extractor** (modular `smart-*.js` heuristics with URL template fingerprinting, `<select>`/JSON-LD/sidebar support, inline-prose and wiki utility link filtering, JS non-link chapter row detection, 1-hop Next-chapter verification, and configurable **Extraction Modes** `Automatic`/`Assisted`/`Manual`/`Custom`), shows a dedicated **1st-chapter URL** field below *More metadata*, offers an inline **Extraction Assistant** (quick disambiguation polls, interactive **Select on page** with **Pause picking** for popups/ads and **Done** / **Cancel** controls, plus optional user-configured AI structural analysis via Google Gemini, OpenAI-compatible APIs, Ollama, or LM Studio with saved per-domain rules), converts `<br />`-separated loose prose into `<p>...</p>` paragraphs, and handles **SPA / JavaScript Tab Mode** with anti-bot pause guards.
- **Multi-Format Export Profiles & Book Structure:** Four function-first, format-independent profiles (**Standard**, **Compact**, **Text Only**, and **Compatibility**, plus **Custom**) that apply across EPUB, PDF, HTML, Markdown, and TXT without overriding your selected format ([guide](docs/READER_PRESETS.md)). Includes a separated clickable **Table of Contents** (`OEBPS/text/toc.xhtml` + EPUB 3 `nav.xhtml`), configurable **Book Start Page** (`chapter`, `cover`, `info`, `toc`), automatic detection of site-authored leading Info/TOC chapters, **Information Page**, customizable **End-of-Book Page** with pre-filled defaults & live preview, and **EPUB 3 Pop-up Footnotes**.
- **Chapter Preview, Responsive Cover Editor & Image Pipeline:** Preview and edit chapters inline before packing, merge selected chapters, pick text/exclusions directly from Preview, upload local artwork, click **Reload Cover**, or adjust artwork in the responsive **Cover Editor** (crop handles, `30%`–`300%` zoom with wheel/pinch, pan, zoom-out background fill, rotate/flip on PC & Android). Automatic default covers generate cleanly when no cover is detected, and inline images pass magic-byte MIME detection, content-hash deduplication, and fallbacks.
- **Volume/Range Selection, Chapter Editing, Clear Series & Merge Tabs (`Merge` & `Batch`):** Toggle all volumes at once, change a row's volume inline with **Volume `<select>`** (or `+ New volume...`), delete single rows or confirm **Remove unchecked** with 1-step **Undo**, add/remove/reorder/fix links in **Edit URLs**, reset the active workspace cleanly with **Clear Series**, select ranges with **`Ctrl+Click`** and **`Shift+Click`**, combine open browser tabs via **Merge** (single anthology or separate books with per-book metadata/cover), or queue multiple tabs in **Batch** mode with per-tab parser detection (`resolveParserForChapterUrl` & DOM scoring) and bulk export/library save.
- **Adaptive Safe Mode, Short-Chapter Filter, Real Phased Progress & Local Cache:** Toggle **Safe Mode** during exports (adapts pacing to server latency and honors `Retry-After`), set **manual chapter latency (0–30000 ms)** and optional **Skip very short chapters** (disabled by default, configurable 50-word minimum, preserving chapters with images) in **Settings**, track real multi-phase export progress (chapters, cover, images, packaging, saving), dismiss top notices and reports (with confirmation on errors/warnings), resume interrupted downloads from **7-day IndexedDB cache**, and rely on confirmation modals before clearing cache, logs, or library items.
- **Library & Batch Updates:** Track ongoing series (unified or grouped by site) and download unread chapters across tracked works with **Download Updates**.
- **Custom Folders, Diagnostic Logs & 4 Themes:** Choose an output folder and subfolder template (`%Root%/%Author%/%Title%`), get a discreet hint if browser policy overrides silent Save-As, inspect filterable execution logs, and switch between **Light**, **Dark**, **Sepia**, and **Midnight** themes across Chrome, Firefox 128+, and Firefox for Android 142+.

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

> **Release Status (`v1.10.0-beta`):** WebPullBook is published on [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/webpullbook/) for Firefox 128+ (and includes Firefox for Android 142+ support in `manifest.json`). Chrome Web Store submission is prepared; Chrome, Edge, and Brave users can install the official Chrome release package from [GitHub Releases](https://github.com/WiltonGabriel/WebPullBook/releases).

### Installation (Mozilla Firefox)

Compatible with **Firefox 128+** (Desktop) and **Firefox for Android 142+** (Manifest V3):

1. Open the [WebPullBook listing on Firefox Add-ons](https://addons.mozilla.org/firefox/addon/webpullbook/).
2. Click **Add to Firefox** and confirm permissions. Updates arrive automatically via Firefox Add-ons.

### Installation (Chrome / Chromium)

No build step or package manager is required.

1. Download the latest `WebPullBook-v*-chrome.zip` package (clean Chrome Manifest V3 build) from [Releases](https://github.com/WiltonGabriel/WebPullBook/releases) and extract it to a permanent folder.
2. Open `chrome://extensions/` in Google Chrome (or `edge://extensions/` / `brave://extensions/`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extracted folder containing [manifest.json](manifest.json).

> **For Developers:** If you want to modify or contribute code, clone the repository (`git clone https://github.com/WiltonGabriel/WebPullBook.git`) and load it unpacked in Chromium or temporarily via `about:debugging#/runtime/this-firefox` in Firefox. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Basic Usage

1. Navigate to a book's table of contents (or any chapter page) in your browser.
2. Click the **WebPullBook** toolbar icon to open the workspace tab—metadata, volumes, and chapters load from the active tab.
3. Choose **1 File per Volume** or **Single File**, pick your **Export Profile** (**Standard**, **Compact**, **Text Only**, or **Compatibility**) and output format (**EPUB**, **PDF**, **HTML**, **MD**, or **TXT**), and adjust chapter selection or cover cropping if needed.
4. Click **Pack EPUB** (or press `Ctrl+Enter`). Output files save under `Downloads/WebPullBook/<Title>/` by default—or in any custom folder and subfolder layout configured under **Settings → Files & Destination** (with EPUB/Navigation, PDF page/margin/chapter-break, and Markdown YAML options under **Settings → Export & Formats**).
5. To track future chapter releases, click **Save to Library**.

### Customizing Unfamiliar Websites Without Code

When you load an unknown site, the **Universal Smart Extractor** checks whether **SPA / JavaScript Mode** is needed, shows a dedicated **1st-chapter URL** field below *More metadata* so you can supply a starting chapter reference (plus the inline **Extraction Assistant** with live **Select on page** highlighting, optional user-configured **AI analysis** via Google Gemini, OpenAI-compatible APIs, Ollama, or LM Studio with GitHub issue fallback, and **Next Chapter** confirmation), and lets you choose **Automatic**, **Assisted**, **Manual**, or **Custom** extraction modes. To override or refine manually in **Settings**, use **Pick** directly on the page or click **Auto-detect selectors**:

```text
Parser Selection:                    Universal Smart Extractor
Extraction Mode:                     Automatic | Assisted | Manual | Custom
Chapter list CSS selector:           .chapter-list a
Chapter content CSS selector:        article .chapter-body
Excluded elements CSS selector:      .ads, .translator-note
```

### Output Formats

- **EPUB 2 / EPUB 3 (`.epub`):** Standard OCF archive (`META-INF/container.xml`, `content.opf`, `toc.ncx`, `nav.xhtml`, and strict XHTML chapters) with cover art and series/volume metadata for e-readers, mobile apps, and desktop viewers.
- **PDF (`.pdf`), Single-File HTML (`.html`), Markdown (`.md`), and Plain Text (`.txt`):** Print-ready PDFs via the browser's native Print / Save-as-PDF dialog, self-contained offline HTML reader pages, note-ready Markdown (with optional YAML frontmatter), or minimal plain text.

---

## Project Structure

```text
WebPullBook/
├── .github/            # Issue/PR templates, Security, CoC, Dependabot & CI/Release/Pages/CodeQL workflows
├── _locales/           # Browser extension manifest localization (en, pt_BR)
├── AGENTS.md           # Instructions, architectural rules & guardrails for AI coding agents
├── CHANGELOG.md        # Release history (parsed by scripts/extract-release-notes.mjs)
├── CHROMEWEBSTORE.md   # Store listing readiness, permissions justification & privacy disclosures
├── CONTRIBUTING.md     # Development setup, pipeline overview & parser authoring guide
├── LICENSE             # Project license
├── README.md / README.pt.md  # Repository overview (EN / PT-BR)
├── manifest.json       # Cross-browser Manifest V3 declaration (Chrome + Firefox gecko)
├── docs/               # COMPATIBILITY.md, PRIVACY.md, SMART_EXTRACTOR.md, READER_PRESETS*.md & docs/pt/ mirrors
├── icons/              # Extension toolbar and store icons (SVG + PNG)
├── scripts/            # Linter (check.mjs), website sync/verifier & release notes extractor
├── src/
│   ├── background/     # MV3 background service worker / event script + Firefox Origin DNR rule
│   ├── core/           # Extraction base, net-fetcher, sanitizer, XHTML, image processor, EPUB, cache & ZIP
│   ├── exporters/      # Polymorphic exporters (EPUB 2/3, Print-to-PDF, Single-File HTML, Markdown, TXT)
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

- **Does it work with Kindle, Kobo, and mobile readers?** Yes. Pick one of the four function-first **Export Profiles**: **Compatibility** (EPUB 2 with 1200px JPEG images for Amazon *Send to Kindle* and older EPUB 2 hardware), **Compact** (EPUB 3 with 1200px JPEG compression for Kobo, Kindle via Calibre USB, PocketBook, and lighter HTML/PDF exports), **Standard** (EPUB 3 with original media resolution for phones, tablets, and desktop apps), or **Text Only** (no inline images). See [docs/READER_PRESETS.md](docs/READER_PRESETS.md).
- **How does WebPullBook handle my data and network requests?** WebPullBook has no developer servers, no analytics, and no telemetry. HTML parsing, XHTML sanitization, image processing, and ZIP/EPUB packaging happen locally inside your browser, and settings/library/cache stay stored on your device (`chrome.storage.local` and `IndexedDB`). Your browser makes direct HTTP/HTTPS requests to the websites and image CDNs you choose to download from (using your active browser session cookies when needed, with anonymous fallback on CDN errors). If you explicitly enable and trigger the optional **AI Assistant**, a compact structural DOM summary goes directly from your browser to your own chosen API provider or local Ollama/LM Studio endpoint (keys remain local and are stripped from config exports). See [docs/PRIVACY.md](docs/PRIVACY.md) and the full [Privacy Policy](https://wiltongabriel.github.io/WebPullBook/privacy.html).
- **What if a website fails to load chapters automatically?** WebPullBook tries automatic SPA rendering and heuristic selector detection automatically; see [docs/SMART_EXTRACTOR.md](docs/SMART_EXTRACTOR.md) for 1st-chapter URL seeding, **Select on page** (with **Pause picking** for popups/ads), Extraction Modes, optional AI structural analysis, and Domain Rules—or open an issue using our site-support template.

---

## Authorship, Maintainers & Contributing

WebPullBook was created and is maintained by **Wilton Gabriel** ([@WiltonGabriel](https://github.com/WiltonGabriel)), with contributions from the open-source community. The project is licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0-or-later)](LICENSE) and follows our [Code of Conduct](.github/CODE_OF_CONDUCT.md).

### Ways to Help — Special Focus on Parser Development

Contributions to **parser development**—whether improving the shared generic extractor or adding new structural parser adapters—are the most impactful way to expand WebPullBook across the web:

- **Develop and add new parser adapters (`src/parsers/`):** When a web novel platform, CMS, or documentation engine uses paginated JSON APIs, AJAX chapter lists, or custom DOM layouts that generic heuristics cannot cover, create a new `BaseParser` subclass in [src/parsers/](src/parsers/index.js) and register it with anonymized HTML test fixtures in [tests/fixtures/](tests/fixtures/snapshots.json). See the step-by-step parser guide in [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-parser-adapter) or on the [Contributing page](https://wiltongabriel.github.io/WebPullBook/contributing.html).
- **Improve generic DOM extraction heuristics (`src/core/` & `src/parsers/generic-html.js`):** Enhance [`BaseParser`](src/core/parser/base-parser.js), [`GenericHtmlParser`](src/parsers/generic-html.js), or [`HtmlSanitizer`](src/core/sanitizer/sanitizer.js) so arbitrary websites, blogs, and mirror domains work out of the box without site-specific rules.
- **Test websites & expand compatibility:** Test sites with WebPullBook and open a PR updating [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) (which automatically updates the official website's compatibility tables).
- **Report layouts or bugs with execution logs:** Open an issue in [Issues](https://github.com/WiltonGabriel/WebPullBook/issues) using the *New Site Layout / Adapter Support* or *Bug Report* template and attach the log file saved via **Logs → Download Log**.
