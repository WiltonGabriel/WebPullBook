import { buildOutputPath } from '../../core/parser-engine.js';
import { state, t } from '../state.js';
import { appendLog, showBanner, showToast } from '../ui/logger.js';
import { saveOptions } from '../settings/options-storage.js';
import {
  checkCustomDirStatus,
  clearSavedDirectoryHandle,
  isDirectAnchorDownloadOnly,
  loadSavedDirectoryHandle,
  persistDirectoryHandle,
  updatePathPreview,
  updateSaveLocationUi
} from './directory-handle.js';

export function formatOutputFilename({ baseFilename, title, author, volumeLabel, suffix, extension = 'epub' }) {
  return buildOutputPath({
    baseFilename,
    title,
    author: author || t('authorUnknownPlaceholder'),
    volumeLabel,
    suffix,
    extension,
    language: state.metadata.language,
    options: state.options
  });
}

async function resolveUniqueFileNameInDir(dirHandle, filename) {
  const dotIdx = filename.lastIndexOf('.');
  const stem = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
  const ext = dotIdx > 0 ? filename.slice(dotIdx) : '';

  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = attempt === 0 ? filename : `${stem} (${attempt})${ext}`;
    try {
      await dirHandle.getFileHandle(candidate, { create: false });
    } catch (err) {
      if (err?.name === 'NotFoundError') {
        return candidate;
      }
      return filename;
    }
  }
  return `${stem} (${Date.now()})${ext}`;
}

export async function writeBlobToDirectoryHandle(rootHandle, relativePath, blob) {
  const parts = String(relativePath || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.some((seg) => seg === '.' || seg === '..' || /[/\\\x00]/.test(seg))) {
    throw new Error(`Invalid relative output path: ${relativePath}`);
  }
  const rawName = parts.pop() || 'webpullbook-ebook.epub';
  let dir = rootHandle;
  for (const seg of parts) {
    dir = await dir.getDirectoryHandle(seg, { create: true });
  }
  const uniqueName = await resolveUniqueFileNameInDir(dir, rawName);
  const fileHandle = await dir.getFileHandle(uniqueName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (err) {
    await writable.abort?.().catch(() => {});
    throw err;
  }
  return parts.length > 0 ? `${parts.join('/')}/${uniqueName}` : uniqueName;
}

export async function ensureCustomDirWritable() {
  if (state.options.saveTargetMode !== 'custom-dir') {
    return null;
  }
  if (!state.customDirHandle) {
    state.customDirHandle = await loadSavedDirectoryHandle();
  }
  if (!state.customDirHandle) {
    await checkCustomDirStatus();
    updateSaveLocationUi();
    return null;
  }
  try {
    let perm = await checkCustomDirStatus();
    if (perm !== 'granted' && typeof state.customDirHandle.requestPermission === 'function') {
      perm = await state.customDirHandle.requestPermission({ mode: 'readwrite' });
      state.customDirPermission = perm;
    }
    updateSaveLocationUi();
    if (perm === 'granted') {
      return state.customDirHandle;
    }
  } catch (err) {
    appendLog(`Permissão de pasta local falhou: ${err.message}`, 'warn');
  }
  const folderLabel = state.customDirHandle?.name || state.options.customDirName || 'WebPullBook';
  appendLog(t('msgCustomFolderFallback', { name: folderLabel }), 'warn');
  showBanner(t('msgCustomFolderFallback', { name: folderLabel }), 'info');
  return null;
}

export async function printHtmlBlobAsPdf(blob, suggestedTitle = 'WebPullBook') {
  const blobUrl = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  Object.assign(iframe.style, {
    position: 'fixed',
    width: '0',
    height: '0',
    border: '0',
    visibility: 'hidden',
    pointerEvents: 'none'
  });
  iframe.setAttribute('aria-hidden', 'true');

  const mount = document.body || document.documentElement;
  const prevTitle = document.title;
  const cleanTitle = String(suggestedTitle || 'WebPullBook').trim() || 'WebPullBook';

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out preparing PDF print view')), 10000);
      iframe.addEventListener(
        'load',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      iframe.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('Failed to load printable document'));
        },
        { once: true }
      );
      iframe.src = blobUrl;
      mount?.appendChild(iframe);
    });

    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (frameDoc) {
      const imgs = Array.from(frameDoc.querySelectorAll('img')).slice(0, 60);
      if (imgs.length > 0) {
        let decodeTimer = null;
        await Promise.race([
          Promise.allSettled(imgs.map((img) => img.decode?.().catch(() => {}))),
          new Promise((r) => {
            decodeTimer = setTimeout(r, 2000);
          })
        ]).finally(() => {
          if (decodeTimer) clearTimeout(decodeTimer);
        });
      }
    }

    document.title = cleanTitle;
    if (frameDoc) frameDoc.title = cleanTitle;

    await new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        frameWin?.removeEventListener?.('afterprint', done);
        globalThis.window?.removeEventListener?.('afterprint', done);
        clearTimeout(fallbackTimer);
        resolve();
      };
      const fallbackTimer = setTimeout(done, 1500);
      frameWin?.addEventListener?.('afterprint', done, { once: true });
      globalThis.window?.addEventListener?.('afterprint', done, { once: true });
      frameWin?.focus?.();
      if (typeof frameWin?.print === 'function') {
        frameWin.print();
      } else {
        done();
      }
    });
  } finally {
    document.title = prevTitle;
    iframe.remove();
    const revokeTimer = setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    revokeTimer.unref?.();
  }
}

