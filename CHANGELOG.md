# Changelog

**English** | [Português](docs/pt/CHANGELOG.pt.md)

All notable changes to **WebPullBook** are documented in this file.

## [1.12.0] - 2026-12-17 (Beta)

### Parsers & Network Resilience
- **Bookkor Structural Parser (`src/parsers/bookkor.js`, `src/parsers/index.js`, `docs/COMPATIBILITY.md`):** Added the `bookkor` adapter (`Added / Not Officially Tested` tier) for Laravel/Inertia/Vue 3 SSR novel portals (`.ep-chunk`, `article.novel-reader`), supporting JSON-LD/Inertia metadata extraction, ascending paginated chapter lists (`?order=asc&page=` preserving `order=asc` across pagination links), chapter-to-index resolution, `.nv-say` / `span.nv-q` dialogue quote unwrapping, duplicate leading title `<p>` removal, and anti-bot decoy detection (`isAntiBotChallenge` auto-pause).
- **`TabRenderPool` Stale-DOM Navigation Fix (`src/core/network/tab-renderer.js`):** Hardened `isTabNavigationComplete()` so `tabs.update()` waits until `tab.url` actually transitions off `previousUrl` (ignoring premature `loading`/`complete` events on the old page), raised default navigation timeout to `20s`, and added a `finalUrl === previousUrl` guard in `extractFromTab()` so slow chapters can never reuse the previous chapter's DOM.
- **Pause Cleanup, Smart Decoy Banner, Open-Tab Priority & Series Reload Reset (`src/workspace/export/export-runner.js`, `src/core/network/tab-renderer.js`, `src/workspace/book/series-loader.js`, `src/workspace/locales/`, `src/parsers/bookkor.js`):** Closed `TabRenderPool` immediately upon queue pause, excluded `tabPool._tabId` when matching user-opened tabs under `preferOpenTab` (preferring the active/most recent user tab), differentiated silent decoy-throttling pause banners (`msgDecoyContentPaused`) from real CAPTCHA/Cloudflare (`msgAntiBotPaused`) and HTTP rate-limit (`msgRateLimitPaused`) pauses, tuned `BookkorParser` pacing to `3.5s`, and reset `state.seriesRequiresTab` on series reload before applying domain rules so chapter-only tab requirements never force multi-tab SPA rendering on static series indexes.

### Large-Book Performance, Cache Flow & Output Mode Settings
- **Firefox OOM Crash Fix & Cooperative Yielding (`src/workspace/export/export-runner.js`, `src/workspace/book/chapters-ui.js`, `src/core/packaging/epub-builder.js`, `src/exporters/html-exporter.js`, `src/core/packaging/zip.js`):** Replaced per-wave full chapter-table rebuilds with O(1) in-place status updates (`updateChapterRowsInTable`), removed the $O(N^2)$ `getVolumeGroups()` call inside row rendering, added cooperative main-thread yields and abort checks during large exports/packaging, enabled bounded parallel `deflate-raw` ZIP batches (`4` concurrent), and released serialized chapter DOM trees progressively (`_releaseChapterDomAfterSerialize`) during EPUB assembly.
- **Windowed Chapter Table, Event Delegation & Lazy Volume Selects (`src/workspace/book/chapters-ui.js`, `src/workspace/book/volumes-ui.js`, `src/workspace/workspace.js`, `src/workspace/workspace.css`):** Added incremental 150-row rendering (`CHAPTER_TABLE_BATCH_SIZE`) with automatic scroll loading and **Load more / Show all** controls, single delegated listeners on `#chapters-tbody`, lazy volume `<select>` option hydration for books with `> 100` visible chapters, zero-rebuild in-place selection sync (`syncChapterSelectionViews`), and 120 ms filter debouncing.
- **Key-Only IndexedDB Lookups, Smarter Library Cache Actions & Session Restore Fix (`src/core/cache-store.js`, `src/workspace/library/cache-sessions-ui.js`, `src/workspace/export/batch-queue-ui.js`, `src/workspace/book/series-loader.js`, `src/workspace/locales/`):** Added `cacheStore.hasChapterKeys()` using key-only `IDBObjectStore.getKey()` lookups plus memoized `listSessionsWithStats()` so restoring or loading large cached books avoids deserializing full XML bodies into RAM; replaced Library cache card buttons with **Load in Book** (plus conditional **Cached Only** when partially cached); synced `renderSmartAssistant()` and cleared stale assistant state on session restore and batch switches; and clarified restored-session copy to reference browser cache.
- **Configurable Default Output Mode & Persistence (`src/workspace/state.js`, `src/workspace/workspace.html`, `src/workspace/settings/`):** Added **Default Output Mode** (`auto`, `by-volume`, `single`) and **Remember last used Output Mode** (enabled by default) in **Settings -> Export & Formats**, persisting `lastPackMode` and per-session `packMode` snapshots.
- **Cleaner UI Labels (`src/exporters/cbz-exporter.js`, `src/parsers/`, `src/workspace/`):** Removed explanatory parenthetical suffixes from format names (`CBZ`), parser display names, dropdown options, and settings labels across English and Portuguese locales while preserving units and live counters.

## [1.11.0] - 2026-12-13 (Beta)

### Manga, Comic & Webtoon Support (CBZ & EPUB 3 Fixed-Layout)
- **`CbzExporter` & `ComicInfo.xml` v2.0 (`src/exporters/cbz-exporter.js`, `src/core/packaging/comic-helpers.js`):** Added native `.cbz` export preserving strict DOM page ordering, zero-padded archive entries (`0000_cover.<ext>`, `0001_0001.<ext>`), optional small-icon/banner filtering with graceful empty-chapter fail-open protection, `DoublePage="true"` wide-spread detection, and valid `ComicInfo.xml` v2.0 metadata (`YesAndRightToLeft` / `Yes` / `No`, `FrontCover` / `Story`, real `ImageWidth`/`ImageHeight`/`ImageSize`).
- **EPUB 3 Fixed-Layout (`pre-paginated`) & Webtoon Strip (`src/core/packaging/epub-builder.js`, `src/core/packaging/epub-templates.js`, `src/exporters/html-exporter.js`):** Added configurable reading layouts (`auto`, `manga-rtl`, `comic-ltr`, `webtoon`, `reflowable`) emitting W3C EPUB 3 Fixed-Layout metadata (`rendition:layout`, `rendition:orientation`, `rendition:spread landscape`, `page-progression-direction="rtl|ltr"`), per-page `<meta name="viewport">` dimensions parsed from raw raster headers (`readImageDimensions` in `src/core/packaging/image-processor.js`), `rendition:page-spread-center` on wide spreads, and gapless vertical strip styling for Webtoons in EPUB and Single-File HTML.
- **Smart Image-Chapter Extraction & Lazy-Load Auto-Scroll (`src/core/smart/content.js`, `src/core/sanitizer/`, `src/core/network/tab-renderer.js`, `src/parsers/madara-theme.js`, `src/parsers/generic-html.js`):** Added `scoreComicImageContainer()` and comic reader container selectors while filtering clickable recommendation grids, expanded `data-*` lazy image resolution, updated `MadaraThemeParser` and `GenericHtmlParser` single-chapter image thresholds, and added bounded SPA auto-scroll (`scrollLazyImages`) in `TabRenderPool`.
- **AI Key UI Layout & Optional Docs Cleanup (`src/workspace/workspace.html`, `src/workspace/locales/`, `README.pt.md`):** Restored the full-width AI API key input (moving **Save key** / **Remove key** cleanly to the button row and showing masked dots placeholder when saved) and removed redundant `docs/SEO_AND_GITHUB_PAGES.md` and `docs/pt/README.md` while keeping all Portuguese doc mirrors under `docs/pt/`.

