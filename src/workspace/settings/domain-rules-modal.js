/**
 * Full Domain Rules CRUD Manager Modal (#domain-rules-modal):
 * list, search, create, edit Declarative Rule v2 fields, pause/activate,
 * delete with confirmation, and export/import single rules or bundles.
 */
import { downloadBlobToChrome } from '../export/download-storage.js';
import { $, normalizeRuleDomain, state, t } from '../state.js';
import { showBanner } from '../ui/logger.js';
import { closeDialogClean } from '../assistant/ai-preview-modal.js';
import {
  applyDomainRuleToInputs,
  deleteDomainRule,
  hasAnyRuleField,
  registerDomainRulesUiHooks,
  sanitizeDomainRules,
  saveDomainRules,
  toggleDomainRuleEnabled,
  upsertDomainRule
} from './domain-rules-ui.js';

let managerSearch = '';
let editingDomain = '';

function populateEditorForm(rule = null, { isNew = false } = {}) {
  const panel = $('domain-rule-editor-panel');
  if (!panel) return;
  if (!rule) {
    panel.classList.add('hidden');
    editingDomain = '';
    return;
  }
  panel.classList.remove('hidden');
  editingDomain = isNew ? '' : rule.domain || '';
  const heading = $('domain-rule-editor-heading');
  if (heading) {
    heading.textContent = editingDomain ? t('ruleEditorEditTitle', { domain: editingDomain }) : t('ruleEditorNewTitle');
  }
  if ($('rule-edit-domain')) {
    $('rule-edit-domain').value = rule.domain || '';
    $('rule-edit-domain').disabled = Boolean(editingDomain);
  }
  if ($('rule-edit-enabled')) $('rule-edit-enabled').checked = rule.enabled !== false;
  if ($('rule-edit-spa')) $('rule-edit-spa').checked = Boolean(rule.renderWithTab);
  if ($('rule-edit-order')) $('rule-edit-order').value = rule.chapterOrder || 'auto';
  if ($('rule-edit-list')) $('rule-edit-list').value = rule.listSelector || '';
  if ($('rule-edit-url-include')) $('rule-edit-url-include').value = rule.urlIncludeRegex || '';
  if ($('rule-edit-url-exclude')) $('rule-edit-url-exclude').value = rule.urlExcludeRegex || '';
  if ($('rule-edit-title-sel')) $('rule-edit-title-sel').value = rule.titleSelector || '';
  if ($('rule-edit-title-exclude')) $('rule-edit-title-exclude').value = rule.titleExcludeSelector || '';
  if ($('rule-edit-next')) $('rule-edit-next').value = rule.nextSelector || '';
  if ($('rule-edit-content')) $('rule-edit-content').value = rule.contentSelector || '';
  if ($('rule-edit-chapter-title')) $('rule-edit-chapter-title').value = rule.chapterTitleSelector || '';
  if ($('rule-edit-exclude')) $('rule-edit-exclude').value = rule.excludeSelector || '';
  if ($('rule-edit-strip')) $('rule-edit-strip').value = rule.stripPatterns || '';
  if ($('rule-edit-book-title')) $('rule-edit-book-title').value = rule.bookTitleSelector || '';
  if ($('rule-edit-author')) $('rule-edit-author').value = rule.authorSelector || '';
  if ($('rule-edit-cover')) $('rule-edit-cover').value = rule.coverSelector || '';
  if ($('rule-edit-synopsis')) $('rule-edit-synopsis').value = rule.synopsisSelector || '';
}

