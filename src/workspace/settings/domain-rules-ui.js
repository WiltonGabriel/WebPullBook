import { normalizeDomSteps, normalizeSameOriginApiConfig } from '../../core/parser-engine.js';
import { $, normalizeRuleDomain, state, t } from '../state.js';
import { appendLog, openConfirmModal, showBanner } from '../ui/logger.js';
import { readOptionsFromUi } from './options-storage.js';

const FORBIDDEN_RULE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_RULE_SOURCES = new Set(['manual', 'ai', 'imported']);
const ALLOWED_ORDERS = new Set(['auto', 'asc', 'desc']);

let uiHooks = {
  onOpenManager: null,
  onReloadCurrentSeries: null,
  onRulesChanged: null
};

export function registerDomainRulesUiHooks(hooks = {}) {
  uiHooks = { ...uiHooks, ...hooks };
}

export function hasAnyRuleField(rule) {
  if (!rule || typeof rule !== 'object') return false;
  return Boolean(
    rule.listSelector ||
      rule.contentSelector ||
      rule.excludeSelector ||
      rule.nextSelector ||
      rule.stripPatterns ||
      rule.urlIncludeRegex ||
      rule.urlExcludeRegex ||
      rule.titleSelector ||
      rule.titleExcludeSelector ||
      rule.titleStripRegex ||
      (Array.isArray(rule.domSteps) && rule.domSteps.length > 0) ||
      Boolean(rule.sameOriginApi && typeof rule.sameOriginApi === 'object') ||
      rule.bookTitleSelector ||
      rule.authorSelector ||
      rule.coverSelector ||
      rule.synopsisSelector ||
      rule.chapterTitleSelector
  );
}

