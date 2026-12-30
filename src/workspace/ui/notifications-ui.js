/**
 * Workspace status banners, ephemeral toast notifications, and post-export report summary.
 */
import { resolveSafeHttpUrl } from '../../core/parser-engine.js';
import { openConfirmModal } from './confirm-modal.js';
import { createIcon } from '../icons.js';
import { createExternalLink, jumpToLog } from './log-stream.js';
import { $, state, t } from '../state.js';

const STATUS_ICON_MAP = {
  success: 'check-circle',
  warn: 'alert-triangle',
  error: 'alert-circle',
  info: 'info'
};

export function showBanner(msg, type = 'info', action = null) {
  const banner = $('status-banner');
  banner.className = `banner ${type}`;
  const icon = createIcon(STATUS_ICON_MAP[type] || 'info', { size: 17, className: 'banner-icon' });
  const textSpan = document.createElement('span');
  textSpan.className = 'banner-text';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn ghost sm banner-close';
  closeBtn.setAttribute('aria-label', t('ariaCloseBanner'));
  closeBtn.title = t('ariaCloseBanner');
  closeBtn.appendChild(createIcon('x', { size: 14 }));
  closeBtn.addEventListener('click', () => {
    if (type === 'success' || !$('confirm-reset-modal')) {
      banner.classList.add('hidden');
      return;
    }
    openConfirmModal({
      title: t('modalDismissNoticeTitle'),
      desc: t('modalDismissNoticeDesc'),
      confirmLabel: t('btnConfirmDismissNotice'),
      onConfirm: () => {
        banner.classList.add('hidden');
      }
    });
  });
  const safeActionUrl = action?.url ? resolveSafeHttpUrl(action.url) : null;
  if (action?.label && (typeof action.onClick === 'function' || safeActionUrl)) {
    textSpan.textContent = `${msg} `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn secondary sm';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      if (typeof action.onClick === 'function') {
        action.onClick();
        return;
      }
      if (chrome?.tabs?.create) {
        Promise.resolve(chrome.tabs.create({ url: safeActionUrl, active: true })).catch(() => {});
      } else {
        window.open(safeActionUrl, '_blank', 'noopener,noreferrer');
      }
    });
    banner.replaceChildren(icon, textSpan, btn, closeBtn);
  } else {
    textSpan.textContent = msg;
    banner.replaceChildren(icon, textSpan, closeBtn);
  }
  banner.classList.remove('hidden');
}

export function hideExportReport() {
  const rep = $('export-report');
  if (rep) rep.classList.add('hidden');
  state.lastReport = null;
}

export function hideBanner() {
  $('status-banner').classList.add('hidden');
  const rep = $('export-report');
  if (rep) rep.classList.add('hidden');
}

let toastHideTimer = null;

export function hideToast() {
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }
  const toast = $('status-toast');
  if (!toast) return;
  toast.classList.add('hidden');
  toast.replaceChildren();
}

export function showToast(msg, type = 'info', { title = '', location = '', durationMs = 8000 } = {}) {
  const toast = $('status-toast');
  if (!toast) return;
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }

  toast.className = `status-toast ${type}`;
  const icon = createIcon(STATUS_ICON_MAP[type] || 'info', { size: 18, className: 'toast-icon' });
  const body = document.createElement('div');
  body.className = 'toast-body';

  if (title) {
    const strong = document.createElement('strong');
    strong.textContent = title;
    body.appendChild(strong);
  }

  const msgEl = document.createElement('span');
  msgEl.className = 'toast-msg';
  msgEl.textContent = msg;
  body.appendChild(msgEl);

  if (location) {
    const pathEl = document.createElement('code');
    pathEl.className = 'toast-path';
    pathEl.textContent = location;
    body.appendChild(pathEl);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn ghost sm toast-close';
  closeBtn.setAttribute('aria-label', t('ariaCloseModal'));
  closeBtn.appendChild(createIcon('x', { size: 14 }));
  closeBtn.addEventListener('click', hideToast);

  toast.replaceChildren(icon, body, closeBtn);
  toast.classList.remove('hidden');

  if (durationMs > 0) {
    toastHideTimer = setTimeout(() => {
      toastHideTimer = null;
      hideToast();
    }, durationMs);
    toastHideTimer.unref?.();
  }
}