function readEditorForm() {
  const rawDomain = ($('rule-edit-domain')?.value || editingDomain || '').trim();
  const domain = normalizeRuleDomain(`https://${rawDomain.replace(/^https?:\/\//i, '')}`);
  const existing = domain && Object.hasOwn(state.domainRules || {}, domain) ? state.domainRules[domain] : null;
  return {
    domain,
    enabled: Boolean($('rule-edit-enabled')?.checked),
    source: existing?.source || 'manual',
    renderWithTab: Boolean($('rule-edit-spa')?.checked),
    chapterOrder: $('rule-edit-order')?.value || 'auto',
    listSelector: ($('rule-edit-list')?.value || '').trim(),
    urlIncludeRegex: ($('rule-edit-url-include')?.value || '').trim(),
    urlExcludeRegex: ($('rule-edit-url-exclude')?.value || '').trim(),
    titleSelector: ($('rule-edit-title-sel')?.value || '').trim(),
    titleExcludeSelector: ($('rule-edit-title-exclude')?.value || '').trim(),
    ...(existing?.titleStripRegex ? { titleStripRegex: existing.titleStripRegex } : {}),
    ...(Array.isArray(existing?.domSteps) && existing.domSteps.length > 0 ? { domSteps: existing.domSteps } : {}),
    ...(existing?.sameOriginApi && typeof existing.sameOriginApi === 'object'
      ? { sameOriginApi: existing.sameOriginApi }
      : {}),
    ...(existing?.resolvedSummary ? { resolvedSummary: existing.resolvedSummary } : {}),
    ...(existing?.unresolvedNotes ? { unresolvedNotes: existing.unresolvedNotes } : {}),
    nextSelector: ($('rule-edit-next')?.value || '').trim(),
    contentSelector: ($('rule-edit-content')?.value || '').trim(),
    chapterTitleSelector: ($('rule-edit-chapter-title')?.value || '').trim(),
    excludeSelector: ($('rule-edit-exclude')?.value || '').trim(),
    stripPatterns: $('rule-edit-strip')?.value || '',
    bookTitleSelector: ($('rule-edit-book-title')?.value || '').trim(),
    authorSelector: ($('rule-edit-author')?.value || '').trim(),
    coverSelector: ($('rule-edit-cover')?.value || '').trim(),
    synopsisSelector: ($('rule-edit-synopsis')?.value || '').trim()
  };
}

