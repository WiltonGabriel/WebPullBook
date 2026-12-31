import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mountRealWorkspaceBody, registerWorkspaceTestHooks } from '../helpers/workspace-env.js';
import { DEFAULT_OPTIONS, state } from '../../src/workspace/state.js';
import {
  computeAspectCropRect,
  computeCoverExportOffset,
  computeCoverImageCenter,
  resizeCropFromCorner
} from '../../src/workspace/book/cover-editor.js';
import { sanitizeCoverPreviewUrl } from '../../src/workspace/settings/options-storage.js';
import {
  CHAPTER_TABLE_BATCH_SIZE,
  assignChapterVolume,
  deleteChapterAtIndex,
  handleRemoveUncheckedChapters,
  handleUndoRemoveChapters,
  loadMoreChapterRows,
  renderAllChapterViews,
  renderChaptersTable,
  syncChapterSelectionViews,
  updateChapterRowsInTable
} from '../../src/workspace/book/chapters-ui.js';
import { wireVolumeAndUrlModalEvents } from '../../src/workspace/book/volume-modals.js';
import { injectWebPullBookPicker } from '../../src/workspace/tabs/tab-picker.js';
import { applyI18nToDom } from '../../src/workspace/i18n.js';
import { initConfirmModal } from '../../src/workspace/ui/logger.js';
import { applyStaticIcons } from '../../src/workspace/icons.js';

registerWorkspaceTestHooks(beforeEach, afterEach);

test('sanitizeCoverPreviewUrl allows safe HTTP/HTTPS and raster data URIs while blocking XSS vectors', () => {
  assert.equal(sanitizeCoverPreviewUrl('https://cdn.example.org/cover.jpg'), 'https://cdn.example.org/cover.jpg');
  assert.match(sanitizeCoverPreviewUrl('data:image/png;base64,iVBORw0KGgo='), /^data:image\/png;base64,/);
  assert.equal(sanitizeCoverPreviewUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeCoverPreviewUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeCoverPreviewUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
});

test('Cover editor crop handle resizing keeps canvas image center fixed and computes accurate export offsets', () => {
  const cw = 440;
  const ch = 440;
  const offsetX = 14;
  const offsetY = -18;
  const rotDims = { w: 800, h: 1200 };
  const startCrop = computeAspectCropRect(cw, ch, 2 / 3, 24);
  const centerBefore = computeCoverImageCenter(cw, ch, offsetX, offsetY);

  for (const aspectKey of ['free', '2:3']) {
    for (const handle of ['nw', 'ne', 'sw', 'se']) {
      const targetPt = {
        x: handle.includes('w') ? startCrop.x + 30 : startCrop.x + startCrop.w - 30,
        y: handle.includes('n') ? startCrop.y + 40 : startCrop.y + startCrop.h - 40
      };
      const nextCrop = resizeCropFromCorner(handle, targetPt, startCrop, cw, ch, aspectKey, rotDims);
      const centerAfter = computeCoverImageCenter(cw, ch, offsetX, offsetY);
      assert.deepEqual(centerAfter, centerBefore);
      assert.ok(nextCrop.w >= 64 && nextCrop.h >= 64);
      if (aspectKey === '2:3') {
        assert.ok(Math.abs(nextCrop.w / nextCrop.h - 2 / 3) < 0.02);
      }

      const outScaleFactor = 2;
      const exportCenter = computeCoverExportOffset(centerAfter, nextCrop, outScaleFactor);
      assert.equal(exportCenter.x, (centerAfter.x - nextCrop.x) * outScaleFactor);
      assert.equal(exportCenter.y, (centerAfter.y - nextCrop.y) * outScaleFactor);
    }
  }
});

test('Chapters table uses Volume <select>, supports per-row delete, confirmed Remover desmarcados, and Undo restore', async () => {
  mountRealWorkspaceBody();
  initConfirmModal();
  state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt' };
  state.chapters = [
    { id: 'c1', index: 1, url: 'https://book.example/c1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true },
    { id: 'c2', index: 2, url: 'https://book.example/c2', displayTitle: 'Cap 2', volume: 'Volume 02', included: false },
    { id: 'c3', index: 3, url: 'https://book.example/c3', displayTitle: 'Cap 3', volume: 'Volume 01', included: true }
  ];
  renderAllChapterViews();

  const firstVolSelect = globalThis.document.querySelector('#chapters-tbody select.vol-inline-select');
  assert.ok(firstVolSelect, 'Volume control must render as <select>');
  assert.deepEqual(
    Array.from(firstVolSelect.options, (o) => o.value),
    ['Volume 01', 'Volume 02', '__new__']
  );

  assignChapterVolume(0, 'Volume 02');
  assert.equal(state.chapters[0].volume, 'Volume 02');

  deleteChapterAtIndex(1);
  assert.equal(state.chapters.length, 2);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), false);
  handleUndoRemoveChapters();
  assert.equal(state.chapters.length, 3);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), true);

  handleRemoveUncheckedChapters();
  const confirmModal = globalThis.document.getElementById('confirm-reset-modal');
  assert.equal(confirmModal.hasAttribute('open') || confirmModal.open, true);
  await globalThis.document.getElementById('btn-confirm-reset-all').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.chapters.length, 2);
  assert.equal(state.chapters.every((c) => c.included), true);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), false);

  handleUndoRemoveChapters();
  assert.equal(state.chapters.length, 3);
});

