/**
 * Read-only local DOM inspection and rule-dry-run tools invoked by the agentic AI loop.
 * Never executes arbitrary scripts or external fetches; operates only on parsed DOM trees.
 */
import { applyCustomTextStripPatterns } from '../parser/base-parser.js';
import {
  extractChapterWithDeclarativeRule,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  serializeSurgicalHtmlSnippet
} from '../parser/declarative-rule.js';
import { HtmlSanitizer } from '../sanitizer/sanitizer.js';
import { isTaxonomyUrl, findSmartContentRoot } from '../smart/smart-extractor.js';
import { normalizeSpaces } from '../text-utils.js';

export const DATE_IN_TITLE_RX =
  /(?:\b(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|january|february|march|april|may|june|july|august|september|october|november|december|jan|fev|feb|mar|abr|apr|mai|may|jun|jul|ago|aug|set|sep|sept|out|oct|nov|dez|dec)\.?\s+\d{1,2}(?:,?\s+\d{2,4})?\b|\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+\d{4}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b)/i;

export function detectSuspiciousChapterTitles(chapters = []) {
  const dateMatches = [];
  for (const ch of chapters) {
    const title = normalizeSpaces(ch?.displayTitle || '');
    if (!title) continue;
    if (DATE_IN_TITLE_RX.test(title)) {
      dateMatches.push(title.slice(0, 120));
    }
  }
  return {
    count: dateMatches.length,
    samples: dateMatches.slice(0, 4)
  };
}

function handleInspectHtml(args, { indexDoc, chapterDoc }) {
  const target = args?.target === 'chapter' ? 'chapter' : 'index';
  const targetDoc = target === 'chapter' ? chapterDoc : indexDoc;
  const selector = String(args?.selector || '').trim();
  if (!targetDoc) {
    return { ok: false, action: 'inspect_html', error: `No ${target} DOM is available to inspect.` };
  }
  if (!selector) {
    return { ok: false, action: 'inspect_html', error: 'inspect_html requires a non-empty CSS selector.' };
  }
  let matches = [];
  try {
    matches = Array.from(targetDoc.querySelectorAll(selector));
  } catch (err) {
    return { ok: false, action: 'inspect_html', error: `Invalid CSS selector "${selector}": ${err.message}` };
  }

  const limitRaw = Number(args?.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(4, Math.trunc(limitRaw))) : 2;
  const maxCharsRaw = Number(args?.maxChars);
  const maxChars = Number.isFinite(maxCharsRaw) ? Math.max(300, Math.min(2400, Math.trunc(maxCharsRaw))) : 1600;
  const perItemMaxChars = Math.max(300, Math.floor(maxChars / Math.min(limit, Math.max(1, matches.length))));

  const samples = matches.slice(0, limit).map((el) =>
    serializeSurgicalHtmlSnippet(el, {
      maxDepth: 5,
      maxChildren: 10,
      maxTextLen: 90,
      maxChars: perItemMaxChars
    })
  );

  return {
    ok: true,
    action: 'inspect_html',
    target,
    selector,
    matchCount: matches.length,
    samples
  };
}

/**
 * Measures sanitized text characters and image count for a candidate chapter content root.
 */
export function measureContentRootCoverage(
  root,
  { chapterUrl = '', excludeSelector = '', chapterTitle = '', stripPatterns = '' } = {}
) {
  if (!root) return { chars: 0, images: 0, cleanText: '', stripPreview: null };
  let cleanText = normalizeSpaces(root.textContent || '');
  let images = root.tagName?.toUpperCase?.() === 'IMG' ? 1 : root.querySelectorAll?.('img')?.length || 0;
  let stripPreview = null;
  try {
    const sanitizer = new HtmlSanitizer({
      removeNavLinks: true,
      excludeSelector: String(excludeSelector || '').trim(),
      chapterTitle: chapterTitle || ''
    });
    const clean = sanitizer.sanitize(root, chapterUrl || 'https://localhost/');
    const nodes = Array.isArray(clean.nodes) ? clean.nodes : [];
    const beforeChars = normalizeSpaces(nodes.map((n) => n.textContent || '').join(' ')).length;
    const beforeCount = nodes.length;
    const hasStrip = Boolean(String(stripPatterns || '').trim());
    if (hasStrip) {
      applyCustomTextStripPatterns(nodes, stripPatterns);
    }
    cleanText = normalizeSpaces(nodes.map((n) => n.textContent || '').join(' '));
    images = Array.isArray(clean.images) ? clean.images.length : images;
    if (hasStrip) {
      const afterChars = cleanText.length;
      const strippedPct = beforeChars > 0 ? Number((((beforeChars - afterChars) / beforeChars) * 100).toFixed(1)) : 0;
      stripPreview = {
        beforeChars,
        afterChars,
        removedBlocks: Math.max(0, beforeCount - nodes.length),
        strippedPct
      };
    }
  } catch {
    // Keep raw normalized text length if sanitizer throws on edge fixture
  }
  return { chars: cleanText.length, images, cleanText, stripPreview };
}

/**
 * Computes baseline sanitized coverage from the built-in smart content root detector.
 */
export function computeBaselineChapterCoverage(chapterDoc, chapterUrl = '') {
  if (!chapterDoc) return { chars: 0, images: 0 };
  const root = findSmartContentRoot(chapterDoc);
  if (!root) return { chars: 0, images: 0 };
  const cov = measureContentRootCoverage(root, { chapterUrl });
  return { chars: cov.chars, images: cov.images };
}

