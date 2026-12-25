/**
 * Execution log stream, level filters, badges, link rendering, and plain-text export.
 */
import { $, state, switchTab, t } from '../state.js';

function detectLogLevel(msg, explicitLevel) {
  if (explicitLevel) return explicitLevel;
  if (/^(?:ERRO|FALHA|BLOQUEIO)/i.test(msg)) return 'error';
  if (/^Aviso:/i.test(msg)) return 'warn';
  return 'info';
}

export function updateLogBadges() {
  const total = state.logs.length;
  let warnCount = 0;
  let errCount = 0;
  for (const l of state.logs) {
    if (l.level === 'warn') warnCount++;
    else if (l.level === 'error') errCount++;
  }

  const totalBadge = $('log-badge');
  if (totalBadge) {
    totalBadge.textContent = String(total);
    totalBadge.classList.toggle('hidden', total === 0);
  }

  const warnBadge = $('log-warn-badge');
  if (warnBadge) {
    warnBadge.textContent = String(warnCount);
    warnBadge.classList.toggle('hidden', warnCount === 0);
  }

  const errBadge = $('log-error-badge');
  if (errBadge) {
    errBadge.textContent = String(errCount);
    errBadge.classList.toggle('hidden', errCount === 0);
  }
}

export function appendTextWithLinks(parentEl, text) {
  const str = String(text ?? '');
  const urlRx = /https?:\/\/[^\s<>"']+/gi;
  let lastIdx = 0;
  let match;

  while ((match = urlRx.exec(str)) !== null) {
    if (match.index > lastIdx) {
      parentEl.appendChild(document.createTextNode(str.slice(lastIdx, match.index)));
    }
    let rawUrl = match[0];
    let suffix = '';
    while (rawUrl.length > 8 && /[),.:;!?]$/.test(rawUrl)) {
      suffix = rawUrl.slice(-1) + suffix;
      rawUrl = rawUrl.slice(0, -1);
    }
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const a = document.createElement('a');
        a.href = parsed.toString();
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'log-link';
        a.textContent = rawUrl;
        parentEl.appendChild(a);
      } else {
        parentEl.appendChild(document.createTextNode(rawUrl));
      }
    } catch {
      parentEl.appendChild(document.createTextNode(rawUrl));
    }
    if (suffix) {
      parentEl.appendChild(document.createTextNode(suffix));
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < str.length) {
    parentEl.appendChild(document.createTextNode(str.slice(lastIdx)));
  }
}

export function createExternalLink(url, label, className = 'report-ext-link') {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.className = className;
  a.textContent = label;
  return a;
}

export function formatLogsPlainText() {
  return state.logs.map((l) => `[${l.time}] [${l.level.toUpperCase()}] ${l.msg}`).join('\n');
}

export function renderLogsOutput() {
  const box = $('log-output');
  if (!box) return;
  if (state.logs.length === 0) {
    box.textContent = t('logsEmpty');
    return;
  }

  const filter = state.logFilter || 'all';
  const filtered = filter === 'all' ? state.logs : state.logs.filter((entry) => entry.level === filter);
  if (filtered.length === 0) {
    box.textContent = t('logEmptyFilter');
    return;
  }

  const frag = document.createDocumentFragment();
  for (const entry of filtered) {
    const line = document.createElement('div');
    line.id = entry.id;
    line.className = `log-line log-${entry.level}`;
    appendTextWithLinks(line, `[${entry.time}] ${entry.msg}`);
    frag.appendChild(line);
  }
  box.replaceChildren(frag);
}

export function setLogFilter(level = 'all') {
  state.logFilter = level || 'all';
  for (const btn of document.querySelectorAll('.log-filter-btn')) {
    btn.classList.toggle('active', btn.dataset.logFilter === state.logFilter);
  }
  renderLogsOutput();
}

export function appendLog(msg, level) {
  const stamp = new Date().toLocaleTimeString('pt-BR', { hour12: false });
  const id = `log-${++state.logSeq}`;
  const entry = {
    id,
    time: stamp,
    level: detectLogLevel(msg, level),
    msg
  };
  state.logs.push(entry);
  let trimmedId = null;
  if (state.logs.length > 2500) {
    trimmedId = state.logs.shift()?.id || null;
  }

  const box = $('log-output');
  const filter = state.logFilter || 'all';
  if (box && (filter === 'all' || filter === entry.level)) {
    if (!box.firstElementChild) {
      renderLogsOutput();
    } else {
      if (trimmedId) {
        const staleEl = document.getElementById(trimmedId);
        if (staleEl && staleEl.parentNode === box) staleEl.remove();
      }
      const line = document.createElement('div');
      line.id = entry.id;
      line.className = `log-line log-${entry.level}`;
      appendTextWithLinks(line, `[${entry.time}] ${entry.msg}`);
      box.appendChild(line);
    }
  }
  updateLogBadges();
  return id;
}

export function jumpToLog(logId) {
  switchTab('logs');
  if (state.logFilter !== 'all') {
    setLogFilter('all');
  }
  if (!logId) return;
  const target = document.getElementById(logId);
  if (!target) return;
  for (const el of document.querySelectorAll('.log-line.log-highlight')) {
    el.classList.remove('log-highlight');
  }
  target.classList.add('log-highlight');
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