export function renderDomainRulesModal() {
  const listEl = $('domain-rules-manager-list');
  const countEl = $('domain-rules-count');
  if (!listEl) return;

  const allEntries = Object.values(state.domainRules || {})
    .filter((entry) => entry && typeof entry.domain === 'string')
    .sort((a, b) => String(a.domain || '').localeCompare(String(b.domain || '')));

  const query = managerSearch.trim().toLowerCase();
  const filtered = query
    ? allEntries.filter((rule) => {
        const blob = [
          rule.domain,
          rule.listSelector,
          rule.contentSelector,
          rule.titleExcludeSelector,
          rule.urlExcludeRegex
        ]
          .join(' ')
          .toLowerCase();
        return blob.includes(query);
      })
    : allEntries;

  if (countEl) {
    countEl.textContent = t('domainRulesCountLabel', { count: filtered.length, total: allEntries.length });
  }

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted sm';
    empty.textContent = allEntries.length === 0 ? t('domainRulesEmpty') : t('domainRulesNoSearchMatch');
    listEl.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const rule of filtered) {
    const isEnabled = rule.enabled !== false;
    const card = document.createElement('article');
    card.className = `domain-rule-row-card${isEnabled ? '' : ' is-paused'}`;

    const head = document.createElement('div');
    head.className = 'domain-rule-row-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'row-gap';

    const title = document.createElement('strong');
    title.textContent = rule.domain;

    const statusBadge = document.createElement('span');
    statusBadge.className = `pill ${isEnabled ? 'active-rule-pill' : 'warn'}`;
    statusBadge.textContent = isEnabled ? t('activeRuleStatusActive') : t('activeRuleStatusPaused');

    const sourceBadge = document.createElement('span');
    sourceBadge.className = 'pill muted';
    sourceBadge.textContent =
      rule.source === 'ai'
        ? t('ruleSourceAi')
        : rule.source === 'imported'
          ? t('ruleSourceImported')
          : t('ruleSourceManual');

    titleWrap.append(title, statusBadge, sourceBadge);
    if (rule.renderWithTab) {
      const spaBadge = document.createElement('span');
      spaBadge.className = 'pill muted';
      spaBadge.textContent = 'SPA';
      titleWrap.appendChild(spaBadge);
    }
    if (rule.resolvedSummary) {
      const sumEl = document.createElement('p');
      sumEl.className = 'rule-note-line';
      sumEl.textContent = `${t('aiSummaryLabel')}: ${rule.resolvedSummary}`;
      titleWrap.appendChild(sumEl);
    }
    if (rule.unresolvedNotes) {
      const noteEl = document.createElement('p');
      noteEl.className = 'rule-note-line';
      noteEl.textContent = `${t('aiNotesLabel')}: ${rule.unresolvedNotes}`;
      titleWrap.appendChild(noteEl);
    }

    const actions = document.createElement('div');
    actions.className = 'row-gap';

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'btn secondary sm';
    btnEdit.textContent = t('btnRuleEdit');
    btnEdit.addEventListener('click', () => {
      populateEditorForm(rule);
    });

    const btnApply = document.createElement('button');
    btnApply.type = 'button';
    btnApply.className = 'btn ghost sm';
    btnApply.textContent = t('btnRuleApply');
    btnApply.addEventListener('click', () => {
      applyDomainRuleToInputs(rule.domain);
      showBanner(t('msgDomainRuleApplied', { domain: rule.domain }), 'success');
    });

    const btnToggle = document.createElement('button');
    btnToggle.type = 'button';
    btnToggle.className = 'btn ghost sm';
    btnToggle.textContent = isEnabled ? t('btnRulePause') : t('btnRuleActivate');
    btnToggle.addEventListener('click', async () => {
      await toggleDomainRuleEnabled(rule.domain);
      renderDomainRulesModal();
    });

    const btnCopyJson = document.createElement('button');
    btnCopyJson.type = 'button';
    btnCopyJson.className = 'btn ghost sm';
    btnCopyJson.textContent = t('btnRuleCopyJson');
    btnCopyJson.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(rule, null, 2));
        showBanner(t('msgRuleCopiedJson', { domain: rule.domain }), 'success');
      } catch (err) {
        showBanner(err?.message || 'Clipboard unavailable', 'error');
      }
    });

    const btnExportOne = document.createElement('button');
    btnExportOne.type = 'button';
    btnExportOne.className = 'btn ghost sm';
    btnExportOne.textContent = t('btnRuleExportOne');
    btnExportOne.addEventListener('click', async () => {
      const blob = new Blob([JSON.stringify(rule, null, 2)], { type: 'application/json' });
      await downloadBlobToChrome(blob, `webpullbook-rule-${rule.domain}.json`);
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn ghost sm';
    btnDel.textContent = t('btnRuleDelete');
    btnDel.addEventListener('click', () => {
      deleteDomainRule(rule.domain, { withConfirm: true });
    });

    actions.append(btnEdit, btnApply, btnToggle, btnCopyJson, btnExportOne, btnDel);
    head.append(titleWrap, actions);

    const pills = document.createElement('div');
    pills.className = 'ai-preview-selectors mt-xs';
    for (const [label, val] of [
      ['list', rule.listSelector],
      ['urlExcl', rule.urlExcludeRegex],
      ['urlIncl', rule.urlIncludeRegex],
      ['title', rule.titleSelector],
      ['titleExcl', rule.titleExcludeSelector],
      ['titleStrip', rule.titleStripRegex],
      ['domSteps', Array.isArray(rule.domSteps) && rule.domSteps.length > 0 ? String(rule.domSteps.length) : ''],
      ['api', rule.sameOriginApi?.endpoint || ''],
      ['order', rule.chapterOrder && rule.chapterOrder !== 'auto' ? rule.chapterOrder : ''],
      ['content', rule.contentSelector],
      ['exclude', rule.excludeSelector],
      ['next', rule.nextSelector]
    ]) {
      if (!val) continue;
      const chip = document.createElement('span');
      chip.className = 'pill muted';
      chip.textContent = `${label}: ${val}`;
      pills.appendChild(chip);
    }

    card.append(head, pills);
    frag.appendChild(card);
  }
  listEl.replaceChildren(frag);
}

