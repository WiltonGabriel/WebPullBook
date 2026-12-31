/**
 * Noctalia-inspired master-detail Settings navigation, live search,
 * Advanced / Modified toggles, per-row Reset indicators, segmented controls,
 * and numeric steppers.
 */
import { $, DEFAULT_OPTIONS, state, t } from '../state.js';
import { saveOptions, syncOptionsToUi } from './options-storage.js';

let activeCategory = 'general';
let activeSubtabs = {
  export: 'epub',
  extraction: 'auto'
};

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isOptionModified(key) {
  if (!key || !Object.hasOwn(DEFAULT_OPTIONS, key)) return false;
  const cur = state.options?.[key];
  const def = DEFAULT_OPTIONS[key];
  if (typeof cur === 'boolean' || typeof def === 'boolean') {
    return Boolean(cur) !== Boolean(def);
  }
  if (typeof def === 'number') {
    return Number(cur) !== def;
  }
  return String(cur ?? '') !== String(def ?? '');
}

function syncSegmentedForSelect(selectId) {
  const select = $(selectId);
  if (!select) return;
  const group = document.querySelector(`.wpb-segmented[data-segmented-for="${selectId}"]`);
  if (!group) return;
  const val = String(select.value ?? '');
  for (const btn of group.querySelectorAll('.seg-btn')) {
    const isActive = btn.dataset.value === val;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }
}

export function syncAllSegmentedControls() {
  for (const group of document.querySelectorAll('.wpb-segmented[data-segmented-for]')) {
    const selectId = group.getAttribute('data-segmented-for');
    if (selectId) syncSegmentedForSelect(selectId);
  }
}

function updateTopResetButton() {
  const topReset = $('btn-settings-reset-current');
  if (!topReset) return;
  const panel = document.querySelector(`.settings-panel[data-settings-panel="${activeCategory}"]`);
  const targetId = panel?.getAttribute('data-reset-btn') || '';
  topReset.classList.toggle('hidden', !targetId);
  topReset.dataset.targetResetBtn = targetId;
}

function applySettingsVisibility() {
  const shell = $('settings-shell');
  if (!shell) return;
  const query = normalizeText($('settings-search')?.value || '');
  const showAdvanced = Boolean($('settings-toggle-advanced')?.checked);
  const onlyModified = Boolean($('settings-toggle-modified')?.checked);
  const isFiltering = Boolean(query) || onlyModified;

  shell.classList.toggle('settings-show-advanced', showAdvanced);
  shell.classList.toggle('settings-is-searching', isFiltering);

  let totalMatches = 0;
  for (const panel of shell.querySelectorAll('.settings-panel')) {
    const cat = panel.getAttribute('data-settings-cat') || panel.getAttribute('data-settings-panel');
    const isActivePanel = cat === activeCategory;

    if (!isFiltering) {
      panel.classList.toggle('hidden', !isActivePanel);
      panel.classList.toggle('active', isActivePanel);
      for (const row of panel.querySelectorAll('.setting-row')) {
        row.classList.remove('hidden');
      }
      for (const subpanel of panel.querySelectorAll('.settings-subpanel')) {
        const groupName = panel.getAttribute('data-settings-panel');
        const subKey = subpanel.getAttribute('data-settings-subpanel');
        const expected = activeSubtabs[groupName];
        const showSub = !expected || subKey === expected;
        subpanel.classList.toggle('hidden', !showSub);
        subpanel.classList.toggle('active', showSub);
      }
      continue;
    }

    // Search or Modified filter spans all categories & subtabs
    let panelMatches = 0;
    const rows = Array.from(panel.querySelectorAll('.setting-row'));
    for (const row of rows) {
      const optKey = row.getAttribute('data-opt-key') || '';
      const rowText = normalizeText(row.textContent || '');
      const matchQuery = !query || rowText.includes(query);
      const matchMod = !onlyModified || (optKey && isOptionModified(optKey));
      const visible = matchQuery && matchMod;
      row.classList.toggle('hidden', !visible);
      if (visible) panelMatches++;
    }

    // Panels without .setting-row (e.g. Selectors / Rules / Backup) match by full text when searching
    if (rows.length === 0 && !onlyModified && query) {
      const panelText = normalizeText(panel.textContent || '');
      if (panelText.includes(query)) panelMatches = 1;
    }

    const showPanel = panelMatches > 0;
    panel.classList.toggle('hidden', !showPanel);
    panel.classList.toggle('active', showPanel);
    for (const subpanel of panel.querySelectorAll('.settings-subpanel')) {
      const hasVisibleRow =
        subpanel.querySelectorAll('.setting-row:not(.hidden)').length > 0 ||
        (!onlyModified && query && subpanel.querySelectorAll('.setting-row').length === 0 && normalizeText(subpanel.textContent).includes(query));
      subpanel.classList.toggle('hidden', !hasVisibleRow);
      subpanel.classList.toggle('active', hasVisibleRow);
    }
    totalMatches += panelMatches;
  }

  const emptyEl = $('settings-empty-state');
  if (emptyEl) {
    emptyEl.classList.toggle('hidden', !isFiltering || totalMatches > 0);
  }
  updateAdvancedBanners(shell, { showAdvanced, isFiltering });
  updateTopResetButton();
}

