/**
 * Normalizes <br />-separated loose prose and multi-<br> blocks into semantic <p> paragraphs
 * while preserving short verses, letters, and existing block elements.
 */
import { XHTML_NS } from './xhtml-serializer.js';

export const BLOCK_TAGS = new Set([
  'p', 'div', 'blockquote', 'pre', 'ul', 'ol', 'dl', 'table',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'figure'
]);

function isWhitespaceTextNode(node) {
  return node?.nodeType === Node.TEXT_NODE && !(node.nodeValue || '').trim();
}

function isBrElement(node) {
  return node?.nodeType === Node.ELEMENT_NODE && node.tagName?.toLowerCase() === 'br';
}

function isBlockElement(node) {
  return node?.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(node.tagName?.toLowerCase());
}

function trimEdgeWhitespaceNodes(nodes) {
  const list = [...nodes];
  while (list.length > 0 && (isWhitespaceTextNode(list[0]) || isBrElement(list[0]))) {
    list.shift();
  }
  while (list.length > 0 && (isWhitespaceTextNode(list[list.length - 1]) || isBrElement(list[list.length - 1]))) {
    list.pop();
  }
  return list;
}

function segmentHasMeaningfulContent(nodes) {
  return nodes.some((n) => {
    if (!n) return false;
    if (n.nodeType === Node.TEXT_NODE) return Boolean((n.nodeValue || '').trim());
    if (n.nodeType === Node.ELEMENT_NODE) return !isBrElement(n);
    return false;
  });
}

function analyzeBrRuns(nodes) {
  let brCount = 0;
  let hasDoubleBr = false;
  let textLen = 0;
  let consecutiveBr = 0;

  for (const n of nodes) {
    if (!n) continue;
    if (isBrElement(n)) {
      brCount++;
      consecutiveBr++;
      if (consecutiveBr >= 2) hasDoubleBr = true;
      continue;
    }
    if (isWhitespaceTextNode(n)) {
      continue;
    }
    consecutiveBr = 0;
    if (n.nodeType === Node.TEXT_NODE) {
      textLen += (n.nodeValue || '').trim().length;
    } else if (n.nodeType === Node.ELEMENT_NODE && !isBlockElement(n)) {
      textLen += (n.textContent || '').trim().length;
    }
  }
  return { brCount, hasDoubleBr, textLen };
}

function splitInlineRunIntoParagraphs(xmlDoc, inlineNodes, { splitOnSingleBr = false, className = '', firstId = '' } = {}) {
  const segments = [];
  let current = [];
  let i = 0;

  while (i < inlineNodes.length) {
    const node = inlineNodes[i];
    if (isBrElement(node)) {
      if (splitOnSingleBr) {
        if (segmentHasMeaningfulContent(current)) {
          segments.push(current);
        }
        current = [];
        i++;
        continue;
      }
      // Look ahead across whitespace-only text nodes to detect double <br />
      let j = i + 1;
      while (j < inlineNodes.length && isWhitespaceTextNode(inlineNodes[j])) {
        j++;
      }
      if (j < inlineNodes.length && isBrElement(inlineNodes[j])) {
        if (segmentHasMeaningfulContent(current)) {
          segments.push(current);
        }
        current = [];
        // Consume all consecutive <br /> and whitespace in this break
        i = j + 1;
        while (i < inlineNodes.length && (isWhitespaceTextNode(inlineNodes[i]) || isBrElement(inlineNodes[i]))) {
          i++;
        }
        continue;
      }
    }
    current.push(node);
    i++;
  }
  if (segmentHasMeaningfulContent(current)) {
    segments.push(current);
  }

  const out = [];
  segments.forEach((seg, idx) => {
    const cleanSeg = trimEdgeWhitespaceNodes(seg);
    if (!segmentHasMeaningfulContent(cleanSeg)) return;
    const p = xmlDoc.createElementNS(XHTML_NS, 'p');
    if (className) p.setAttribute('class', className);
    if (idx === 0 && firstId) p.setAttribute('id', firstId);
    for (const child of cleanSeg) {
      p.appendChild(child);
    }
    out.push(p);
  });
  return out;
}

function analyzeNewlineRuns(nodes) {
  let newlineCount = 0;
  let textLen = 0;
  let nonEmptyLines = 0;
  for (const n of nodes) {
    if (!n) continue;
    if (n.nodeType === Node.TEXT_NODE) {
      const raw = n.nodeValue || '';
      const matches = raw.match(/\r?\n/g);
      if (matches) newlineCount += matches.length;
      const parts = raw.split(/\r?\n/);
      for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed) {
          textLen += trimmed.length;
          nonEmptyLines++;
        }
      }
    } else if (n.nodeType === Node.ELEMENT_NODE && !isBlockElement(n)) {
      const txt = (n.textContent || '').trim();
      textLen += txt.length;
    }
  }
  return { newlineCount, textLen, nonEmptyLines };
}

function splitNewlineTextIntoParagraphs(xmlDoc, inlineNodes, { className = '', firstId = '' } = {}) {
  const segments = [];
  let current = [];
  const flush = () => {
    if (segmentHasMeaningfulContent(current)) {
      segments.push(current);
    }
    current = [];
  };

  for (const node of inlineNodes) {
    if (!node) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.nodeValue || '';
      if (/\r?\n/.test(raw)) {
        const parts = raw.split(/\r?\n+/);
        for (let i = 0; i < parts.length; i++) {
          if (i > 0) flush();
          if (parts[i]) {
            current.push(xmlDoc.createTextNode(parts[i]));
          }
        }
        continue;
      }
    }
    current.push(node);
  }
  flush();

  const out = [];
  segments.forEach((seg, idx) => {
    const cleanSeg = trimEdgeWhitespaceNodes(seg);
    if (!segmentHasMeaningfulContent(cleanSeg)) return;
    const p = xmlDoc.createElementNS(XHTML_NS, 'p');
    if (className) p.setAttribute('class', className);
    if (idx === 0 && firstId) p.setAttribute('id', firstId);
    for (const child of cleanSeg) {
      p.appendChild(child);
    }
    out.push(p);
  });
  return out;
}