### Declarative Parser Rules v2 & Domain Rules Manager
- **Declarative Rule Engine v2 (`src/core/parser/declarative-rule.js`, `src/core/parser/base-parser.js`):** Added URL include/exclude regex filters (`urlIncludeRegex`, `urlExcludeRegex`), automatic secondary-action link filtering (excluding auxiliary `/pdf/`, `/download/`, or comment links unless explicitly matched), item-level title/title-exclude selectors (`titleSelector`, `titleExcludeSelector` for stripping trailing dates/badges), explicit chapter ordering (`auto`, `asc`, `desc`), optional metadata/chapter-title overrides (`bookTitleSelector`, `authorSelector`, `coverSelector`, `synopsisSelector`, `chapterTitleSelector`), rule pause/resume toggles (`enabled`), and rule origin tracking (`manual`, `ai`, `imported`) with full v1 backwards compatibility.
- **Strategic Active Domain Rule Bar, Native-Parser Guard & Full CRUD Modal (`src/workspace/settings/domain-rules-ui.js`, `src/workspace/settings/domain-rules-modal.js`):** Added `#active-domain-rule-bar` inside **Book Metadata** showing active/paused status, rule origin, native-parser override warning, and quick **Edit / Pause-Activate / Delete** controls; added a confirmation guard before saving a domain rule that overrides an active dedicated parser; and added `#domain-rules-modal` to list, search, create, edit v2 fields (keeping `#rule-edit-domain` editable in **New Rule** even when a series URL is loaded), toggle, delete with confirmation, and export/import single JSON rules or bundles.

### Agentic AI Assistant v2
- **Write-Only API Key & Native Cover Preservation (`src/workspace/settings/`, `src/core/ai/`, `src/workspace/assistant/`):** Converted AI API key storage to write-only (**Save key** / **Remove** buttons with immediate input clearing and no reveal toggle), removed cover extraction (`coverSelector` / `coverUrl`) from AI digests/prompts/plans so covers remain strictly native, and guarded metadata application so AI only fills empty title/author/synopsis fields.
- **Timeout Hardening, Cancel Control & `[AI]` Diagnostics (`src/core/ai/ai-client.js`, `src/core/ai/ai-analyzer.js`, `src/workspace/assistant/ai-assistant-ui.js`):** Increased per-step AI request timeout from `30s` to `75s` (mapping timeout aborts to explicit timeout messages instead of `"signal is aborted without reason"`), added a **Cancel** control (`#btn-smart-ai-cancel`), and logged compact `[AI]` digest size, step timings, and tool counts.
- **Surgical DOM Digests & Read-Only Tool Loop (`src/core/ai/ai-digest.js`, `src/core/ai/ai-tools.js`, `src/core/ai/ai-client.js`, `src/core/ai/ai-analyzer.js`):** Enriched DOM digests with pruned structural HTML skeletons (`sampleFirstHtml`, `sampleLastHtml`, `sampleHtml`, `metadataHints`) and added read-only local DOM tools (`inspect_html`, `test_rule`) in a bounded multi-turn loop across Gemini, OpenAI-compatible, and Ollama providers so the assistant detects trailing dates or auxiliary action links and self-corrects before submitting a rule.
- **Live Step Progress & Iterative Refinement (`src/workspace/assistant/ai-assistant-ui.js`, `src/workspace/assistant/ai-preview-modal.js`):** Added step-by-step live status feedback (`#ai-progress-status`), a **Refine with AI** action (`#btn-smart-ai-refine`) passing the previous plan alongside user hints, and Declarative Rule v2 badges in `#ai-preview-modal`.
- **Multi-Match Content Resolution & Truncation Guard (`src/core/parser/declarative-rule.js`, `src/core/parser/base-parser.js`, `src/core/ai/ai-tools.js`, `src/core/ai/ai-analyzer.js`):** Replaced single-node `querySelector()` custom content lookup with `resolveCustomContentRoot()` (filtering layout chrome, choosing the dominant cell, or merging split paragraphs/comic strips), and added baseline chapter coverage checks in `test_rule` and `validateAiExtractionPlan` so AI-proposed selectors cannot silently truncate full chapters.