test('Edit URLs quick-add, manual line edits, and 1-step Undo work cleanly together', async () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  initConfirmModal();

  const editDialog = globalThis.document.getElementById('edit-urls-modal');
  const EventCtor = globalThis.document.defaultView.Event;
  editDialog.showModal = () => editDialog.setAttribute('open', '');
  editDialog.close = (val) => {
    editDialog.returnValue = val || '';
    editDialog.removeAttribute('open');
    editDialog.dispatchEvent(new EventCtor('close'));
  };

  wireVolumeAndUrlModalEvents();

  state.metadata.startingUrl = 'https://book.example/series/alpha';
  state.chapters = [
    { id: 'c1', index: 1, url: 'https://book.example/c1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true, status: 'pending', errorMsg: '' },
    { id: 'c2', index: 2, url: 'https://book.example/c2', displayTitle: 'Cap 2', volume: 'Volume 01', included: true, status: 'pending', errorMsg: '' }
  ];
  renderAllChapterViews();

  globalThis.document.getElementById('btn-edit-urls').click();
  assert.equal(editDialog.hasAttribute('open'), true);

  globalThis.document.getElementById('edit-urls-add-url').value = 'https://book.example/c3';
  globalThis.document.getElementById('edit-urls-add-title').value = 'Cap 3 (Extra)';
  globalThis.document.getElementById('btn-edit-urls-add-row').click();
  assert.match(globalThis.document.getElementById('edit-urls-textarea').value, /https:\/\/book\.example\/c3 \| Cap 3 \(Extra\) \| Volume 01/);

  editDialog.close('save');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.chapters.length, 3);
  assert.equal(state.chapters[2].displayTitle, 'Cap 3 (Extra)');

  globalThis.document.getElementById('btn-edit-urls').click();
  globalThis.document.getElementById('edit-urls-textarea').value = 'https://book.example/c1 | Cap 1 | Volume 01';
  editDialog.close('save');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.chapters.length, 1);
  assert.equal(globalThis.document.getElementById('chapters-undo-bar').classList.contains('hidden'), false);

  handleUndoRemoveChapters();
  assert.equal(state.chapters.length, 3);
});

test('Chapters toolbar buttons all render minimalist SVG icons preserved on dynamic updates and visual picker P shortcut toggles pause', () => {
  mountRealWorkspaceBody();
  applyStaticIcons(globalThis.document);

  const menuButtons = Array.from(globalThis.document.querySelectorAll('#chapters-actions-menu .actions-menu-popover button'));
  assert.equal(menuButtons.length, 6);
  for (const btn of menuButtons) {
    assert.ok(btn.querySelector('svg.wpb-icon'), `Expected SVG icon inside menu button #${btn.id}`);
  }

  state.chapters = [
    { id: 'c1', index: 1, url: 'https://book.example/1', displayTitle: 'Cap 1', volume: 'Volume 01', included: true, status: 'pending', errorMsg: '' },
    { id: 'c2', index: 2, url: 'https://book.example/2', displayTitle: 'Cap 2', volume: 'Volume 01', included: false, status: 'pending', errorMsg: '' }
  ];
  renderAllChapterViews();
  const removeBtn = globalThis.document.getElementById('btn-remove-unchecked');
  assert.ok(removeBtn.querySelector('svg.wpb-icon'), 'SVG icon must survive dynamic Remover desmarcados count label');
  assert.match(removeBtn.textContent, /1/);

  const doc = globalThis.document;
  globalThis.window = doc.defaultView;
  doc.body.innerHTML = `
    <input id="site-search" type="text">
    <a href="https://example.com/book/ch-1">Cap 1</a>
  `;
  globalThis.chrome = { runtime: { sendMessage: async () => {} } };
  const uiStrings = {
    liveFound: '{count} capítulo(s) destacado(s)',
    confirm: 'Concluir ({count})',
    done: 'Concluir',
    refine: 'Refinar (2º cap.)',
    scopeUp: '+ Escopo',
    scopeDown: '− Escopo',
    secondHint: 'Agora clique no 2º capítulo.',
    noHrefHint: '{count} item(ns) sem link direto.',
    backToApp: 'Colar 1º cap. no WebPullBook',
    pause: 'Pausar seleção',
    resume: 'Retomar seleção',
    pausedHint: 'Seleção pausada — feche anúncios e clique em Retomar seleção.',
    notChapterHint: 'Esse elemento não é um link de capítulo.',
    singleSelected: 'Selecionado: {selector}'
  };
  const KeyEv = doc.defaultView.KeyboardEvent;
  injectWebPullBookPicker('req_key', 'Clique', 'Cancelar', 'list', uiStrings);
  const hud = doc.getElementById('wpb-picker-hud');
  const findPause = () =>
    Array.from(hud.querySelectorAll('button')).find(
      (b) => b.textContent === 'Pausar seleção' || b.textContent === 'Retomar seleção'
    );

  assert.equal(findPause().textContent, 'Pausar seleção');
  const searchEl = doc.getElementById('site-search');
  searchEl.focus();
  doc.dispatchEvent(new KeyEv('keydown', { key: 'p', bubbles: true, cancelable: true }));
  assert.equal(findPause().textContent, 'Pausar seleção');

  searchEl.blur();
  doc.dispatchEvent(new KeyEv('keydown', { key: 'p', bubbles: true, cancelable: true }));
  assert.equal(findPause().textContent, 'Retomar seleção');
  doc.dispatchEvent(new KeyEv('keydown', { key: 'P', bubbles: true, cancelable: true }));
  assert.equal(findPause().textContent, 'Pausar seleção');
});

