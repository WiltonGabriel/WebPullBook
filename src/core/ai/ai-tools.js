/**
 * Read-only local DOM inspection and rule-dry-run tools invoked by the agentic AI loop.
 * Never executes arbitrary scripts or external fetches; operates only on parsed DOM trees.
 */
import {
  extractChapterWithDeclarativeRule,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  serializeSurgicalHtmlSnippet
} from '../parser/declarative-rule.js';
import { HtmlSanitizer } from '../sanitizer/sanitizer.js';
import { isTaxonomyUrl } from '../smart/smart-extractor.js';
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
    if (String(rule.contentSelector || '').trim() && !chRes.contentRoot) {
      errors.push(`contentSelector "${rule.contentSelector}" matched 0 elements on sample chapter.`);
    } else if (chRes.contentRoot) {
      let cleanText = normalizeSpaces(chRes.contentRoot.textContent || '');
      try {
        const sanitizer = new HtmlSanitizer({
          removeNavLinks: true,
          excludeSelector: String(rule.excludeSelector || '').trim(),
          chapterTitle: chRes.chapterTitle || ''
        });
        const clean = sanitizer.sanitize(chRes.contentRoot, chapterUrl || indexUrl);
        cleanText = normalizeSpaces((clean.nodes || []).map((n) => n.textContent || '').join(' '));
      } catch {
        // Keep raw normalized text length if sanitizer throws on edge fixture
      }
      chapterPreview = {
        chapterTitle: chRes.chapterTitle || '',
        chars: cleanText.length,
        excerptStart: cleanText.slice(0, 140),
        excerptEnd: cleanText.length > 160 ? cleanText.slice(-140) : ''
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