export function normalizeBrParagraphNodeList(xmlDoc, nodes) {
  const expanded = [];
  for (const node of nodes) {
    if (!node) continue;
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName?.toLowerCase() === 'div') {
      const divChildren = Array.from(node.childNodes);
      const normalizedChildren = normalizeBrParagraphNodeList(xmlDoc, divChildren);
      const { brCount, hasDoubleBr, textLen } = analyzeBrRuns(divChildren);
      const hadLooseProseSplit = hasDoubleBr || (brCount >= 3 && textLen >= 280);
      const hasOnlyBlocks = normalizedChildren.every((c) => isBlockElement(c) || isWhitespaceTextNode(c));

      if (hadLooseProseSplit && hasOnlyBlocks && normalizedChildren.some(isBlockElement)) {
        const divId = (node.getAttribute('id') || '').trim();
        const divClass = (node.getAttribute('class') || '').trim();
        let assignedId = false;
        for (const child of normalizedChildren) {
          if (isWhitespaceTextNode(child)) continue;
          if (divClass && child.tagName?.toLowerCase() === 'p') {
            const existingCls = (child.getAttribute('class') || '').trim();
            const merged = existingCls ? `${divClass} ${existingCls}` : divClass;
            child.setAttribute('class', merged);
          }
          if (divId && !assignedId && !child.getAttribute?.('id')) {
            child.setAttribute('id', divId);
            assignedId = true;
          }
          expanded.push(child);
        }
        continue;
      }

      while (node.firstChild) node.removeChild(node.firstChild);
      for (const child of normalizedChildren) node.appendChild(child);
      expanded.push(node);
      continue;
    }

    if (node.nodeType === Node.ELEMENT_NODE && node.tagName?.toLowerCase() === 'p') {
      const pChildren = Array.from(node.childNodes);
      const { brCount, hasDoubleBr, textLen } = analyzeBrRuns(pChildren);
      if (hasDoubleBr || (brCount >= 4 && textLen >= 450)) {
        const splitPs = splitInlineRunIntoParagraphs(xmlDoc, pChildren, {
          splitOnSingleBr: !hasDoubleBr && brCount >= 4 && textLen >= 450,
          className: (node.getAttribute('class') || '').trim(),
          firstId: (node.getAttribute('id') || '').trim()
        });
        if (splitPs.length > 0) {
          expanded.push(...splitPs);
          continue;
        }
      } else if (brCount === 0) {
        const nl = analyzeNewlineRuns(pChildren);
        if (nl.newlineCount >= 3 && nl.nonEmptyLines >= 3 && nl.textLen >= 280) {
          const splitPs = splitNewlineTextIntoParagraphs(xmlDoc, pChildren, {
            className: (node.getAttribute('class') || '').trim(),
            firstId: (node.getAttribute('id') || '').trim()
          });
          if (splitPs.length >= 3) {
            expanded.push(...splitPs);
            continue;
          }
        }
      }
      expanded.push(node);
      continue;
    }

    expanded.push(node);
  }

  // Split loose top-level / container inline runs separated by <br /> or raw \n into <p> elements
  const { brCount, hasDoubleBr, textLen } = analyzeBrRuns(expanded);
  const splitSingle = !hasDoubleBr && brCount >= 3 && textLen >= 280;
  if (!hasDoubleBr && !splitSingle) {
    if (brCount === 0) {
      const nlTop = analyzeNewlineRuns(expanded);
      if (nlTop.newlineCount >= 3 && nlTop.nonEmptyLines >= 3 && nlTop.textLen >= 280) {
        const nlResult = [];
        let nlInline = [];
        const flushNl = () => {
          if (nlInline.length === 0) return;
          const runNl = analyzeNewlineRuns(nlInline);
          if (runNl.newlineCount >= 3 && runNl.nonEmptyLines >= 3 && runNl.textLen >= 280) {
            nlResult.push(...splitNewlineTextIntoParagraphs(xmlDoc, nlInline));
          } else {
            nlResult.push(...nlInline);
          }
          nlInline = [];
        };
        for (const n of expanded) {
          if (isBlockElement(n)) {
            flushNl();
            nlResult.push(n);
          } else {
            nlInline.push(n);
          }
        }
        flushNl();
        return nlResult;
      }
    }
    return expanded;
  }

  const result = [];
  let inlineBuf = [];
  const flushInline = () => {
    if (inlineBuf.length === 0) return;
    const { brCount: runBr, hasDoubleBr: runDouble, textLen: runText } = analyzeBrRuns(inlineBuf);
    if (runDouble || (runBr >= 3 && runText >= 280) || (splitSingle && runBr >= 1 && runText > 0)) {
      const ps = splitInlineRunIntoParagraphs(xmlDoc, inlineBuf, {
        splitOnSingleBr: !runDouble && (splitSingle || (runBr >= 3 && runText >= 280))
      });
      result.push(...ps);
    } else {
      result.push(...inlineBuf);
    }
    inlineBuf = [];
  };

  for (const n of expanded) {
    if (isBlockElement(n)) {
      flushInline();
      result.push(n);
    } else {
      inlineBuf.push(n);
    }
  }
  flushInline();
  return result;
}