export function sanitizeDomainRules(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean = {};
  for (const [rawKey, entry] of Object.entries(raw)) {
    if (FORBIDDEN_RULE_KEYS.has(rawKey) || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const rawDomain = typeof entry.domain === 'string' && entry.domain.trim() ? entry.domain.trim() : rawKey;
    const domain = normalizeRuleDomain(`https://${rawDomain.replace(/^https?:\/\//i, '')}`);
    if (!domain || FORBIDDEN_RULE_KEYS.has(domain)) continue;
    clean[domain] = {
      domain,
      enabled: entry.enabled !== false,
      source: ALLOWED_RULE_SOURCES.has(entry.source) ? entry.source : 'manual',
      listSelector: typeof entry.listSelector === 'string' ? entry.listSelector.trim() : '',
      urlIncludeRegex: typeof entry.urlIncludeRegex === 'string' ? entry.urlIncludeRegex.trim() : '',
      urlExcludeRegex: typeof entry.urlExcludeRegex === 'string' ? entry.urlExcludeRegex.trim() : '',
      titleSelector: typeof entry.titleSelector === 'string' ? entry.titleSelector.trim() : '',
      titleExcludeSelector: typeof entry.titleExcludeSelector === 'string' ? entry.titleExcludeSelector.trim() : '',
      titleStripRegex: typeof entry.titleStripRegex === 'string' ? entry.titleStripRegex.trim() : '',
      ...(() => {
        const steps = normalizeDomSteps(entry.domSteps);
        return steps.length > 0 ? { domSteps: steps } : {};
      })(),
      ...(() => {
        const apiCfg =
          entry.sameOriginApi && typeof entry.sameOriginApi === 'object'
            ? normalizeSameOriginApiConfig(entry.sameOriginApi)
            : null;
        return apiCfg ? { sameOriginApi: apiCfg } : {};
      })(),
      chapterOrder: ALLOWED_ORDERS.has(entry.chapterOrder) ? entry.chapterOrder : 'auto',
      bookTitleSelector: typeof entry.bookTitleSelector === 'string' ? entry.bookTitleSelector.trim() : '',
      authorSelector: typeof entry.authorSelector === 'string' ? entry.authorSelector.trim() : '',
      coverSelector: typeof entry.coverSelector === 'string' ? entry.coverSelector.trim() : '',
      synopsisSelector: typeof entry.synopsisSelector === 'string' ? entry.synopsisSelector.trim() : '',
      chapterTitleSelector: typeof entry.chapterTitleSelector === 'string' ? entry.chapterTitleSelector.trim() : '',
      contentSelector: typeof entry.contentSelector === 'string' ? entry.contentSelector.trim() : '',
      excludeSelector: typeof entry.excludeSelector === 'string' ? entry.excludeSelector.trim() : '',
      nextSelector: typeof entry.nextSelector === 'string' ? entry.nextSelector.trim() : '',
      stripPatterns: typeof entry.stripPatterns === 'string' ? entry.stripPatterns : '',
      ...(typeof entry.resolvedSummary === 'string' && entry.resolvedSummary.trim()
        ? { resolvedSummary: entry.resolvedSummary.trim().slice(0, 240) }
        : {}),
      ...(typeof entry.unresolvedNotes === 'string' && entry.unresolvedNotes.trim()
        ? { unresolvedNotes: entry.unresolvedNotes.trim().slice(0, 240) }
        : {}),
      ...(typeof entry.renderWithTab === 'boolean' ? { renderWithTab: entry.renderWithTab } : {}),
      ...(typeof entry.updatedAt === 'string' ? { updatedAt: entry.updatedAt } : {})
    };
  }
  return clean;
}

export async function loadDomainRules() {
  if (chrome?.storage?.local) {
    const res = await chrome.storage.local.get('wpbDomainRules');
    if (res?.wpbDomainRules && typeof res.wpbDomainRules === 'object') {
      state.domainRules = sanitizeDomainRules(res.wpbDomainRules);
    }
  }
  renderDomainRules();
}

export async function saveDomainRules({ deletedDomains = [] } = {}) {
  if (chrome?.storage?.local) {
    let merged = sanitizeDomainRules(state.domainRules);
    try {
      const res = await chrome.storage.local.get('wpbDomainRules');
      if (res?.wpbDomainRules && typeof res.wpbDomainRules === 'object') {
        merged = { ...sanitizeDomainRules(res.wpbDomainRules), ...merged };
        for (const d of deletedDomains) {
          if (typeof d === 'string' && Object.hasOwn(merged, d)) {
            delete merged[d];
          }
        }
      }
    } catch {
      // ignore storage read error before merge
    }
    state.domainRules = merged;
    await chrome.storage.local.set({ wpbDomainRules: merged });
  }
  renderDomainRules();
}

export function clearDomainRuleInputs(rule = null) {
  const clearIfMatch = (id, expected) => {
    const el = $(id);
    if (!el) return;
    if (!rule || el.value === (expected || '')) el.value = '';
  };
  clearIfMatch('opt-list-selector', rule?.listSelector);
  clearIfMatch('opt-content-selector', rule?.contentSelector);
  clearIfMatch('opt-exclude-selector', rule?.excludeSelector);
  clearIfMatch('opt-next-selector', rule?.nextSelector);
  clearIfMatch('opt-strip-regex', rule?.stripPatterns);

  const v2Map = [
    ['customUrlIncludeRegex', 'urlIncludeRegex', ''],
    ['customUrlExcludeRegex', 'urlExcludeRegex', ''],
    ['customTitleSelector', 'titleSelector', ''],
    ['customTitleExcludeSelector', 'titleExcludeSelector', ''],
    ['customTitleStripRegex', 'titleStripRegex', ''],
    ['customChapterOrder', 'chapterOrder', 'auto'],
    ['customBookTitleSelector', 'bookTitleSelector', ''],
    ['customAuthorSelector', 'authorSelector', ''],
    ['customCoverSelector', 'coverSelector', ''],
    ['customSynopsisSelector', 'synopsisSelector', ''],
    ['customChapterTitleSelector', 'chapterTitleSelector', '']
  ];
  for (const [optKey, ruleKey, emptyVal] of v2Map) {
    if (!rule || state.options[optKey] === (rule[ruleKey] || emptyVal)) {
      state.options[optKey] = emptyVal;
    }
  }
  if (!rule || (Array.isArray(rule.domSteps) && rule.domSteps.length > 0)) {
    state.options.customDomSteps = null;
  }
  if (!rule || rule.sameOriginApi) {
    state.options.customSameOriginApi = null;
  }
  if (!rule || rule.renderWithTab) {
    state.seriesRequiresTab = false;
  }
}

export function buildOptionsFromDomainRule(rule) {
  if (!rule || typeof rule !== 'object' || rule.enabled === false) {
    return { renderWithTab: false };
  }
  return {
    customListSelector: rule.listSelector || '',
    customUrlIncludeRegex: rule.urlIncludeRegex || '',
    customUrlExcludeRegex: rule.urlExcludeRegex || '',
    customTitleSelector: rule.titleSelector || '',
    customTitleExcludeSelector: rule.titleExcludeSelector || '',
    customTitleStripRegex: rule.titleStripRegex || '',
    customDomSteps: Array.isArray(rule.domSteps) && rule.domSteps.length > 0 ? rule.domSteps : null,
    customSameOriginApi:
      rule.sameOriginApi && typeof rule.sameOriginApi === 'object' ? rule.sameOriginApi : null,
    customChapterOrder: ALLOWED_ORDERS.has(rule.chapterOrder) ? rule.chapterOrder : 'auto',
    customBookTitleSelector: rule.bookTitleSelector || '',
    customAuthorSelector: rule.authorSelector || '',
    customCoverSelector: rule.coverSelector || '',
    customSynopsisSelector: rule.synopsisSelector || '',
    customChapterTitleSelector: rule.chapterTitleSelector || '',
    customContentSelector: rule.contentSelector || '',
    customExcludeSelector: rule.excludeSelector || '',
    customNextSelector: rule.nextSelector || '',
    customStripPatterns: rule.stripPatterns || '',
    renderWithTab: typeof rule.renderWithTab === 'boolean' ? rule.renderWithTab : false
  };
}

export function applyDomainRuleToInputs(domain) {
  if (!domain || FORBIDDEN_RULE_KEYS.has(domain) || !Object.hasOwn(state.domainRules || {}, domain)) {
    return false;
  }
  const rule = state.domainRules[domain];
  if (!rule) return false;
  if ($('opt-list-selector')) $('opt-list-selector').value = rule.listSelector || '';
  if ($('opt-content-selector')) $('opt-content-selector').value = rule.contentSelector || '';
  if ($('opt-exclude-selector')) $('opt-exclude-selector').value = rule.excludeSelector || '';
  if ($('opt-next-selector')) $('opt-next-selector').value = rule.nextSelector || '';
  if ($('opt-strip-regex')) $('opt-strip-regex').value = rule.stripPatterns || '';

  state.options.customUrlIncludeRegex = rule.urlIncludeRegex || '';
  state.options.customUrlExcludeRegex = rule.urlExcludeRegex || '';
  state.options.customTitleSelector = rule.titleSelector || '';
  state.options.customTitleExcludeSelector = rule.titleExcludeSelector || '';
  state.options.customTitleStripRegex = rule.titleStripRegex || '';
  state.options.customDomSteps = Array.isArray(rule.domSteps) && rule.domSteps.length > 0 ? rule.domSteps : null;
  state.options.customSameOriginApi =
    rule.sameOriginApi && typeof rule.sameOriginApi === 'object' ? rule.sameOriginApi : null;
  state.options.customChapterOrder = ALLOWED_ORDERS.has(rule.chapterOrder) ? rule.chapterOrder : 'auto';
  state.options.customBookTitleSelector = rule.bookTitleSelector || '';
  state.options.customAuthorSelector = rule.authorSelector || '';
  state.options.customCoverSelector = rule.coverSelector || '';
  state.options.customSynopsisSelector = rule.synopsisSelector || '';
  state.options.customChapterTitleSelector = rule.chapterTitleSelector || '';

  if (typeof rule.renderWithTab === 'boolean') {
    state.seriesRequiresTab = rule.renderWithTab;
  }
  state.appliedRuleDomain = domain;
  readOptionsFromUi();
  renderActiveDomainRuleBar();
  return true;
}

export function applyDomainRuleForUrl(rawUrl) {
  const domain = normalizeRuleDomain(rawUrl);
  if (!domain || FORBIDDEN_RULE_KEYS.has(domain)) {
    renderActiveDomainRuleBar();
    return false;
  }
  if (state.appliedRuleDomain && state.appliedRuleDomain !== domain) {
    const prev = Object.hasOwn(state.domainRules || {}, state.appliedRuleDomain)
      ? state.domainRules[state.appliedRuleDomain]
      : null;
    if (prev) clearDomainRuleInputs(prev);
    state.appliedRuleDomain = '';
  }
  if (Object.hasOwn(state.domainRules || {}, domain)) {
    const rule = state.domainRules[domain];
    if (rule?.enabled === false) {
      appendLog(`[RULE] Regra salva para "${domain}" está pausada (ignorada nesta carga).`, 'info');
      renderActiveDomainRuleBar();
      return false;
    }
    applyDomainRuleToInputs(domain);
    appendLog(`[RULE] Regra salva aplicada automaticamente para "${domain}".`);
    return true;
  }
  renderActiveDomainRuleBar();
  return false;
}

export async function toggleDomainRuleEnabled(domain, { reloadCurrent = false } = {}) {
  if (!domain || !Object.hasOwn(state.domainRules || {}, domain)) return false;
  const current = state.domainRules[domain];
  const nextEnabled = current.enabled === false;
  const updated = { ...current, enabled: nextEnabled, updatedAt: new Date().toISOString() };
  state.domainRules[domain] = updated;

  const currentDomain = normalizeRuleDomain($('starting-url')?.value?.trim() || state.metadata?.startingUrl || '');
  if (!nextEnabled && state.appliedRuleDomain === domain) {
    clearDomainRuleInputs(current);
    state.appliedRuleDomain = '';
    readOptionsFromUi();
  } else if (nextEnabled && currentDomain === domain) {
    applyDomainRuleToInputs(domain);
  }

  await saveDomainRules();
  appendLog(`[RULE] Regra de "${domain}" ${nextEnabled ? 'reativada' : 'pausada'}.`, 'info');
  showBanner(t(nextEnabled ? 'msgDomainRuleEnabled' : 'msgDomainRulePaused', { domain }), 'info');
  if (reloadCurrent && currentDomain === domain && uiHooks.onReloadCurrentSeries) {
    await uiHooks.onReloadCurrentSeries();
  }
  return true;
}

export async function deleteDomainRule(domain, { withConfirm = false } = {}) {
  if (!domain || !Object.hasOwn(state.domainRules || {}, domain)) return false;
  const rule = state.domainRules[domain];

  const performDelete = async () => {
    if (state.appliedRuleDomain === domain) {
      clearDomainRuleInputs(rule);
      state.appliedRuleDomain = '';
      readOptionsFromUi();
    }
    if (Object.hasOwn(state.domainRules, domain)) {
      delete state.domainRules[domain];
    }
    await saveDomainRules({ deletedDomains: [domain] });
    appendLog(`[RULE] Regra removida para "${domain}".`, 'info');
    showBanner(t('msgDomainRuleDeleted', { domain }), 'info');
  };

  if (withConfirm) {
    openConfirmModal({
      title: t('modalDeleteDomainRuleTitle'),
      desc: t('modalDeleteDomainRuleDesc', { domain }),
      confirmLabel: t('btnConfirmDeleteDomainRule'),
      onConfirm: () => {
        performDelete();
      }
    });
    return true;
  }

  await performDelete();
  return true;
}

export async function upsertDomainRule(rawRule, { applyToCurrent = false } = {}) {
  const rawDomain = String(rawRule?.domain || '').trim();
  const normalized = sanitizeDomainRules({ [rawDomain]: rawRule });
  const domain = Object.keys(normalized)[0];
  if (!domain || FORBIDDEN_RULE_KEYS.has(domain)) return null;

  const saved = { ...normalized[domain], updatedAt: new Date().toISOString() };
  state.domainRules[domain] = saved;

  const currentDomain = normalizeRuleDomain($('starting-url')?.value?.trim() || state.metadata?.startingUrl || '');
  if ((applyToCurrent === 'force' || (applyToCurrent && currentDomain === domain)) && saved.enabled !== false) {
    applyDomainRuleToInputs(domain);
  } else if (currentDomain === domain && saved.enabled === false && state.appliedRuleDomain === domain) {
    clearDomainRuleInputs(saved);
    state.appliedRuleDomain = '';
    readOptionsFromUi();
  }

  await saveDomainRules();
  return saved;
}

function formatRuleSourceLabel(source) {
  if (source === 'ai') return t('ruleSourceAi');
  if (source === 'imported') return t('ruleSourceImported');
  return t('ruleSourceManual');
}

export function renderActiveDomainRuleBar() {
  const bar = $('active-domain-rule-bar');
  if (!bar) return;

  const rawUrl = ($('starting-url')?.value || state.metadata?.startingUrl || '').trim();
  const domain = normalizeRuleDomain(rawUrl);
  if (!domain || !Object.hasOwn(state.domainRules || {}, domain)) {
    bar.classList.add('hidden');
    bar.replaceChildren();
    return;
  }

  const rule = state.domainRules[domain];
  const isEnabled = rule.enabled !== false;
  const hasNativeParser = Boolean(state.activeParser?.id && state.activeParser.id !== 'generic-html');

  const infoCol = document.createElement('div');
  infoCol.className = 'active-rule-info';

  const statusPill = document.createElement('span');
  statusPill.className = `pill ${isEnabled ? 'active-rule-pill' : 'warn'}`;
  statusPill.textContent = isEnabled ? t('activeRuleStatusActive') : t('activeRuleStatusPaused');

  const domainEl = document.createElement('strong');
  domainEl.className = 'active-rule-domain';
  domainEl.textContent = domain;

  const sourcePill = document.createElement('span');
  sourcePill.className = 'pill muted';
  sourcePill.textContent = formatRuleSourceLabel(rule.source);

  infoCol.append(statusPill, domainEl, sourcePill);

  if (hasNativeParser && isEnabled) {
    const conflictPill = document.createElement('span');
    conflictPill.className = 'pill warn';
    conflictPill.textContent = t('activeRuleNativeConflictBadge', { parser: state.activeParser.name });
    infoCol.appendChild(conflictPill);
  }

  const selectorSummary = [rule.listSelector, rule.contentSelector, rule.titleExcludeSelector]
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
  if (selectorSummary) {
    const summaryEl = document.createElement('span');
    summaryEl.className = 'muted sm active-rule-selectors';
    summaryEl.textContent = selectorSummary.length > 72 ? `${selectorSummary.slice(0, 72)}...` : selectorSummary;
    infoCol.appendChild(summaryEl);
  }
  if (rule.resolvedSummary) {
    const noteEl = document.createElement('p');
    noteEl.className = 'rule-note-line';
    noteEl.textContent = `${t('aiSummaryLabel')}: ${rule.resolvedSummary}`;
    infoCol.appendChild(noteEl);
  }
  if (rule.unresolvedNotes) {
    const warnEl = document.createElement('p');
    warnEl.className = 'rule-note-line';
    warnEl.textContent = `${t('aiNotesLabel')}: ${rule.unresolvedNotes}`;
    infoCol.appendChild(warnEl);
  }

  const actionsCol = document.createElement('div');
  actionsCol.className = 'active-rule-actions';

  const btnEdit = document.createElement('button');
  btnEdit.type = 'button';
  btnEdit.id = 'btn-active-rule-edit';
  btnEdit.className = 'btn ghost sm';
  btnEdit.textContent = t('btnRuleEdit');
  btnEdit.addEventListener('click', () => {
    uiHooks.onOpenManager?.({ editDomain: domain });
  });

  const btnToggle = document.createElement('button');
  btnToggle.type = 'button';
  btnToggle.id = 'btn-active-rule-toggle';
  btnToggle.className = 'btn ghost sm';
  btnToggle.textContent = isEnabled ? t('btnRulePause') : t('btnRuleActivate');
  btnToggle.addEventListener('click', () => {
    toggleDomainRuleEnabled(domain, { reloadCurrent: Boolean(state.metadata?.startingUrl) });
  });

  const btnDel = document.createElement('button');
  btnDel.type = 'button';
  btnDel.id = 'btn-active-rule-delete';
  btnDel.className = 'btn ghost sm';
  btnDel.textContent = t('btnRuleDelete');
  btnDel.addEventListener('click', () => {
    deleteDomainRule(domain, { withConfirm: true });
  });

  actionsCol.append(btnEdit, btnToggle, btnDel);
  bar.replaceChildren(infoCol, actionsCol);
  bar.classList.remove('hidden');
}

export function renderDomainRules() {
  const container = $('domain-rules-list');
  if (container) {
    const entries = Object.values(state.domainRules || {})
      .filter((entry) => entry && typeof entry.domain === 'string')
      .sort((a, b) => String(a.domain || '').localeCompare(String(b.domain || '')));
    if (entries.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'muted sm';
      empty.textContent = t('domainRulesEmpty');
      container.replaceChildren(empty);
    } else {
      const frag = document.createDocumentFragment();
      for (const rule of entries) {
        const isEnabled = rule.enabled !== false;
        const chip = document.createElement('div');
        chip.className = `domain-rule-chip${isEnabled ? '' : ' is-paused'}`;
        const label = document.createElement('span');
        label.textContent = rule.domain;
        label.title = [
          rule.listSelector ? `list: ${rule.listSelector}` : '',
          rule.urlExcludeRegex ? `excludeUrl: ${rule.urlExcludeRegex}` : '',
          rule.titleExcludeSelector ? `excludeTitle: ${rule.titleExcludeSelector}` : '',
          rule.titleStripRegex ? `titleStrip: ${rule.titleStripRegex}` : '',
          Array.isArray(rule.domSteps) && rule.domSteps.length > 0 ? `domSteps: ${rule.domSteps.length}` : '',
          rule.sameOriginApi?.endpoint ? `api: ${rule.sameOriginApi.endpoint}` : '',
          rule.contentSelector ? `content: ${rule.contentSelector}` : '',
          rule.excludeSelector ? `exclude: ${rule.excludeSelector}` : ''
        ]
          .filter(Boolean)
          .join(' | ');

        const sourceBadge = document.createElement('span');
        sourceBadge.className = 'pill muted';
        sourceBadge.textContent = formatRuleSourceLabel(rule.source);

        chip.append(label, sourceBadge);
        if (!isEnabled) {
          const pausedBadge = document.createElement('span');
          pausedBadge.className = 'pill warn';
          pausedBadge.textContent = t('activeRuleStatusPaused');
          chip.appendChild(pausedBadge);
        }

        const btnEdit = document.createElement('button');
        btnEdit.type = 'button';
        btnEdit.className = 'btn ghost sm';
        btnEdit.textContent = t('btnRuleEdit');
        btnEdit.addEventListener('click', () => {
          uiHooks.onOpenManager?.({ editDomain: rule.domain });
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
        btnToggle.addEventListener('click', () => {
          toggleDomainRuleEnabled(rule.domain);
        });

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn ghost sm';
        btnDel.textContent = t('btnRuleDelete');
        btnDel.addEventListener('click', () => {
          deleteDomainRule(rule.domain, { withConfirm: true });
        });

        chip.append(btnEdit, btnApply, btnToggle, btnDel);
        frag.appendChild(chip);
      }
      container.replaceChildren(frag);
    }
  }
  renderActiveDomainRuleBar();
  uiHooks.onRulesChanged?.();
}

export async function handleSaveDomainRule({
  source = 'manual',
  skipConflictCheck = false,
  resolvedSummary = '',
  unresolvedNotes = '',
  onSaved = null
} = {}) {
  readOptionsFromUi();
  const domain = normalizeRuleDomain($('starting-url')?.value?.trim() || state.metadata.startingUrl);
  const existing = domain && Object.hasOwn(state.domainRules || {}, domain) ? state.domainRules[domain] : null;
  const resolvedSource = ALLOWED_RULE_SOURCES.has(source) ? source : existing?.source || 'manual';

  const ruleCandidate = {
    domain,
    enabled: true,
    source: resolvedSource,
    listSelector: state.options.customListSelector,
    urlIncludeRegex: state.options.customUrlIncludeRegex || '',
    urlExcludeRegex: state.options.customUrlExcludeRegex || '',
    titleSelector: state.options.customTitleSelector || '',
    titleExcludeSelector: state.options.customTitleExcludeSelector || '',
    titleStripRegex: state.options.customTitleStripRegex || '',
    ...(Array.isArray(state.options.customDomSteps) && state.options.customDomSteps.length > 0
      ? { domSteps: state.options.customDomSteps }
      : {}),
    ...(state.options.customSameOriginApi && typeof state.options.customSameOriginApi === 'object'
      ? { sameOriginApi: state.options.customSameOriginApi }
      : {}),
    chapterOrder: ALLOWED_ORDERS.has(state.options.customChapterOrder) ? state.options.customChapterOrder : 'auto',
    bookTitleSelector: state.options.customBookTitleSelector || '',
    authorSelector: state.options.customAuthorSelector || '',
    coverSelector: state.options.customCoverSelector || '',
    synopsisSelector: state.options.customSynopsisSelector || '',
    chapterTitleSelector: state.options.customChapterTitleSelector || '',
    contentSelector: state.options.customContentSelector,
    excludeSelector: state.options.customExcludeSelector,
    nextSelector: state.options.customNextSelector,
    stripPatterns: state.options.customStripPatterns,
    ...(typeof resolvedSummary === 'string' && resolvedSummary.trim()
      ? { resolvedSummary: resolvedSummary.trim().slice(0, 240) }
      : existing?.resolvedSummary
        ? { resolvedSummary: existing.resolvedSummary }
        : {}),
    ...(typeof unresolvedNotes === 'string' && unresolvedNotes.trim()
      ? { unresolvedNotes: unresolvedNotes.trim().slice(0, 240) }
      : existing?.unresolvedNotes
        ? { unresolvedNotes: existing.unresolvedNotes }
        : {}),
    renderWithTab: Boolean(state.options.renderWithTab || state.seriesRequiresTab),
    updatedAt: new Date().toISOString()
  };

  if (!domain || FORBIDDEN_RULE_KEYS.has(domain) || !hasAnyRuleField(ruleCandidate)) {
    showBanner(t('msgDomainRuleNoUrl'), 'error');
    return false;
  }

  const commitRule = async () => {
    state.domainRules[domain] = ruleCandidate;
    state.appliedRuleDomain = domain;
    await saveDomainRules();
    appendLog(`[RULE] Regra de seletores salva para "${domain}" (${resolvedSource}).`);
    showBanner(t('msgDomainRuleSaved', { domain }), 'success');
    await onSaved?.();
  };

  const hasNativeParser = Boolean(state.activeParser?.id && state.activeParser.id !== 'generic-html');
  if (!skipConflictCheck && hasNativeParser && (ruleCandidate.listSelector || ruleCandidate.nextSelector)) {
    openConfirmModal({
      title: t('modalRuleConflictTitle'),
      desc: t('modalRuleConflictDesc', { domain, parser: state.activeParser.name }),
      confirmLabel: t('btnConfirmRuleConflict'),
      onConfirm: () => {
        commitRule();
      }
    });
    return false;
  }

  await commitRule();
  return true;
}
