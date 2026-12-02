/**
 * Backwards-compatible barrel facade for workspace confirmation modal, logs, and notifications.
 */
export { initConfirmModal, openConfirmModal } from './confirm-modal.js';
export {
  appendLog,
  appendTextWithLinks,
  createExternalLink,
  formatLogsPlainText,
  jumpToLog,
  renderLogsOutput,
  setLogFilter,
  updateLogBadges
} from './log-stream.js';
export {
  hideBanner,
  hideExportReport,
  hideToast,
  renderExportReport,
  showBanner,
  showToast
} from './notifications-ui.js';
