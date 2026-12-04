/**
 * Shared confirmation modal controller for destructive or dismissible workspace actions.
 */
import { $ } from '../state.js';

let pendingConfirmAction = null;
const boundConfirmButtons = new WeakSet();

export function initConfirmModal() {
  const confirmBtn = $('btn-confirm-reset-all');
  const dialog = $('confirm-reset-modal');
  if (!confirmBtn || !dialog || boundConfirmButtons.has(confirmBtn)) return;
  boundConfirmButtons.add(confirmBtn);
  confirmBtn.addEventListener('click', async () => {
    const action = pendingConfirmAction;
    pendingConfirmAction = null;
    if (action) await action();
    if (dialog.open && typeof dialog.close === 'function') {
      dialog.close('confirm');
    } else {
      dialog.removeAttribute('open');
    }
  });
}

export function openConfirmModal({ title, desc, confirmLabel, onConfirm }) {
  const dialog = $('confirm-reset-modal');
  if (!dialog) return;
  initConfirmModal();
  $('confirm-reset-title').textContent = title;
  $('confirm-reset-desc').textContent = desc;
  $('btn-confirm-reset-all').textContent = confirmLabel;
  pendingConfirmAction = onConfirm;
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}