export async function saveBookOutput(
  blob,
  relativePath,
  activeDirHandle = null,
  { deliveryMode = 'download' } = {}
) {
  if (deliveryMode === 'print') {
    const stem =
      String(relativePath || '')
        .split('/')
        .pop()
        ?.replace(/\.pdf$/i, '') || 'WebPullBook';
    await printHtmlBlobAsPdf(blob, stem);
    return `PDF (${stem}.pdf)`;
  }
  if (activeDirHandle) {
    try {
      const writtenPath = await writeBlobToDirectoryHandle(activeDirHandle, relativePath, blob);
      return `${activeDirHandle.name}/${writtenPath}`;
    } catch (err) {
      appendLog(`Falha ao gravar na pasta personalizada (${err.message}); usando Downloads.`, 'warn');
    }
  }
  await downloadBlobToChrome(blob, relativePath);
  if (isDirectAnchorDownloadOnly()) {
    const flatName = String(relativePath || '').split('/').pop() || 'webpullbook-ebook.epub';
    return `Downloads/${flatName}`;
  }
  return `Downloads/${relativePath}`;
}

export async function handlePickSaveFolder() {
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
    showToast(t('saveTargetUnsupported'), 'info');
    showBanner(t('saveTargetUnsupported'), 'info');
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({
      id: 'webpullbook-output',
      mode: 'readwrite'
    });
    state.customDirHandle = handle;
    state.customDirPermission = 'granted';
    state.options.saveTargetMode = 'custom-dir';
    state.options.customDirName = handle.name;
    await persistDirectoryHandle(handle);
    await saveOptions();
    updateSaveLocationUi();
    updatePathPreview();
    showBanner(t('msgCustomFolderSaved', { name: handle.name }), 'success');
  } catch (err) {
    if (err?.name !== 'AbortError') {
      showBanner(err.message, 'error');
    }
  }
}

export async function handleUseDownloadsFolder() {
  state.options.saveTargetMode = 'downloads';
  state.options.customDirName = '';
  await clearSavedDirectoryHandle();
  await saveOptions();
  updateSaveLocationUi();
  updatePathPreview();
  showBanner(t('msgCustomFolderCleared'), 'info');
}

async function triggerAnchorDownload(url, filename, revokeNow) {
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = String(filename || '').split('/').pop() || 'webpullbook-ebook.epub';
    a.rel = 'noopener';
    a.style.display = 'none';
    const mount = document.body || document.documentElement;
    mount?.appendChild(a);
    a.click();
    a.remove();
    // Brief yield keeps sequential multi-volume <a download> triggers from colliding on mobile browsers
    await new Promise((resolve) => setTimeout(resolve, 250));
  } finally {
    const revokeTimer = setTimeout(revokeNow, 60000);
    revokeTimer.unref?.();
  }
}

