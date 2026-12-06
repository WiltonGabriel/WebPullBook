# Privacy, Architecture & Permissions — WebPullBook

> **Português:** Veja [PRIVACY.pt.md](pt/PRIVACY.pt.md) para a versão em português brasileiro.  
> **Web Page:** [wiltongabriel.github.io/WebPullBook/privacy.html](https://wiltongabriel.github.io/WebPullBook/privacy.html)

This document details what executes inside the browser in **WebPullBook**, how origin requests work, what the optional **AI Assistant** sends (and never sends), how preferences and caches are stored on your device, and why each Manifest V3 permission is declared in [manifest.json](../manifest.json).

---

## 1. Architecture & Data Collection Scope

- **No Developer Backend or Accounts:** WebPullBook operates no developer-controlled server, login system, cloud sync (`chrome.storage.sync` is never used), crash reporter, or usage analytics inside the extension.
- **No Third-Party SDKs or Bundlers:** Dependencies in [package.json](../package.json) are empty (`{}`); vanilla ES modules under `src/` run directly under strict Manifest V3 CSP (`script-src 'self'`).
- **Mozilla Add-ons Declaration:** Aligns with `data_collection_permissions: { "required": ["none"] }`.
- **Browser-Side Execution:** HTML fetching, whitelist XHTML sanitization (`HtmlSanitizer`), magic-byte image validation, EPUB/CBZ/HTML/Markdown/TXT packaging, and ZIP generation execute locally inside the browser sandbox.

### What the Extension Never Collects

- Personal identifiers (name, email, payment details, IP databases, or browser fingerprints).
- Background browsing history outside user-initiated workspace actions or Library update checks.
- Saved website passwords, authentication tokens, or raw cookies.

---

## 2. Origin Website Requests & Session Handling

- **Direct Browser Requests:** When loading a work, checking Library updates, or packing chapters, your browser requests only the HTTP/HTTPS origin pages and image CDNs explicitly chosen by you.
- **Session Cookies & Image Hotlink Fallbacks:** Standard fetches use `credentials: 'include'` so already-signed-in browser sessions work normally. Image CDN hotlink rejections fall back to anonymous requests (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`) and temporary session-only DNR `Referer` rules (IDs `120..129`) cleaned up when workspace tabs close (preserving Firefox session rule ID `1`).
- **No Access-Control Bypass:** WebPullBook does not bypass DRM, paywalls, login gates, or anti-bot challenges; anti-bot/Cloudflare pages trip the SPA circuit breaker (`isSpaDomainCircuitOpen`) and stop with a notice for user intervention in a normal tab.

---

## 3. Optional AI Assistant (`src/core/ai/ai-analyzer.js`)

The **AI Assistant** embedded inside the **Universal Smart Extractor** (`generic-html`) is **disabled by default** and runs **only** when explicitly configured and triggered by the user.

### Key Architecture & Responsibility Principles

- **Opt-In Consent Dialog:** Enabling or triggering AI analysis for the first time presents `#ai-disclaimer-modal` explaining what is sent and confirming that WebPullBook operates no relay server and assumes no affiliation or responsibility for any third-party provider or endpoint chosen by the user.
- **User-Configured Providers (`AI_PROVIDERS`):**
  - **Cloud APIs (BYOK):** Google Gemini (`https://generativelanguage.googleapis.com/v1beta`, API key passed via `x-goog-api-key` HTTP header rather than query parameters) and OpenAI / ChatGPT or compatible HTTPS APIs (`Authorization: Bearer ...`).
  - **Local Loopback Models:** Ollama (`http://localhost:11434/api/chat`, requires CORS allowed via `OLLAMA_ORIGINS` when queried from extension pages) and LM Studio / local OpenAI-compatible servers (`http://localhost:1234/v1/chat/completions`).
- **Endpoint Validation (`assertSafeAiEndpointUrl`):** Remote endpoints must use `https://`. Plain `http://` is permitted strictly on loopback hosts (`localhost`, `127.0.0.1`, `[::1]`, `::1`); `file:` and `javascript:` schemes are rejected.

### Exact Data Included in the Structural Digest (`buildAiDomDigest`)

Before any request is sent, `buildAiDomDigest` extracts a compact JSON structural digest (`index`, optional sample `chapter`, and optional 1-line `userHint`), which users can inspect in the Workspace under **Inspect structural digest sent to AI** (`#smart-ai-digest-details`):

| Field | What Is Included | What Is Excluded |
| :--- | :--- | :--- |
| `index` | Series URL (HTTP/HTTPS), page `<title>`, `<h1>`, `hasMain`/`hasArticle`, top link clusters (CSS selector, link count, sample link titles/URLs + pruned structural item skeletons `sampleFirstHtml`/`sampleLastHtml`), non-link JS row metadata (`count`, `minNum`, `maxNum`, selector, sample titles), first-chapter CTA links, `<select>` dropdown samples, pagination button selectors, and optional `metadataHints` (never cover URLs) | Full HTML document, `<script>` bodies, `<style>` tags, cookies, session tokens, hidden inputs, `<form>` auth fields, cover image URLs, and other open browser tabs |
| `chapter` *(optional)* | Sample 1st-chapter URL (if supplied), `<title>`, `<h1>`, top 5 prose container candidates (selector, char/paragraph/image counts, link density, short 110-char excerpt, pruned structural `sampleHtml`), next-button link candidates | Full chapter prose, user annotations, images/binary payloads |
| `userHint` *(optional)* | Up to 300 characters typed explicitly by the user in `#smart-ai-hint` | Stored user settings or API keys |

### Local Validation & Key Protection

1. The AI model returns a structured JSON extraction plan proposing only mechanisms WebPullBook actually supports (`css_links`, `nonlink_rows_with_seed`, `url_template`, `select_dropdown`, `next_crawl`, Declarative Rule v2 regex/title filters, or `needsDedicatedParser: true` when the site relies on unsupported barriers such as DRM, `<canvas>`, encrypted APIs, or opaque non-pattern slugs). Read-only local tool calls (`inspect_html`, `test_rule`) run strictly inside your browser DOM without making extra network calls.
2. `validateAiExtractionPlan` verifies selectors and chapter links locally against real DOM nodes before offering any action card (preserving native book covers and only filling empty metadata fields).
3. Any configured `aiApiKey` uses a write-only input (cleared immediately after saving with no reveal toggle), is stored solely inside local `chrome.storage.local` (`wpbOptions`), and is automatically cleared by `stripSensitiveOptions()` both on configuration export and inside `sanitizeImportedOptions()`.

---

## 4. Local Browser Storage Inventory

| Storage Mechanism | Key / Database | Purpose & Control |
| :--- | :--- | :--- |
| `chrome.storage.local` | `wpbOptions` | Global UI preferences, Export Profiles, typography, output templates, Safe Mode/network tuning, and optional AI settings (`aiApiKey` stripped from JSON exports; site-specific selectors excluded). Reset via **Settings -> Reset Everything** or browser uninstall. |
| `chrome.storage.local` | `wpbLibrary` | Saved series URLs, metadata, and known chapter lists for incremental **Check All** updates. Deleted individually via **Remove**. |
| `chrome.storage.local` | `wpbDomainRules` | Per-domain CSS selectors (`listSelector`, `contentSelector`, `excludeSelector`, `nextSelector`), regex filters, and SPA mode flags saved via **Save for Domain**. |
| `IndexedDB` | `WebPullBookCache` | Temporary sanitized chapter XHTML and active session state for download resume (LRU-capped at 64 MB, configurable TTL defaulting to 7 days, clearable anytime). |
| `IndexedDB` | `WebPullBookHandles` | Optional `FileSystemDirectoryHandle` when a custom local folder is chosen on Chromium desktop. Cleared via **Use Downloads**. |
| `localStorage` | `wpb-color-scheme` | Theme token (`light`, `dark`, `sepia`, `midnight`) to prevent white flash on load. Cleared when returning to System theme. |

---

## 5. Manifest V3 Permissions & Public Website Metrics

- **`tabs`:** Reads the active tab's URL, queries open HTTP/HTTPS tabs for **Merge Tabs**, focuses the target tab for visual picking, and drives a single reusable background worker tab in SPA mode.
- **`scripting`:** Zero automatic `content_scripts`; executes only upon user actions (capturing active DOM, reading SPA hydrated DOM, and injecting the temporary interactive selector picker).
- **`storage` & `downloads`:** Local device storage and saving exported files to `Downloads` (or configured relative subfolders).
- **`declarativeNetRequestWithHostAccess` & `http://*/*` / `https://*/*`:** Session-scoped navigation/image `Referer` fallback rules during active runs across user-selected sites.
- **Public Website (`wiltongabriel.github.io/WebPullBook`):** Separately from the browser extension, the documentation site uses cookieless, aggregated page-view counting via GoatCounter with no cookies or personal user tracking.

---

## 6. Security Reporting

To report a security issue privately (such as an XSS sanitizer bypass, CSP issue, or path traversal), use GitHub Private Security Advisories as described in [.github/SECURITY.md](../.github/SECURITY.md).