/**
 * Flags selectors that silently capture less than 45% of readable prose compared to baseline.
 */
export function checkContentCoverageError({ selector = '', chars = 0, images = 0, baselineChars = 0 } = {}) {
  const cleanSel = String(selector || '').trim();
  if (!cleanSel || baselineChars < 600 || images >= 3) return '';
  if (chars >= baselineChars * 0.45) return '';
  const pct = Math.max(0, Math.round((chars / baselineChars) * 100));
  return `contentSelector "${cleanSel}" captured only ${chars} chars (~${pct}% of the ${baselineChars}-char baseline chapter body). Target the container wrapping the ENTIRE chapter body or leave contentSelector empty.`;
}

function handleTestRule(args, { indexDoc, indexUrl, chapterDoc, chapterUrl }) {
  const rule = args?.rule && typeof args.rule === 'object' ? args.rule : args || {};
  const errors = [];
  if (!indexDoc) {
    return { ok: false, action: 'test_rule', errors: ['No index DOM available.'] };
  }

  const extracted = extractChaptersWithDeclarativeRule(indexDoc, indexUrl, {
    ...rule,
    sameOriginOnly: true
  });
  if (extracted.selectorError) {
    errors.push(`Invalid CSS syntax in listSelector: ${extracted.selectorError}`);
  }

  const chapters = extracted.chapters.filter((ch) => {
    try {
      return !isTaxonomyUrl(new URL(ch.url));
    } catch {
      return true;
    }
  });
  if (chapters.length < 2 && String(rule.listSelector || '').trim()) {
    errors.push(`listSelector matched only ${chapters.length} valid chapter(s).`);
  }

  const metadata = extractMetadataWithDeclarativeRule(indexDoc, indexUrl, rule);
  const suspiciousTitles = detectSuspiciousChapterTitles(chapters);

  let chapterPreview = null;
  if (chapterDoc) {
    const chRes = extractChapterWithDeclarativeRule(chapterDoc, chapters[0] || { url: chapterUrl }, rule);
    const baseline = computeBaselineChapterCoverage(chapterDoc, chapterUrl || indexUrl);
    if (String(rule.contentSelector || '').trim() && !chRes.contentRoot) {
      errors.push(`contentSelector "${rule.contentSelector}" matched 0 elements on sample chapter.`);
    } else if (chRes.contentRoot) {
      const cov = measureContentRootCoverage(chRes.contentRoot, {
        chapterUrl: chapterUrl || indexUrl,
        excludeSelector: rule.excludeSelector,
        chapterTitle: chRes.chapterTitle || '',
        stripPatterns: rule.stripPatterns || ''
      });
      const truncErr = checkContentCoverageError({
        selector: rule.contentSelector,
        chars: cov.chars,
        images: cov.images,
        baselineChars: baseline.chars
      });
      if (truncErr) errors.push(truncErr);
      if (
        cov.stripPreview &&
        cov.stripPreview.beforeChars >= 600 &&
        cov.stripPreview.afterChars < cov.stripPreview.beforeChars * 0.55
      ) {
        errors.push(
          `stripPatterns removed too much prose (${cov.stripPreview.strippedPct}% dropped: ${cov.stripPreview.beforeChars} -> ${cov.stripPreview.afterChars} chars). Anchor regexes to complete boilerplate lines only.`
        );
      }
      chapterPreview = {
        chapterTitle: chRes.chapterTitle || '',
        chars: cov.chars,
        images: cov.images,
        baselineChars: baseline.chars,
        coverageRatio: baseline.chars > 0 ? Number((cov.chars / baseline.chars).toFixed(2)) : 1,
        excerptStart: cov.cleanText.slice(0, 140),
        excerptEnd: cov.cleanText.length > 160 ? cov.cleanText.slice(-140) : '',
        ...(cov.stripPreview ? { stripPreview: cov.stripPreview } : {})
      };
    }
  }

  return {
    ok: errors.length === 0 && chapters.length >= 2,
    action: 'test_rule',
    chapterCount: chapters.length,
    filteredNoiseCount: extracted.filteredNoiseCount,
    filteredRegexCount: extracted.filteredRegexCount,
    reorderedToAscending: extracted.reorderedToAscending,
    first3: chapters.slice(0, 3).map((c) => ({ title: c.displayTitle, url: c.url })),
    last3: chapters.length > 3 ? chapters.slice(-3).map((c) => ({ title: c.displayTitle, url: c.url })) : [],
    suspiciousTitles,
    metadata,
    chapterPreview,
    errors
  };
}

/**
 * Executes a single read-only DOM tool request (`inspect_html` or `test_rule`).
 */
export function executeAiToolCall(call, ctx = {}) {
  const action = String(call?.action || '').trim();
  const args = call?.args && typeof call.args === 'object' ? call.args : call || {};
  if (action === 'inspect_html') {
    return handleInspectHtml(args, ctx);
  }
  if (action === 'test_rule') {
    return handleTestRule(args, ctx);
  }
  return {
    ok: false,
    action,
    error: `Unknown tool action "${action}". Allowed tools: inspect_html, test_rule, submit_rule.`
  };
}