export async function downloadBlobToChrome(blob, filename) {
  const url = URL.createObjectURL(blob);
  const saveAs = !state.options.noSaveAs;
  let revokeTimer = null;
  let revoked = false;
  const revokeNow = () => {
    if (revoked) return;
    revoked = true;
    if (revokeTimer) clearTimeout(revokeTimer);
    URL.revokeObjectURL(url);
  };

  if (chrome?.downloads?.download && !isDirectAnchorDownloadOnly()) {
    let downloadId = null;
    const downloadStartMs = Date.now();
    try {
      const startPromise = Promise.resolve(
        chrome.downloads.download({
          url,
          filename,
          saveAs,
          conflictAction: 'uniquify'
        })
      );
      if (saveAs) {
        downloadId = await startPromise;
      } else {
        let startTimer = null;
        downloadId = await Promise.race([
          startPromise,
          new Promise((_, reject) => {
            startTimer = setTimeout(() => reject(new Error('downloads.download start timed out')), 15000);
            startTimer.unref?.();
          })
        ]).finally(() => {
          if (startTimer) clearTimeout(startTimer);
        });
      }
    } catch (err) {
      if (/cancel/i.test(err?.message || '')) {
        revokeNow();
        throw err;
      }
      appendLog(`[DL] chrome.downloads.download falhou (${err?.message || err}); usando fallback de link direto.`, 'warn');
      if (!saveAs) {
        state.lastDownloadBrowserPrompted = true;
      }
      // Fall back to DOM anchor download when chrome.downloads is unsupported or stalls (e.g. Firefox for Android)
      await triggerAnchorDownload(url, filename, revokeNow);
      return;
    }

    if (!saveAs && Date.now() - downloadStartMs >= 1800) {
      state.lastDownloadBrowserPrompted = true;
      appendLog('[DL] O navegador pode ter exibido "Salvar como" devido à configuração global de downloads.', 'debug');
    }

    await new Promise((resolve) => {
      let done = false;
      const safetyCeilingMs = saveAs ? 10 * 60 * 1000 : 120 * 1000;
      const awaitLimitMs = saveAs ? 10 * 60 * 1000 : 10000;

      const cleanupListener = () => {
        chrome.downloads.onChanged?.removeListener?.(listener);
      };

      const finish = (completed = false) => {
        if (completed && !saveAs && Date.now() - downloadStartMs >= 1800 && !state.lastDownloadBrowserPrompted) {
          state.lastDownloadBrowserPrompted = true;
          appendLog('[DL] O navegador pode ter exibido "Salvar como" devido à configuração global de downloads.', 'debug');
        }
        if (!done) {
          done = true;
          clearTimeout(awaitTimer);
          resolve();
        }
        if (completed) {
          cleanupListener();
          clearTimeout(safetyTimer);
          revokeTimer = setTimeout(revokeNow, 1000);
          revokeTimer.unref?.();
        }
      };

      const listener = (delta) => {
        if (
          delta.id === downloadId &&
          delta.state &&
          (delta.state.current === 'complete' || delta.state.current === 'interrupted')
        ) {
          finish(true);
        }
      };

      chrome.downloads.onChanged?.addListener?.(listener);

      // Safety ceiling avoids dangling listeners/object URLs if the browser misses onChanged
      const safetyTimer = setTimeout(() => {
        cleanupListener();
        revokeNow();
        finish(false);
      }, safetyCeilingMs);
      safetyTimer.unref?.();

      const awaitTimer = setTimeout(() => {
        finish(false);
      }, awaitLimitMs);
      awaitTimer.unref?.();

      if (chrome.downloads.search) {
        chrome.downloads
          .search({ id: downloadId })
          .then((items) => {
            if (items?.[0]?.state === 'complete' || items?.[0]?.state === 'interrupted') {
              finish(true);
            }
          })
          .catch(() => {});
      }
    });
    return;
  }

  await triggerAnchorDownload(url, filename, revokeNow);
}