test('windowed chapter table renders 150 rows with lazy volume selects, syncs selection in-place, and loads all 1,000 rows on demand', () => {
  mountRealWorkspaceBody();
  applyI18nToDom('pt');
  state.options = { ...DEFAULT_OPTIONS, uiLang: 'pt' };

  const manyChapters = [];
  for (let i = 0; i < 1000; i++) {
    manyChapters.push({
      id: `ch_${i + 1}`,
      index: i + 1,
      url: `https://book.example/c/${i + 1}`,
      displayTitle: `Capítulo ${i + 1}`,
      volume: `Volume ${String(Math.floor(i / 100) + 1).padStart(2, '0')}`,
      included: true,
      status: 'pending',
      errorMsg: ''
    });
  }
  state.chapters = manyChapters;

  const t0 = performance.now();
  renderChaptersTable();
  const elapsedMs = performance.now() - t0;
  assert.equal(globalThis.document.querySelectorAll('#chapters-tbody tr.chap-row').length, CHAPTER_TABLE_BATCH_SIZE);
  assert.ok(globalThis.document.querySelector('#chapters-tbody tr.chap-load-more-row'));
  assert.ok(elapsedMs < 1500, `Expected windowed render to complete quickly, took ${elapsedMs.toFixed(1)}ms`);

  const tbody = globalThis.document.getElementById('chapters-tbody');
  const row0Before = tbody.children[0];

  // Lazy <select> starts with 1 option and hydrates all 10 volumes + __new__ on focusin
  const firstVolSel = row0Before.querySelector('select.vol-inline-select');
  assert.equal(firstVolSel.dataset.lazyVols, '1');
  assert.equal(firstVolSel.options.length, 1);
  const EventCtor = globalThis.document.defaultView.Event;
  firstVolSel.dispatchEvent(new EventCtor('focusin', { bubbles: true }));
  assert.equal(firstVolSel.dataset.lazyVols, undefined);
  assert.equal(firstVolSel.options.length, 11);

  // In-place selection sync updates DOM without recreating rows
  state.chapters[0].included = false;
  syncChapterSelectionViews();
  assert.equal(tbody.children[0], row0Before);
  assert.equal(row0Before.classList.contains('selected-row'), false);
  assert.equal(row0Before.querySelector('.col-check input[type="checkbox"]').checked, false);

  // Expand remaining rows and test in-place status update at index 500
  loadMoreChapterRows(Infinity);
  assert.equal(globalThis.document.querySelectorAll('#chapters-tbody tr.chap-row').length, 1000);
  assert.equal(globalThis.document.querySelector('#chapters-tbody tr.chap-load-more-row'), null);

  const row500Before = tbody.children[500];
  state.chapters[0].status = 'downloading';
  updateChapterRowsInTable([state.chapters[0]]);
  assert.equal(tbody.children[0], row0Before);
  assert.match(row0Before.querySelector('.status-pill').textContent, /Baixando/i);

  state.chapters[0].status = 'error';
  state.chapters[0].errorMsg = 'HTTP 503';
  state.chapters[500].status = 'ok';
  state.chapters[500].warnings = [{ message: 'Imagem falhou', logId: 'log-1' }];
  updateChapterRowsInTable([state.chapters[0], state.chapters[500]]);

  assert.equal(tbody.children[0], row0Before);
  assert.equal(tbody.children[500], row500Before);
  assert.ok(row0Before.querySelector('.chap-issue-btn.error'));
  assert.ok(row500Before.querySelector('.chap-issue-btn.warn'));
  assert.equal(globalThis.document.getElementById('btn-retry-failed').classList.contains('hidden'), false);
});