export function renderExportReport({ okCount, chapterErrors, imageWarnings }) {
  state.lastReport = { okCount, chapterErrors, imageWarnings };
  const box = $('export-report');
  if (!box) return;
  const errCount = chapterErrors.length;
  const warnCount = imageWarnings.length;

  let tone = 'is-ok';
  let statusIcon = 'check-circle';
  let summaryText = t('reportAllCleanTitle');
  if (errCount > 0) {
    tone = 'is-error';
    statusIcon = 'alert-circle';
    summaryText = t('reportGraveTitle', { errors: errCount, warns: warnCount });
  } else if (warnCount > 0) {
    tone = 'is-warn';
    statusIcon = 'alert-triangle';
    summaryText = t('reportLightTitle', { ok: okCount, warns: warnCount });
  }

  box.className = `export-report ${tone}`;
  const head = document.createElement('div');
  head.className = 'export-report-head';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'export-report-title';
  const strong = document.createElement('strong');
  strong.textContent = summaryText;
  titleWrap.append(createIcon(statusIcon, { size: 16, className: 'report-status-icon' }), strong);

  const counts = document.createElement('div');
  counts.className = 'export-report-counts';

  const errPill = document.createElement('span');
  errPill.className = `status-pill${errCount > 0 ? ' error' : ''}`;
  errPill.textContent = t('reportErrorsCount', { count: errCount });

  const warnPill = document.createElement('span');
  warnPill.className = `status-pill${warnCount > 0 ? ' warn' : ''}`;
  warnPill.textContent = t('reportWarningsCount', { count: warnCount });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn ghost sm report-close';
  closeBtn.setAttribute('aria-label', t('ariaCloseReport'));
  closeBtn.title = t('ariaCloseReport');
  closeBtn.appendChild(createIcon('x', { size: 14 }));
  closeBtn.addEventListener('click', () => {
    if (tone === 'is-ok' || !$('confirm-reset-modal')) {
      hideExportReport();
      return;
    }
    openConfirmModal({
      title: t('modalDismissNoticeTitle'),
      desc: t('modalDismissReportDesc'),
      confirmLabel: t('btnConfirmDismissNotice'),
      onConfirm: () => {
        hideExportReport();
      }
    });
  });

  counts.append(errPill, warnPill, closeBtn);
  head.append(titleWrap, counts);

  const items = [];
  for (const e of chapterErrors) {
    items.push({
      type: 'error',
      tag: t('reportGraveTag', { num: e.chapterIndex }),
      label: e.chapterTitle,
      detail: e.message,
      logId: e.logId,
      chapterUrl: e.chapterUrl || '',
      mediaUrl: ''
    });
  }
  for (const w of imageWarnings) {
    const tag =
      w.kind === 'cover'
        ? t('reportLightCoverTag')
        : w.kind === 'short-chapter'
          ? t('reportLightShortChapterTag', { num: w.chapterIndex })
          : t('reportLightChapterTag', { num: w.chapterIndex });
    items.push({
      type: 'warn',
      tag,
      label: w.chapterTitle || w.url,
      detail: w.message,
      logId: w.logId,
      chapterUrl: w.chapterUrl || '',
      mediaUrl: w.url || ''
    });
  }

  if (items.length === 0) {
    box.replaceChildren(head);
    return;
  }

  const list = document.createElement('ol');
  list.className = 'report-list';
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'report-item';

    const tagSpan = document.createElement('span');
    tagSpan.className = `report-tag ${item.type}`;
    tagSpan.textContent = item.tag;

    const textSpan = document.createElement('span');
    const shortDetail = item.detail.length > 90 ? `${item.detail.slice(0, 87)}...` : item.detail;
    textSpan.textContent = `${item.label} — ${shortDetail}`;

    li.append(tagSpan, textSpan);
    if (item.logId) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'report-jump-btn';
      jumpBtn.textContent = t('reportJumpLog');
      jumpBtn.addEventListener('click', () => jumpToLog(item.logId));
      li.appendChild(jumpBtn);
    }
    const chLink = createExternalLink(item.chapterUrl, t('reportOpenChapter'));
    if (chLink) li.appendChild(chLink);
    const mediaLink = createExternalLink(item.mediaUrl, t('reportOpenImage'));
    if (mediaLink) li.appendChild(mediaLink);
    list.appendChild(li);
  }

  box.replaceChildren(head, list);
}