### Architecture, Library/Cache Integrity, UI Copy & Fixes
- **Library/Cache Rule Sync, Compact Sidebar & README Streamlining (`src/workspace/`, `README.md`, `README.pt.md`):** Applied full Declarative v2 / paused-rule checks (`buildOptionsFromDomainRule`) and `[LIB]` / `[CACHE]` logs across Library update checks and cache session restores; tightened the export sidebar controls (`By Volume` / `Single File`, simplified Safe Mode description); and streamlined `README.md` / `README.pt.md`.
- **Final SRP Splits, Root Doc Cleanup, Suite Split & Heading Spacing (`src/core/`, `src/workspace/`, `docs/CHROMEWEBSTORE.md`, `tests/`):** Extracted `options-previews-ui.js` and `epub-frontmatter-templates.js`, moved `CHROMEWEBSTORE.md` to `docs/CHROMEWEBSTORE.md`, reorganized tests into `tests/{core,parsers,workspace,tooling}/` (splitting `workspace.test.js` into 4 domain suites with shared `tests/helpers/workspace-env.js`), and fixed `extractCleanHeadingText()` spacing across `<br>` and block-level child elements inside headings.
- **Inline-Prose Nav-Link Guard, CodeQL Cleanup & Live Parser Verification (`src/core/sanitizer/sanitizer.js`, `src/core/smart/url-heuristics.js`, `docs/COMPATIBILITY.md`):** Guarded `HtmlSanitizer.isNavContainer()` and `NAV_LINK_PATTERNS` / `nextPrevUrls` stripping via `isStandaloneNavLink()` so inline prose anchors (e.g., `"The next chapter will..."`) are never deleted from chapter sentences, removed a redundant CodeQL-flagged initializer in `isTaxonomyUrl()`, and promoted `mediawiki` to `Verified & Tested` following live end-to-end verification across encyclopedia articles and subpage books.
- **Table `<caption>` EPUB 3 Validity & Legacy Table/Body Prose Fallbacks (`src/core/sanitizer/sanitizer.js`, `src/core/smart/content.js`):** Added `'caption'` to `ALLOWED_TAGS` so table captions remain valid inside `<table>` under W3C EPUBCheck instead of unwrapping to bare text, and added `<td>` table-cell and direct-`<body>` prose fallbacks (stripping boilerplate headers/footers) in `findSmartContentRoot()` for classic essay pages and single-file HTML books.

### Universal Smart Extractor, Visual Picker & MediaWiki Support
- **Smart Extractor Upgrades & Extraction Modes (`src/core/smart/`, `src/parsers/generic-html.js`, `src/workspace/assistant/`):** Added configurable Extraction Modes (`auto`, `assisted`, `manual`, plus `custom`), 1st-chapter and optional 2nd-chapter URL seeding via Lowest Common Ancestor (`inferChaptersFromSeed`) and numeric range generation, non-link JS row discovery, `<select>` / JSON-LD `ItemList` / RSS-Atom discovery, 1-hop **Next Chapter** confirmation with live crawl progress & **Stop** control, inline boilerplate comparison (`detectRepeatedChapterBoilerplate`), and stricter filtering against inline prose links, wiki utility URLs/namespaces (`?action=edit`, `redlink`, `oldid`, `diff`, `Special:`, `File:`, `Category:`), and wiki navbox/hatnote/ambox/reference blocks.
- **Interactive Visual Selector Improvements (`src/workspace/tabs/visual-picker.js`):** Added **Pause picking** (`P` / `Alt+Click`) to close overlays or popups safely on the target page, kept **Cancel** on the site tab, added **Done** confirmation for single-element pick modes (`content`, `exclude`, `next`), and prevented isolated non-link clicks from jumping away.
- **MediaWiki Structural Parser & Selector Priority Fixes (`src/parsers/mediawiki.js`, `src/core/parser/parser-helpers.js`):** Added dedicated `mediawiki` structural adapter (`Added / Not Officially Tested` tier) for wiki articles and subpage book indexes (`#mw-content-text .mw-parser-output` priority over `.mw-indicator` and `/Print_version` exclusion), plus `queryFirstSelector()` priority-ordered selector evaluation across adapters so fallback selectors no longer short-circuit early.

### Optional AI Assistant (BYOK & Local)
- **Privacy-Gated AI Analysis & Hardened Validation (`src/core/ai/`, `src/workspace/assistant/ai-assistant-ui.js`, `src/workspace/assistant/ai-preview-modal.js`):** Added opt-in AI structural analysis supporting Google Gemini, OpenAI-compatible HTTPS endpoints, and local loopback servers (`Ollama`, `LM Studio`), with one-time consent dialog, model auto-discovery, inline notices, hardened secondary-action URL noise filtering (such as `/pdf/` sublinks), multi-link row diagnostics, automatic descending-to-ascending chapter order normalization, dedicated-parser awareness, paginated **View more** modal (`25`/page + search + page jump), and clear explanations distinguishing **Apply & Save Rule for Domain** vs. **Apply to this book only**.

### Workspace UX, Architecture & Documentation
- **Separated Action Panels, Short-Chapter Guard, Clear Series & Responsive Settings (`src/workspace/`):** Separated **Extraction Assistant**, **AI Assistant**, and always-visible **Report site on GitHub** (`04_parser_support.yml` pre-fill), added **Clear Series** confirmation reset, optional short-chapter skipping (disabled by default, 50-word minimum), dismissible top notices with confirmation on warnings/errors, multi-phase export progress tracking, minimalist SVG toolbar icons, and a balanced two-column responsive layout in **Settings** eliminating vertical card whitespace.
- **SRP Modularization, Subfolder Architecture & Bilingual Guides (`src/core/`, `src/workspace/`, `docs/`, `website/`):** Split monolithic modules along Single Responsibility boundaries and organized `src/core/` (`ai`, `network`, `packaging`, `parser`, `sanitizer`, `smart`) and `src/workspace/` (`assistant`, `book`, `export`, `library`, `settings`, `tabs`, `ui`) into domain subfolders with zero circular imports; added `docs/PRIVACY.md` & `docs/SMART_EXTRACTOR.md` (with `docs/pt/` mirrors) and refreshed project descriptions across docs and the bilingual website.

## [1.10.0] - 2026-11-28 (Beta)

### Export Profiles, Cleaner Paragraphs & EPUB Navigation
- **Multi-Format Export Profiles & `<br />` Normalization (`src/workspace/state.js`, `src/workspace/options-storage.js`, `src/exporters/html-exporter.js`, `src/core/sanitizer.js`):** Decoupled export profiles from `outputFormat` and replaced brand-named presets with four function-first profiles (`standard`, `compact`, `textonly`, `compat` + `custom`) with legacy preset migration, format-aware summaries, `compressImages` support in HTML/PDF exports, and `<br />` → `<p>...</p>` prose normalization (fixing oversized single-block chapters in translators such as Calibre Ebook Translator and improving KF8/KFX typography while preserving short verse).
- **Clickable EPUB TOC, Book Start Page & Front-Matter Detection (`src/core/epub-builder.js`, `src/core/epub-templates.js`, `src/workspace/chapters-ui.js`):** Separated EPUB 3 technical `OEBPS/nav.xhtml` (`properties="nav"`, manifest-only) from the visible clickable `OEBPS/text/toc.xhtml` in `<spine>`, added `infoPageMode`, `tocPageMode` (`always` / `auto` / `none`), and `bookStartPage` (`chapter` / `cover` / `info` / `toc`), plus automatic detection and chapter-table badges for site-authored leading Info/TOC pages.

