# Universal Smart Extractor Guide (`generic-html`) — WebPullBook

> **Português:** Veja [SMART_EXTRACTOR.pt.md](pt/SMART_EXTRACTOR.pt.md) para a versão em português brasileiro.  
> **Website Reference:** [Features — Section 3](https://wiltongabriel.github.io/WebPullBook/features.html#smart-extractor)

The **Universal Smart Extractor** (`src/core/smart/smart-extractor.js` facade over `src/core/smart/*.js` + `src/parsers/generic-html.js`) handles unfamiliar websites that do not match a dedicated structural adapter. It combines deterministic local heuristics, configurable Extraction Modes, 1st-chapter URL seeding, an interactive on-page selector, and an optional AI analysis step (`src/core/ai/ai-analyzer.js`).

---

## 1. Automatic Chapter & Prose Discovery

When loading a URL through `GenericHtmlParser`:

1. **Multi-Signal Link & Feed Discovery (`discoverListCandidates`):**
   - Evaluates link clusters using URL template fingerprinting and path consistency, while rejecting inline links inside prose paragraphs, tag clouds, genre navigation blocks, wiki utility URLs/namespaces (`?action=edit`, `redlink`, `oldid`, `diff`, `Special:`/`Especial:`/`File:`/`Category:`), wiki editorial/navbox blocks (`.navbox`, `.hatnote`, `.ambox`, `.references`, `.reflist`), and related-series cards (`isGenreOrTagCluster`, `isRelatedSeriesCardCluster`, `isTaxonomyUrl`).
   - Supports `<select>` chapter dropdowns (`extractSelectChapters`), JSON-LD `ItemList` blocks, documentation sidebar `<nav>`/`<aside>` links sharing the page prefix, and RSS/Atom feed detection (`parseRssAtomFeed`).
   - Surfaces **high**, **ambiguous** (shows quick candidate polls inside the Assistant), or **none** confidence signals (`smartDiagnostics`).
2. **Non-Link JS Rows & 1-Hop Next Verification:**
   - Detects clickable chapter rows built without `<a href>` (e.g., `button` or `div` items such as `CAP. 1`, `CAP. 2`) via `detectNonLinkChapterRows`.
   - When landing directly on a chapter without a TOC, locates `"Next Chapter"` links (`findNextChapterCandidate`), previews 1 hop ahead (`verifyNextChapterCandidate`) for reciprocal `"Previous"` and chained `"Next"` verification, and offers user-confirmed crawling with live progress and a **Stop** button (`#btn-smart-stop-crawl`).
3. **Prose & Comic Image Extraction (`findSmartContentRoot`, `scoreComicImageContainer`):**
   - Rejects deceptive short/navigational containers (`.entry-content` wrappers with low prose/high link noise), merges conservative sibling prose blocks when split across adjacent containers, and scores dedicated manga/comic/webtoon image containers while filtering clickable recommendation grids and resolving `data-*` lazy-load attributes.
4. **Automatic SPA Tab Fallback & Lazy-Load Auto-Scroll (`TabRenderPool`, `scrollLazyImages`):**
   - If a static HTTP fetch returns an empty JS shell (`looksLikeSpaShell`) or a short/incomplete landing page (`shouldRetrySeriesSpaFallback`), WebPullBook automatically retries rendering the DOM in a background tab (tripping `isSpaDomainCircuitOpen` if anti-bot challenges are encountered) and runs optional bounded lazy-image auto-scrolling for image-heavy chapters.

---

## 2. Extraction Modes & 1st-Chapter URL Seeding

Configure behavior globally or per session using **Extraction Mode** (`Automatic`, `Assisted`, `Manual`, `Custom`):

- **Automatic:** Automatically picks high-confidence chapter lists, asks only when candidates are ambiguous or Next-link crawling applies.
- **Assisted:** Keeps prompts open proactively for verification before downloading.
- **Manual:** Disables automatic heuristic list picking and uses only user-provided selectors or Domain Rules (`wpbDomainRules`).

### Dedicated 1st-Chapter URL Field

Whenever the Universal Smart Extractor is active, `#smart-seed-section` appears directly below *More metadata* with:
- **1st-chapter URL (`#smart-first-url`):** Paste the link of Chapter 1 or select it from open browser tabs via **Use open tab** (`#btn-smart-pick-tab`). A subtle reminder remains visible until filled.
- **Inference Engine (`inferChaptersFromSeed`, `inferChaptersFromNonLinkRowsAndSeed`):** Combines the 1st-chapter URL pattern with non-link DOM rows, page links, an optional 2nd-chapter URL (LCA DOM match), or a last-chapter numeric range (`generateNumericUrlRange`).

---

## 3. Interactive Visual Selector (`Select on page` / `Pick`)

Launched from the Assistant or **Settings -> Extraction, Parser & Rules** (`src/workspace/tabs/tab-picker.js`):

- **Pause Picking (`Pausar seleção` / shortcut `P` / `Alt+Click`):** Temporarily lets mouse clicks pass directly to the webpage so you can close ad modals, anti-adblock overlays, cookie prompts, or expand collapsed chapter lists—then click **Resume picking** (`Retomar seleção`) or press `P` again.
- **Inline Test & Repeated Boilerplate Detection:** Clicking **Test selectors** inside the Extraction Assistant validates your list/content/exclusion rules on a live chapter sample and compares sampled chapters via `detectRepeatedChapterBoilerplate` (also run automatically after exports) to suggest one-click additions to your **Text / Regex strip filter** when identical headers/footers repeat across chapters.
- **Scope & Refinement:** Clicking a chapter link highlights all structurally matching links across the container and reveals **`Refine (2nd ch.)`**, **`+ Scope`**, and **`− Scope`**. Clicking an isolated non-link element (like a modal close icon) does not jump back to WebPullBook and displays guidance to pause or click a chapter.
- **Single-Element Pick Modes (`content`, `exclude`, `next`):** Highlights the chosen block (with `+ Scope` / `− Scope` for content/exclusion blocks) and lets you pick another element before confirming.
- **Done vs. Cancel:** **`Done ({count})`** / **`Done`** applies the CSS selector and returns to WebPullBook; **`Cancel`** / **`ESC`** removes the overlay and keeps you on the website tab.

---

## 4. Declarative Parser Rules v2 & Domain Rules Manager (`src/core/parser/declarative-rule.js`)

Saved per-domain recipes (`wpbDomainRules`) support **Declarative Rule v2** fields alongside backwards-compatible v1 selectors:

- **URL & Title Filters:** `urlIncludeRegex` / `urlExcludeRegex`, automatic secondary-action link filtering (ignoring auxiliary `/pdf/`, `/download/`, or comment links unless explicitly targeted), item-level `titleSelector` and `titleExcludeSelector` (stripping trailing dates or badges), `chapterOrder` (`auto` / `asc` / `desc`), and optional metadata/chapter-title overrides (`bookTitleSelector`, `authorSelector`, `coverSelector`, `synopsisSelector`, `chapterTitleSelector`).
- **Strategic Active Domain Rule Bar & Guard (`#active-domain-rule-bar`):** Displays active/paused status, rule origin (`manual`, `ai`, `imported`), a warning when overriding a dedicated native parser, and one-click **Edit / Pause-Activate / Delete** actions directly inside **Book Metadata** (with confirmation before saving over a dedicated parser).
- **Full CRUD Manager (`#domain-rules-modal`):** Search, create, edit v2 fields, pause/resume (`enabled`), delete with confirmation, and import/export single JSON rules or rule bundles—synced automatically with Library update checks and cache session restores.

---

## 5. Embedded Optional Agentic AI Analysis (`src/core/ai/ai-analyzer.js`)

For layouts where local heuristics still fall short, users can opt in via **Settings -> AI Assistant (Optional)** and click **Analyze with AI** inside the **AI Assistant** panel:

1. **Consent, Providers & Write-Only API Key:** Requires one-time acceptance of `#ai-disclaimer-modal`. Supports Google Gemini (via `x-goog-api-key`), OpenAI / ChatGPT or compatible HTTPS APIs, and local loopback endpoints (`Ollama` at `http://localhost:11434`, `LM Studio` at `http://localhost:1234/v1`) with model auto-discovery and **Test connection**. Stored API keys use write-only controls (**Save key** / **Remove** with immediate input clearing and masked placeholder, no reveal toggle).
2. **Surgical DOM Digest & Native Cover Preservation:** Sends only pruned structural HTML skeletons (`buildAiDomDigest` — index clusters, `sampleFirstHtml` / `sampleLastHtml` / `sampleHtml`, `metadataHints`, and optional 1-line `#smart-ai-hint`), inspectable directly in **Inspect structural digest sent to AI** (`#smart-ai-digest-preview`). Cover extraction stays strictly native (AI never receives or overwrites cover URLs, and only fills empty title/author/synopsis fields).
3. **Read-Only Local Tool Loop, Live Progress & Iterative Refinement:**
   - The system prompt (`AI_CAPABILITY_SYSTEM_PROMPT`) informs the model of the exact tools WebPullBook possesses (`css_links`, `nonlink_rows_with_seed`, `url_template`, `select_dropdown`, `next_crawl`, Declarative v2 filters, `contentSelector`, `excludeSelector`, `requiresTabRender`).
   - Across Gemini, OpenAI-compatible, and Ollama providers, a bounded multi-turn loop exposes read-only local DOM tools (`inspect_html`, `test_rule`) with a `75s` per-step timeout, live `#ai-progress-status` updates, **Cancel** (`#btn-smart-ai-cancel`), and `[AI]` logs.
   - Returned plans are validated locally (`validateAiExtractionPlan`) with paginated **View more** preview (`#ai-preview-modal`, v2 filter badges), **Refine with AI** (`#btn-smart-ai-refine`) to pass user follow-up hints alongside the previous plan, and one-click **Apply & Save Rule for Domain** or **Apply to this book only**.
   - If the website depends on unsupported techniques (DRM, `<canvas>` text, or unpredictable JS APIs), the model sets `needsDedicatedParser: true`, explains the technical reason, and points to the always-visible **Report site on GitHub** (`04_parser_support.yml`) with the diagnosis pre-filled.

See [docs/PRIVACY.md](PRIVACY.md) for the exact privacy boundaries and local-only API key rules.