export function openDomainRulesModal({ editDomain = '', createNew = false } = {}) {
  const dialog = $('domain-rules-modal');
  if (!dialog) return;

  managerSearch = '';
  if ($('domain-rules-search')) $('domain-rules-search').value = '';

  if (createNew) {
    const fallbackDomain = normalizeRuleDomain($('starting-url')?.value?.trim() || state.metadata?.startingUrl || '');
    populateEditorForm({ domain: fallbackDomain || '', enabled: true, chapterOrder: 'auto' }, { isNew: true });
  } else if (editDomain && Object.hasOwn(state.domainRules || {}, editDomain)) {
    populateEditorForm(state.domainRules[editDomain]);
  } else {
    populateEditorForm(null);
  }

  renderDomainRulesModal();
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

export function wireDomainRulesModalEvents({ onReloadCurrentSeries = null } = {}) {
  registerDomainRulesUiHooks({
    onOpenManager: (opts) => openDomainRulesModal(opts),
    onReloadCurrentSeries,
    onRulesChanged: () => {
      if ($('domain-rules-modal')?.open) {
        renderDomainRulesModal();
      }
    }
  });

  $('btn-open-domain-rules-modal')?.addEventListener('click', () => {
    openDomainRulesModal();
  });

  $('domain-rules-search')?.addEventListener('input', (e) => {
    managerSearch = e.target?.value || '';
    renderDomainRulesModal();
  });

  $('btn-new-domain-rule')?.addEventListener('click', () => {
    const fallbackDomain = normalizeRuleDomain($('starting-url')?.value?.trim() || state.metadata?.startingUrl || '');
    populateEditorForm({ domain: fallbackDomain || '', enabled: true, chapterOrder: 'auto' }, { isNew: true });
  });

  $('btn-cancel-domain-rule-edit')?.addEventListener('click', () => {
    populateEditorForm(null);
  });

  $('btn-save-domain-rule-modal')?.addEventListener('click', async () => {
    const candidate = readEditorForm();
    if (!candidate.domain || !hasAnyRuleField(candidate)) {
      showBanner(t('msgDomainRuleNoUrl'), 'error');
      return;
    }
    const saved = await upsertDomainRule(candidate, { applyToCurrent: true });
    if (!saved) {
      showBanner(t('msgDomainRuleNoUrl'), 'error');
      return;
    }
    populateEditorForm(null);
    renderDomainRulesModal();
    showBanner(t('msgDomainRuleSaved', { domain: saved.domain }), 'success');
  });

  $('btn-export-domain-rules')?.addEventListener('click', async () => {
    const bundle = { domainRules: state.domainRules || {} };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    await downloadBlobToChrome(blob, 'webpullbook-domain-rules.json');
  });

  $('btn-import-domain-rules')?.addEventListener('click', () => {
    $('input-import-domain-rules')?.click();
  });

  $('input-import-domain-rules')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      let rawRules = null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (parsed.domainRules && typeof parsed.domainRules === 'object') {
          rawRules = parsed.domainRules;
        } else if (typeof parsed.domain === 'string') {
          rawRules = { [parsed.domain]: { ...parsed, source: 'imported' } };
        } else {
          rawRules = parsed;
        }
      }
      const cleaned = sanitizeDomainRules(rawRules);
      const count = Object.keys(cleaned).length;
      if (count === 0) {
        throw new Error('No valid domain rules found in JSON.');
      }
      for (const key of Object.keys(cleaned)) {
        if (!cleaned[key].source || cleaned[key].source === 'manual') {
          cleaned[key].source = 'imported';
        }
      }
      state.domainRules = { ...state.domainRules, ...cleaned };
      await saveDomainRules();
      renderDomainRulesModal();
      showBanner(t('msgDomainRulesImported', { count }), 'success');
    } catch (err) {
      showBanner(`JSON Error: ${err.message}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('domain-rules-modal')?.addEventListener('close', () => {
    closeDialogClean($('domain-rules-modal'));
  });
}