### Merge Tabs (Merge / Batch), Cover Editor & Workspace Safety
- **Merge Tabs (`Merge` / `Batch`) & Per-Tab Parser Detection (`src/workspace/tab-picker.js`, `src/workspace/batch-queue-ui.js`, `src/parsers/index.js`, `src/core/base-parser.js`):** Added two explicit modes in **Merge Tabs** (**Merge** for single-volume or separate-book packaging with per-book metadata/cover/filename, and **Batch** to load each tab as a standalone multi-chapter/multi-volume book in the batch queue with bulk export and Save-to-Library) and fixed `resolveParserForChapterUrl` / DOM-based `detectChapterParser` so specialized adapters run instead of locking onto `generic-html`.
- **Responsive Cover Editor, Confirmation Modals & Silent-Download Diagnostics (`src/workspace/cover-editor.js`, `src/workspace/logger.js`, `src/workspace/download-storage.js`):** Added a responsive desktop/Android Cover Editor modal (`#btn-edit-cover` → zoom `30%`–`300%` with pinch/wheel, pan, draggable crop handles, aspect presets, zoom-out background fill, rotate/flip, preserving original cover URL for Reload Cover), confirmation dialogs before clearing cache or removing library entries, and browser Save-As prompt detection with a discreet hint when browser settings override silent downloads.
- **End-of-Book Page Defaults, Expanded About Tab & Cover Crop Precision (`src/workspace/options-storage.js`, `src/workspace/cover-editor.js`, `src/workspace/workspace.html`):** Pre-filled editable defaults for the End-of-Book page title/message with a live preview (`#end-page-preview`), anchored Cover Editor image positioning so dragging corner crop handles keeps the underlying image stationary (with free-crop preservation on reset, dynamic corner cursors, and larger touch hit areas), and expanded the **About** tab with concise **Export Profiles** and **Key Features** summary cards.

### Documentation, Website & Screenshots
- **Refreshed Docs, Bilingual Website & Store Screenshots (`README.md`, `CONTRIBUTING.md`, `CHROMEWEBSTORE.md`, `website/`):** Aligned repository guides, store listing copy, and bilingual website pages with the function-first Export Profiles, Merge/Batch workflows, and Cover Editor; replaced all workspace screenshots with fresh `1280×800` 24-bit RGB captures (including `workspace-cover-editor.png`) and expanded automated unit/parser regression tests across Normal, Merge, and Batch flows.

## [1.9.0] - 2026-11-28 (Beta)