function updateAdvancedBanners(shell, { showAdvanced, isFiltering }) {
  for (const existing of shell.querySelectorAll('.settings-advanced-pill')) {
    existing.remove();
  }
  if (showAdvanced || isFiltering) return;
  const activePanel = shell.querySelector(`.settings-panel[data-settings-panel="${activeCategory}"]`);
  if (!activePanel) return;

  const subpanels = Array.from(activePanel.querySelectorAll('.settings-subpanel'));
  const scope = subpanels.length > 0
    ? subpanels.find((s) => !s.classList.contains('hidden')) || activePanel
    : activePanel;
  const hiddenCount = scope.querySelectorAll('[data-advanced="true"]').length;
  if (hiddenCount <= 0) return;

  const headTitle = activePanel.querySelector('.settings-head-title');
  if (!headTitle) return;

  const pillBtn = document.createElement('button');
  pillBtn.type = 'button';
  pillBtn.className = 'settings-advanced-pill';
  pillBtn.textContent = t(hiddenCount === 1 ? 'settingsAdvHiddenOne' : 'settingsAdvHiddenMany', { count: hiddenCount });
  pillBtn.title = t('settingsShowAdvancedBtn');
  pillBtn.addEventListener('click', () => {
    const toggle = $('settings-toggle-advanced');
    if (toggle) {
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  headTitle.appendChild(pillBtn);
}

export function refreshSettingsIndicators() {
  if (typeof document === 'undefined') return;
  syncAllSegmentedControls();

  for (const row of document.querySelectorAll('.setting-row[data-opt-key]')) {
    const optKey = row.getAttribute('data-opt-key');
    if (!optKey || !Object.hasOwn(DEFAULT_OPTIONS, optKey)) continue;
    const modified = isOptionModified(optKey);
    row.classList.toggle('is-modified', modified);

    const info = row.querySelector('.setting-info');
    if (!info) continue;
    const titleLine = info.querySelector('.setting-title-line') || info;
    let metaRow = info.querySelector('.setting-meta-row');
    if (modified) {
      if (!metaRow) {
        metaRow = document.createElement('span');
        metaRow.className = 'setting-meta-row';
        const badge = document.createElement('span');
        badge.className = 'setting-mod-badge';
        badge.textContent = t('settingsModifiedBadge');
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'setting-reset-btn';
        resetBtn.textContent = t('settingsResetInline');
        resetBtn.addEventListener('click', async () => {
          state.options[optKey] = DEFAULT_OPTIONS[optKey];
          syncOptionsToUi();
          await saveOptions();
        });
        metaRow.append(badge, resetBtn);
        titleLine.appendChild(metaRow);
      } else {
        if (metaRow.parentElement !== titleLine) titleLine.appendChild(metaRow);
        const badge = metaRow.querySelector('.setting-mod-badge');
        const resetBtn = metaRow.querySelector('.setting-reset-btn');
        if (badge) badge.textContent = t('settingsModifiedBadge');
        if (resetBtn) resetBtn.textContent = t('settingsResetInline');
      }
    } else if (metaRow) {
      metaRow.remove();
    }
  }

  applySettingsVisibility();
}

export function openSettingsCategory(categoryId, { subtab = '' } = {}) {
  const navBtn = document.querySelector(`#settings-nav [data-settings-cat="${categoryId}"]`);
  if (!navBtn) return;
  activeCategory = categoryId;
  for (const btn of document.querySelectorAll('#settings-nav [data-settings-cat]')) {
    const isActive = btn.getAttribute('data-settings-cat') === categoryId;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-current', isActive ? 'true' : 'false');
  }
  if (subtab) {
    activeSubtabs[categoryId] = subtab;
    const subGroup = document.querySelector(`.settings-subtabs[data-subtab-group="${categoryId}"]`);
    if (subGroup) {
      for (const sb of subGroup.querySelectorAll('[data-settings-subtab]')) {
        sb.classList.toggle('active', sb.getAttribute('data-settings-subtab') === subtab);
      }
    }
  }
  applySettingsVisibility();
}

function stepNumberInput(input, dir, fallbackStep = 1) {
  if (!input || input.disabled) return;
  const rawStep = parseFloat(input.getAttribute('step') || '') || fallbackStep;
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
  const min = input.hasAttribute('min') ? parseFloat(input.getAttribute('min')) : -Infinity;
  const max = input.hasAttribute('max') ? parseFloat(input.getAttribute('max')) : Infinity;
  const current = parseFloat(input.value);
  const base = Number.isFinite(current) ? current : Number.isFinite(min) ? min : 0;
  let next = base + dir * step;
  if (Number.isFinite(min)) next = Math.max(min, next);
  if (Number.isFinite(max)) next = Math.min(max, next);
  const decimals = String(step).includes('.') ? String(step).split('.')[1].length : 0;
  input.value = decimals > 0 ? next.toFixed(decimals) : String(Math.round(next));
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function initSettingsNav() {
  if (typeof document === 'undefined') return;
  const shell = $('settings-shell');
  if (!shell) return;
  if (shell.dataset.wpbNavBound === 'true') {
    refreshSettingsIndicators();
    return;
  }
  shell.dataset.wpbNavBound = 'true';

  for (const btn of document.querySelectorAll('#settings-nav [data-settings-cat]')) {
    btn.addEventListener('click', () => {
      const cat = btn.getAttribute('data-settings-cat');
      if (cat) openSettingsCategory(cat);
    });
  }

  for (const group of document.querySelectorAll('.settings-subtabs[data-subtab-group]')) {
    const groupName = group.getAttribute('data-subtab-group');
    for (const pill of group.querySelectorAll('[data-settings-subtab]')) {
      pill.addEventListener('click', () => {
        const subKey = pill.getAttribute('data-settings-subtab');
        if (!groupName || !subKey) return;
        activeSubtabs[groupName] = subKey;
        for (const other of group.querySelectorAll('[data-settings-subtab]')) {
          other.classList.toggle('active', other === pill);
        }
        applySettingsVisibility();
      });
    }
  }

  for (const group of document.querySelectorAll('.wpb-segmented[data-segmented-for]')) {
    const selectId = group.getAttribute('data-segmented-for');
    if (!selectId) continue;
    for (const btn of group.querySelectorAll('.seg-btn')) {
      btn.addEventListener('click', () => {
        const select = $(selectId);
        if (!select || select.disabled) return;
        const val = btn.dataset.value ?? '';
        if (select.value !== val) {
          select.value = val;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncSegmentedForSelect(selectId);
      });
    }
    const nativeSel = $(selectId);
    nativeSel?.addEventListener('change', () => syncSegmentedForSelect(selectId));
  }

  for (const stepper of document.querySelectorAll('.wpb-stepper[data-stepper-for]')) {
    const inputId = stepper.getAttribute('data-stepper-for');
    const fallbackStep = parseFloat(stepper.getAttribute('data-step') || '1') || 1;
    for (const btn of stepper.querySelectorAll('.step-btn')) {
      btn.addEventListener('click', () => {
        const dir = Number(btn.dataset.dir) < 0 ? -1 : 1;
        stepNumberInput($(inputId), dir, fallbackStep);
      });
    }
  }

  $('settings-search')?.addEventListener('input', applySettingsVisibility);
  $('settings-toggle-advanced')?.addEventListener('change', applySettingsVisibility);
  $('settings-toggle-modified')?.addEventListener('change', applySettingsVisibility);

  $('btn-settings-reset-current')?.addEventListener('click', () => {
    const targetId = $('btn-settings-reset-current')?.dataset?.targetResetBtn || '';
    if (targetId) $(targetId)?.click?.();
  });

  openSettingsCategory(activeCategory);
  refreshSettingsIndicators();
}