### Workspace UX, Settings Reorganization & Mobile Polish
- **Settings Tab & Cleaner Header (`src/workspace/`):** Renamed **Advanced Options** to **Settings** (`Configurações`), removed the topbar language and theme dropdowns for an uncluttered desktop and Android header, and moved **Interface Language** and **Interface Theme** directly below **Reader Profile** inside **General & Reader Profile** (preserving your active Reader Profile when switching language or theme).
- **Split Files vs. Export & Formats (`src/workspace/workspace.html`, `src/workspace/settings-io.js`):** Separated the combined files card into dedicated **Files & Destination** and **Export & Formats** sections, each with its own **Restore Default** button.
- **PDF & Markdown Export Options (`src/exporters/html-exporter.js`, `src/exporters/markdown-exporter.js`):** Added configurable **PDF** page size (`Auto`, `A4`, `Letter`, `A5`), margins (`Standard`, `Compact`, `Wide`), and per-chapter page breaks (`pdfPageSize`, `pdfMargins`, `pdfChapterBreak`), plus optional **YAML frontmatter** metadata (`mdYamlFrontmatter`) on Markdown exports for Obsidian and Logseq.
- **Post-Export Toast, Save-Folder Hint & Log Confirmation (`src/workspace/logger.js`, `src/workspace/download-storage.js`, `src/workspace/workspace.js`):** Added a discreet post-export toast showing the exact saved destination path, browser-compatibility guidance when choosing a custom folder outside `Downloads`, and a confirmation dialog before clearing execution logs.
- **Expanded About Tab, Footer, Touch-Swipe Tabs & Firefox for Android Download Fix (`src/workspace/`):** Added the **About** tab (overview, 3-step guide, output formats summary, shortcuts/troubleshooting tips, and project/release links), a minimalist workspace footer, a horizontal touch-swipe tab bar with soft edge-fade hints, and automatic `<a download>` routing on Firefox for Android (preventing exports from stalling on Android's stubbed `chrome.downloads.download` API) verified natively on Firefox for Android.

## [1.8.1] - 2026-11-28 (Beta)

### Workspace UI, Localization & Cleanup
- **Consistent Tab Icons (`src/workspace/icons.js`, `src/workspace/workspace.html`):** Added minimalist Lucide-style stroke icons (`book-open`, `library`, `terminal`) alongside `sliders` across all four workspace navigation tabs.
- **Localized Output Formats (`src/workspace/options-storage.js`, `src/workspace/locales/`):** Attached `data-i18n` keys to all `#output-format` options so **Print-to-PDF**, **Single-File HTML**, and **Plain Text** translate live between English and Portuguese.
- **Documentation Heading Cleanup (`src/core/base-parser.js`, `src/core/sanitizer.js`):** Stripped Sphinx/MkDocs permalink anchor links (`.headerlink`, `.anchorjs-link`, trailing `¶` / `#` heading anchors) from extracted series/chapter titles and sanitized chapter headings while keeping footnotes and prose pilcrow characters intact.

### Official Website & Release Distribution
- **Browser Download Cards & Direct Release Links (`website/`):** Reorganized the bilingual Home and Installation pages with side-by-side cards for **Mozilla Firefox (Desktop 128+ & Android 142+)** and **Chrome & Chromium browsers**, followed by direct manual download links to **GitHub Releases** (shipping both standalone Chrome and Firefox ZIP packages with SHA-256 checksums) and source-build instructions.

## [1.8.0] - 2026-11-28 (Beta)

### Output Formats, Workspace UX & Quality Guards
- **Print-to-PDF Export (`src/exporters/pdf-exporter.js`, `src/exporters/html-exporter.js`, `src/workspace/download-storage.js`):** Added dedicated **PDF (Imprimir / Salvar PDF)** output format (`outputFormat: "pdf"`) and book-grade `@page` + `@media print` typography (light print color scheme, clean page breaks across cover, TOC, chapters, and closing page, plus `break-inside: avoid` for images, tables, quotes, and code blocks), triggering the browser's native Save-as-PDF print dialog via a hidden iframe with the book title pre-filled.
- **Short-Chapter Warnings (`src/workspace/export-runner.js`, `src/workspace/logger.js`):** Emits a light warning in logs, chapter status badges, and the post-export report whenever an extracted chapter has fewer than 50 words and zero images, helping spot incomplete or blocked pages before transferring to an e-reader.
- **Keyboard Shortcut (`src/workspace/workspace.js`):** Added `Ctrl+Enter` / `Cmd+Enter` in the workspace to start packing when chapters are selected and no modal or text area is active.

### Firefox for Android (142+), Dual Store Packaging & Reviewer Readiness
- **Firefox for Android Compatibility (`manifest.json`, `src/background/service-worker.js`, `src/workspace/`):** Declared `browser_specific_settings.gecko_android` (`strict_min_version: "142.0"`), added automatic `<a download>` fallback when `chrome.downloads` is unavailable or unsupported on mobile, omitted unsupported `tabs.create({ index })` cleanly, adapted destination/path previews for flat mobile downloads, and added responsive mobile/touch CSS rules (`100dvh` dialogs, 40px touch targets, coarse-pointer checkboxes, and wrapping visual selector HUD).
- **Dual Chrome & Firefox Packaging (`scripts/package-extension.mjs`, `.github/workflows/`):** Added target-specific packaging (`npm run package:chrome`, `npm run package:firefox`, `npm run package:all`) generating clean `WebPullBook-v<version>-chrome.zip` (stripping `background.scripts`, `browser_specific_settings`, and `README*.md`) and `WebPullBook-v<version>-firefox.zip` (stripping `background.service_worker`) from the same codebase across CI and GitHub Releases.
- **Store Listing, Promo Tile & Privacy Alignment (`CHROMEWEBSTORE.md`, `website/`):** Created the 24-bit RGB `440×280` Chrome Web Store Small Promo Tile (`website/assets/images/cws-promo-small-440x280.png`) and aligned `CHROMEWEBSTORE.md` and bilingual Privacy/Installation pages (`website/privacy.html`, `website/pt/privacy.html`, `website/installation.html`, `website/pt/installation.html`) with store reviewer guidelines.

## [1.7.2] - 2026-11-24 (Beta)

### Workspace UI, Parsers & Packaging
- **Minimalist SVG Icons & Localized Parser Label (`src/workspace/`):** Replaced remaining text/glyph markers across primary buttons, pickers, modals, and status banners with SVG icons built strictly via `document.createElementNS` (zero emojis, zero `innerHTML`) aligned across all themes, and tagged the automatic parser option with `data-i18n` for live language switching.
- **Parser & XHTML Integrity (`src/parsers/madara-theme.js`, `src/core/base-parser.js`, `src/core/xhtml-serializer.js`):** Stripped promotional leading boilerplate from `MadaraThemeParser` synopses, hardened `BaseParser` title/synopsis heuristics (`h1.entry-title` priority and TOC-heavy `.entry-content` rejection), and fixed `<ol>` footnote `<aside>` nesting and EPUB 2 element normalization in `serializeChapterXhtml()`.
- **Lean Extension ZIP & Dev Tooling (`package.json`, `.github/workflows/`):** Reduced extension archive size using `zip -9 -r` over core runtime files (`manifest.json _locales icons src LICENSE README.md README.pt.md`, omitting `docs/`), migrated tests from manual shims to `jsdom` + `fake-indexeddb` with zero runtime dependencies, added `@biomejs/biome` and local `addons-linter`, and added automated Firefox 128+ MV3 E2E testing to CI.

### Official Website & Documentation
- **Bilingual Website Overhaul (`website/`, `docs/`):** Rebuilt all 14 English and Portuguese pages with a layperson-first Home summary, deep-dive Advanced Options documentation, practical e-reader Installation tips, expanded FAQ, store-grade Privacy Policy, and a two-part Contributing guide with clickable stretched-link cards and Issue template links; fixed `.callout > strong` inline rendering, added favicons and a unified header language/theme popover, relocated `docs/pt/READER_PRESETS.pt.md`, regenerated 1280×800 dark-mode screenshots (`aether-archive.example`) and the AGPLv3 social preview banner, and added scalable Compatibility search/filtering with automated `sitemap.xml`/`robots.txt` verification.

## [1.7.1] - 2026-11-23 (Beta)

### Security, Integrity & EPUB/Export Reliability
- **Sanitization, XHTML & EPUB 2/3 Compliance (`src/core/sanitizer.js`, `src/core/xhtml-serializer.js`, `src/core/epub-builder.js`, `src/core/epub-templates.js`):** Stripped XML 1.0 illegal control chars and unpaired surrogates (`stripInvalidXmlChars`), made `serializeChapterXhtml` idempotent via node cloning, normalized EPUB 2 markup (`<figure>`, `<figcaption>`, `<blockquote>`), guarded pop-up footnotes, decoded UTF-8 `__cf_email__`, parsed comma-safe `srcset`, mapped `<u>`/`<s>` to `wpb-*` spans, pruned dangling `#fragment` links, normalized BCP-47 languages, converted `image/bmp` covers/images, and localized generated book labels (`Cover`, `Author`, `Synopsis`, `Table of Contents`, `Start`, `Information`, `End of Book`) across EPUB, HTML, Markdown, and TXT exporters.
- **Image & Archive Hardening (`src/core/image-processor.js`, `src/core/zip.js`, `src/exporters/html-exporter.js`):** Expanded 512-byte magic-byte MIME sniffing (skipping UTF-8 BOM/comments and rejecting SVG/HTML payloads), added white `#ffffff` JPEG canvas flattening, enforced ZIP32 bounds/path-traversal/duplicate-entry checks with `deflate-raw` error fallback, escaped `</style` in `HtmlExporter`, scoped per-chapter HTML IDs, and embedded chapter images as offline `data:` URIs.
- **Storage, Workspace & Import Security (`src/workspace/`, `src/core/text-utils.js`):** Added `sanitizeImportedOptions()`, `sanitizeDomainRules()`, `sanitizeCoverPreviewUrl()`, and path-traversal guards in `sanitizePathSegment()`, `buildOutputPath()`, and `writeBlobToDirectoryHandle()`; fixed Blob URL lifecycle revocation via `chrome.downloads.onChanged`.

### Concurrency, Networking, Parsers & CI
- **DNR, SPA & Cache Concurrency (`src/core/dnr-rules.js`, `src/core/net-fetcher.js`, `src/core/cache-store.js`, `src/core/rate-limiter.js`, `src/background/service-worker.js`):** Serialized DNR mutations with `withDnrLock` and ref-counted image slots (`120..129`) while preserving Firefox rule ID `1` and cleaning orphaned workspace rules; added 30s HTTP timeouts, RFC 9110 HTTP-date `Retry-After`, post-redirect URL verification in `TabRenderPool`, query-aware `PageDomCache`, single-flight `enforceStorageCap()`, `<parsererror>` cache rejection, and monotonic UI sequence guards.
- **Parser & Selector Fixes (`src/core/base-parser.js`, `src/core/parser-helpers.js`, `src/core/selector-utils.js`, `src/parsers/`):** Added `MadaraThemeParser` `POST /ajax/chapters/` pre-SPA extraction, RoyalRoad `expectedFictionId` validation, ScribbleHub `?toc=` `NaN` guards, NovelMania `<dl>` & pagination cap fixes, image-only chapter support, and prefix-safe multi-digit chapter ordering (`ensureAscendingChapterOrder`).
- **UI Hygiene, Test Shims & CI Hardening:** Removed emojis across docs, website, and extension UI; improved `data-i18n-aria`/`data-i18n-alt` parity; strengthened `dom-shim` and `idb-shim` fidelity; and pinned `addons-linter` + EPUBCheck SHA-256 verification in CI/Release workflows.

## [1.7.0] - 2026-11-23 (Beta)

### Firefox MV3, Localization & Store Readiness
- **Manifest Localization (`_locales/`):** Added native `default_locale: "en"` (`en`, `pt_BR`) manifest localization and wired CI validation (`addons-linter` on the release ZIP layout) in `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and `scripts/check.mjs`.
- **Firefox Permissions & Image Fetching (`src/workspace/`, `src/core/`):** Added the non-intrusive Firefox MV3 host-permissions banner in `workspace.html` (`chrome.permissions.request`), preserved Firefox `Origin`-removal rule ID `1` while adding temporary DNR `Referer` hotlink image fallback rules (`120..129`), extended `toHighResCoverUrl()` to strip `resize` and numeric `w`/`h` parameters, and DOM-mounted blob downloads for mobile/Firefox reliability.

### Workspace Diagnostics, Parser Engine & Test Architecture
- **Inline Test Selectors (`src/workspace/series-loader.js`):** Added `#btn-test-selectors` and `#selector-test-result` under **Advanced Options** to validate CSS selectors, report matched chapters/words/images, and support cache-bypassing previews (`openChapterPreviewForTarget(..., { bypassCache })`) without altering saved domain rules.
- **Parser & Core Deduplication (`src/core/parser-helpers.js`, `src/core/selector-utils.js`, `src/parsers/`):** Shared URL, text-set, DOM descendant, selector-building, and inline JSON extraction helpers across `BaseParser` adapters and upgraded `loadSeriesWithParser()` to single-pass `ParserRegistry.detectWithScores()` scoring.
- **Test Split & Real Chromium E2E (`tests/`):** Separated core networking/rate-limiter/path tests into `tests/net-fetcher.test.js`, `tests/rate-limiter.test.js`, and `tests/text-utils.test.js`, introduced `tests/helpers/parser-snapshot.js`, and expanded Playwright E2E coverage for `sourceTabId` live DOM capture, JavaScript-hydrated SPA `TabRenderPool` fallback, and inline selector diagnostics.

### Website, Documentation & License Migration
- **Official Website & Automation (`website/`, `scripts/`):** Removed stale client-side `syncDocsFromRepo()` overrides in `website/assets/js/site.js`, automated `[data-wpb-link]` store/repository links, Index JSON-LD metadata, and shallow-safe `sitemap.xml` `<lastmod>` synchronization in `scripts/sync-website.mjs`, updated SEO & distribution guidance, pointed release notes to AMO, added **Guardrails & Single Sources of Truth** to `AGENTS.md`, and resolved CodeQL scanning alerts.
- **License (`AGPL-3.0-or-later`):** Updated project license to **GNU Affero General Public License v3.0 (`AGPL-3.0-or-later`)**.

## [1.6.1] - 2026-11-20 (Beta)

### UI & Cover Refinements
- **Reload Cover Button (`src/workspace/cover-ui.js`):** Replaced the **High-Res** cover button with **Reload Cover**, which restores the original series cover after **Generate Cover**, **Clear Cover**, or a local upload (re-fetching it from the source page when needed) and automatically applies the high-resolution URL upgrade. Pasted cover URLs are also upgraded automatically.
- **Cover Preview Proportion:** Fixed the cover preview frame to a vertical `2:3` book ratio instead of a squarish box.
- **Cleaner Selectors:** Removed flag and theme emojis from the workspace language (`Português` / `English`) and theme selectors.

### Documentation
- Added the concise `MAJOR.MINOR.PATCH` versioning policy to `AGENTS.md` and `CONTRIBUTING.md`, and recorded the Firefox for Android roadmap and Mozilla Add-ons readiness notes in `CHROMEWEBSTORE.md`.

## [1.6.0] - 2026-11-20 (Beta)

### New Features & Compatibility
- **NovelBin Structural Adapter (`src/parsers/novelbin.js`):** Added React SPA adapter with structural DOM detection, automatic direct chapter-to-index resolution, JSON-LD author and full metadata extraction, cover support, and anonymized regression fixtures (verified end-to-end across multiple works with W3C EPUBCheck).
- **Generic SPA Engine & Sanitizer Upgrades:** Fixed `TabRenderPool` stale-URL race condition when reusing a background tab across chapters; added `waitForSelector` and visible `.skeleton` checks in `waitForDomStabilityInTab`; fixed `looksLikeSpaShell()` to ignore `<noscript>` SEO fallbacks; ignored site-brand `meta[name="author"]` matching `og:site_name` in `BaseParser`; stripped `.sr-only` / `.visually-hidden` elements and separator-normalized / wrapper-nested duplicate chapter headings in `HtmlSanitizer`.

### Security, Website & Documentation
- **Security Hardening & Tooling:** Hardened URL and redirect validation (`resolveSafeHttpUrl`, `assertSafeHttpUrl`, `sanitizeCoverPreviewUrl`), eliminated filesystem TOCTOU patterns, enabled CodeQL `security-and-quality` scanning, updated `.github/SECURITY.md` and `.github/CODE_OF_CONDUCT.md`, and upgraded GitHub Actions workflow dependencies.
- **Official Website & Bilingual Documentation:** Added a 5-theme selector, mobile single-row header down to 360px, automated `scripts/sync-website.mjs` synchronization, privacy-friendly GoatCounter analytics, English-default release/repository documentation with organized `docs/pt/` Portuguese mirrors, expanded `CONTRIBUTING.md`, and narrowed GitHub Pages deploy triggers.

## [1.5.0] - 2026-11-20 (Beta)

### New Features & Fixes
- **Automatic Default Cover with Logo (`src/workspace/cover-ui.js`):** When a source page has no detectable cover image (or when creating a book via **Merge Tabs** or after a remote cover load failure), WebPullBook automatically generates and applies a default cover featuring the official project emblem, book title, and author (also available manually via **Generate Cover**).
- **End-of-Book Page (`OEBPS/text/end.xhtml` — Closing / Colophon):** Configurable closing page under **Advanced Options → Files & EPUB Standard** (supporting custom heading, multi-line closing message, book summary, source URL link, and credits/generation date); the Table of Contents (`nav.xhtml` / `text/toc.xhtml`) always remains at the start of the book when enabled.
- **Volume & Chapter Multi-Selection (`Ctrl+Click` & `Shift+Click`):** Added toggling behavior to **Select All** on Volumes, `Ctrl+Click` individual toggles and `Shift+Click` range selection directly on volume chips and chapter rows, plus normalization of generic chapter headings (`"Capítulos"`, `"Chapters"`, `"Sumário"`) to **`Volume 01`**.
- **Per-Domain CSS Selector Isolation:** CSS selectors and regex strip filters (`customListSelector`, `customContentSelector`, `customExcludeSelector`, `customStripPatterns`) are no longer persisted globally in `wpbOptions` (staying scoped to the active site session or saved **Domain Rules**), with automatic fallback in `BaseParser` to native adapter extraction when a stale custom selector matches zero chapters.
- **Centralized Manual Latency in Advanced Options:** Manual delay between chapters (`0–30000 ms`, adjustable live and independent from Safe Mode) consolidated under **Advanced Options → Network, SPA & Resilience**.
- **Official Website (GitHub Pages), Documentation & Security Tooling:** Static bilingual website under `website/` synced automatically from repository documentation, `AGENTS.md`, `CHROMEWEBSTORE.md`, GitHub Pages workflow (`pages.yml`), CodeQL `security-and-quality` scanning (`codeql.yml`), and Dependabot monitoring (`dependabot.yml`), alongside URL protocol hardening (`resolveSafeHttpUrl`, `assertSafeHttpUrl`, `sanitizeCoverPreviewUrl`) and Web Crypto UUID generation.

## [1.4.0] - 2026-11-20 (Beta)

### New Features
- **Redesigned Reader Profiles:** Added **Kindle (Legacy)** (EPUB 2, tailored for *Send to Kindle*) and **Kindle (Modern)** (EPUB 3 for Calibre/KFX), alongside Modern Default, Kobo & E-Readers, Text Only, and Legacy Default. All profiles preserve image color (removed forced grayscale conversion). Updated selector order (`Legacy Default` above `Custom`). Reference guide available in `docs/READER_PRESETS.md` / `docs/pt/READER_PRESETS.pt.md`.
- **Profile Selector in Advanced Options:** Profiles act as complete fixed presets—picking a profile updates all corresponding advanced fields immediately, while modifying any advanced option switches the selector to **Custom** automatically.
- **Start-of-Book TOC & Customizable Information Page:** Table of Contents (`nav.xhtml` / `text/toc.xhtml`) placed at the start of the book by default (with options to disable, move to end, or customize its title); Information Page allows toggling title, author/language/chapters, genres, source link, and synopsis.
- **Loading Overlay & Active-Tab Live DOM Capture:** Instant loading overlay (`#loading-overlay`) on workspace launch and live DOM capture directly from the active tab (`sourceTabId`) via `service-worker.js` + `PageDomCache`, avoiding cold `fetch()` calls on SPAs and authenticated sessions.
- **Resilient Image Pipeline & `[IMG]` Logs:** Binary magic-byte MIME sniffing (fixes `octet-stream` and rejects HTML 200 error pages disguised as images), automatic fallback to raw bytes if canvas conversion fails, anonymous retry (`credentials: 'omit'`) on HTTP errors, content-hash deduplication across distinct URLs, animated GIF/APNG/WebP preservation, `srcset`/`<picture>`/`data-orig-file` resolution, and detailed `[IMG]` logging.
- **`GenericHtmlParser` & XHTML Sanitizer Upgrades:** Added `<br>`-separated prose support, TOC vs. chapter classification (`isTableOfContents`), explicit TOC link discovery, automatic ascending order normalization, exact adjacent `nextPrevUrls` removal, `__cf_email__` decoding, `wp-block-spacer` → `<hr>` conversion, inline-wrapped block unwrapping, leading duplicate heading removal, and internal cross-chapter EPUB link rewriting.
- **Adaptive Safe Mode, Manual Delay & SPA Security:** `AdaptiveRateLimiter` with dynamic latency/error backoff, `Retry-After` compliance, and cooperative waiting; reusable `TabRenderPool` (1 background worker tab per queue), DOM stabilization wait, per-domain anti-bot circuit breaker, strict `http(s):` validation, and **"Open page to verify"** banner button.
- **Library & Batch Updates:** Added **Download All Updates** to check and export newly published chapters across saved works, plus optional unified vs. by-site grouping with domain filter and origin badges.
- **Visual Selector Picker (`Pick`), Quick Edit & Merge:** Preview and inline quick-edit/merge chapters (with `Edited` badge), **EPUB 3 Pop-up Footnotes**, and `COMPATIBILITY.md` structured into 4 tiers.
- **Always-Visible Pause / Cancel Controls:** Cancel prompts for confirmation, and closing an active export tab triggers a browser confirmation prompt (Chrome and Firefox).
- **Diagnostic Logs:** Structured prefixes (`[NET]`, `[TAB]`, `[SPA]`, `[IMG]`, `[SAFE]`, `[PARSER]`, `[BUILD]`, `[AUTO]`, `[CFG]`, `[DONE]`) with All/Warnings/Errors filters and **Copy Log** button.

### Architecture & Testing
- Modularized codebase following the **Single Responsibility Principle (SRP)**:
  - `src/core/` split into focused modules (`base-parser.js`, `net-fetcher.js`, `rate-limiter.js`, `dnr-rules.js`, `image-processor.js`, `epub-templates.js`, `epub-css.js`, `text-utils.js`, `selector-utils.js`, `xhtml-serializer.js`, with `parser-engine.js` as a backwards-compatible facade).
  - `src/workspace/` split into focused UI controllers (`state.js`, `i18n.js` + `locales/`, `logger.js`, `options-storage.js`, `directory-handle.js`, `domain-rules-ui.js`, `chapters-ui.js`, `cover-ui.js`, `chapter-modals.js`, `volume-modals.js`, `series-loader.js`, `export-runner.js`, `download-storage.js`, `library-ui.js`, `library-view.js`, `cache-sessions-ui.js`, `settings-io.js`, `tab-picker.js`, `workspace.js`).
- Added per-chapter parser resolution (`resolveParserForChapterUrl`) for multi-domain books and *Merge Tabs*.
- Expanded test suite (`54` unit/integration tests covering image pipeline, Adaptive Safe Mode, SPA security, generic extractor, presets, and i18n parity) plus Playwright Chromium E2E and W3C `EPUBCheck` in CI.

## [1.3.0] - 2026-11-15 (Beta)

### New Features & Compatibility
- **Mozilla Firefox (128+) Support:** Cross-browser Manifest V3 (`background.scripts` + `browser_specific_settings.gecko`) and automatic removal of the `Origin: moz-extension://` header via `declarativeNetRequest` in `service-worker.js` to avoid CORS rejections when fetching chapters and covers on Firefox.
- **Heuristic CSS Selector Assistant:** Added **Auto-detect selectors** under **Advanced Options**, analyzing the index and sample chapter DOM (with SPA tab fallback) to suggest chapter list, content body, and exclusion selectors automatically.
- **Generic Extractor & Sanitizer Improvements:**
  - *"Innermost Node Wins"* rule in `GenericHtmlParser.findChapterContentRoot()` to prioritize true prose containers over outer wrappers.
  - Expanded `BaseParser` detection for JSON-LD metadata (`genre`, `creativeWorkStatus`), `<dl>` pairs (`Author`, `Status`), synopses (`[data-testid*="synopsis"]`, `[itemprop="description"]`), `<time>` stripping from chapter titles, `.sr-only` cleanup inside `<h1>`, and volume inference from ancestor headings.
  - Selective preservation of intra-chapter footnote anchors (`#id`) in `HtmlSanitizer` and removal of top-level `<style>` hidden decoy classes.
- **Verified Adapters:**
  - **Royal Road** (`royalroad.js`), **Novel Mania** (`novelmania.js`), and **Scribble Hub** (`scribblehub.js`), including pagination, chronological ordering, anti-bot challenge detection, and regression fixtures/snapshots.

### UI & Accessibility
- **2-Column Layout & Accessible Tabs:** Reorganized workspace into a left metadata/cover sidebar and chapter table column, renamed tabs (`Series`, `Library`, `Advanced Options`, `Logs`), added keyboard navigation (`role="tablist"`/`tabpanel`), and improved responsiveness.
- **4 Quick Color Themes:** Added **Sepia** and **Midnight** alongside **Light** and **Dark** in the top bar next to the language selector.

### Docs & Testing
- Updated documentation for Firefox installation, new layout/themes, adapters, and the **General Compatibility First** philosophy in `CONTRIBUTING.md` and `docs/COMPATIBILITY.md`.
- Expanded suite to `30` passing tests (lint, syntax, MV3 CSP, 228-key i18n parity, adapter regressions, and Chromium/Firefox verification).

## [1.2.1] - 2026-11-11 (Beta)

### Improvements
- **Clickable URLs in Logs:** `http(s)://` URLs inside the **Logs** tab open directly in a new tab (`rel="noopener noreferrer"`), making it easier to inspect chapters or media URLs that failed.
- **Direct Links in Report & Table:** Post-export report displays **`Open chapter`** and **`Open image`** per item (besides `View in log`), and the chapter table displays **`Open page`** next to warnings/errors.
- **Full Image Failure Context:** Media failure logs record both the chapter page URL and the failing image URL.
- **Automated Release Pipeline:** Release notes generated automatically from `CHANGELOG.md` after full CI validation (`lint`, unit tests + `EPUBCheck v5.4.0`, and Playwright E2E) before publishing the `.zip` asset.

## [1.2.0] - 2026-11-11 (Beta)

### New Features
- **Post-Export Report & Severity Separation:** Summary panel below the status banner distinguishing **Errors (chapters)** and **Warnings (images/cover)** with impact descriptions, numbered list, and clickable log navigation.
- **Clickable Status & Log Badges:** Chapters display `Downloaded` / `Cached`, image warnings, and clickable errors linking directly to the highlighted row in **Logs** (with error and warning badge counters).
- **Image Resilience & W3C EPUBCheck Validation:** Anonymous fallback (`credentials: 'omit'`) on `HTTP 401/403` for CDNs/S3 buckets, rejection of HTML error responses disguised as images, automatic WebP/AVIF conversion for EPUB 2, Chromium XML declaration fix, `toc.ncx` (`playOrder`/DOCTYPE), and `svg` manifest property in `content.opf`.
- **Sanitizer Hardening:** Strict blocking of unsafe protocols on `<img>` (`javascript:`, `data:text/html`).
- **Quality & CI (P0/P1/P2):** Zero-dependency native `node:test` suite (23 tests), regression fixtures/snapshots (`wp-lightnovel`, `madara-theme`, `generic-html`), W3C `EPUBCheck`, and Chromium unpacked-extension E2E test via Playwright.

## [1.1.0] - 2026-11-11 (Beta)

- **Optional Safe Mode (Anti-Throttle)** + automatic rate-limit detection (`HTTP 429`/`503`).
- **Auto-Expiring Persistent Cache (`IndexedDB`)** and session resumption in the **Library** tab.
- **CDN Proxy Image Fallback (`i0.wp.com`)**.

## [1.0.2] - 2026-11-11 (Beta)

- Pure EPUB 3 collection metadata (`belongs-to-collection` / `group-position`) and `docs/COMPATIBILITY.md`.

## [1.0.1] - 2026-11-11 (Beta)

- Fixed `META-INF/container.xml` (`application/oebps-package+xml`), `dc:subject`, and `landmarks` in `nav.xhtml`.

## [1.0.0] - 2026-11-11 (Beta)

- Initial open-source release of WebPullBook (MV3, EPUB 2/3, HTML, Markdown, TXT, SPA tab mode, Merge Tabs, and Library).
