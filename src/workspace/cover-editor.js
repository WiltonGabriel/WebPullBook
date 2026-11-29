import { fetchImageBytes } from '../core/image-processor.js';
import { $, state, t } from './state.js';
import { appendLog, showBanner } from './logger.js';
import { readMetadataFromUi, sanitizeCoverPreviewUrl, updateCoverPreview } from './options-storage.js';
import { renderBatchQueueBar, saveActiveBookToQueue } from './batch-queue-ui.js';

export const MIN_COVER_ZOOM = 0.3;
export const MAX_COVER_ZOOM = 3.0;

export function clampCoverZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_COVER_ZOOM, Math.max(MIN_COVER_ZOOM, n));
}

export function getAspectRatioValue(aspectKey, rotatedImgW = 800, rotatedImgH = 1200) {
  switch (aspectKey) {
    case '2:3':
      return 2 / 3;
    case '1:1.6':
      return 1 / 1.6;
    case '1:1':
      return 1;
    case 'original':
      return rotatedImgW > 0 && rotatedImgH > 0 ? rotatedImgW / rotatedImgH : 2 / 3;
    default:
      return null;
  }
}

export function computeAspectCropRect(canvasW, canvasH, aspectRatio, padding = 24) {
  const availW = Math.max(64, canvasW - padding * 2);
  const availH = Math.max(64, canvasH - padding * 2);
  const ratio = aspectRatio && aspectRatio > 0 ? aspectRatio : 2 / 3;
  let w = availW;
  let h = w / ratio;
  if (h > availH) {
    h = availH;
    w = h * ratio;
  }
  return {
    x: (canvasW - w) / 2,
    y: (canvasH - h) / 2,
    w,
    h
  };
}

export function clampCropRect(rect, canvasW, canvasH, minSize = 48) {
  const w = Math.max(minSize, Math.min(canvasW, rect.w));
  const h = Math.max(minSize, Math.min(canvasH, rect.h));
  const x = Math.max(0, Math.min(canvasW - w, rect.x));
  const y = Math.max(0, Math.min(canvasH - h, rect.y));
  return { x, y, w, h };
}

export function computeFitScale(imgW, imgH, cropW, cropH, mode = 'cover') {
  if (!imgW || !imgH || !cropW || !cropH) return 1;
  return mode === 'contain' ? Math.min(cropW / imgW, cropH / imgH) : Math.max(cropW / imgW, cropH / imgH);
}

export function computeCoverImageCenter(canvasW, canvasH, offsetX, offsetY) {
  return {
    x: canvasW / 2 + offsetX,
    y: canvasH / 2 + offsetY
  };
}

export function computeCoverExportOffset(imgCenter, crop, outScaleFactor) {
  return {
    x: (imgCenter.x - crop.x) * outScaleFactor,
    y: (imgCenter.y - crop.y) * outScaleFactor
  };
}

let editorState = null;
let editorEventsWired = false;
let activeBlobUrl = null;
let openSeq = 0;

function revokeActiveBlobUrl() {
  if (activeBlobUrl) {
    URL.revokeObjectURL(activeBlobUrl);
    activeBlobUrl = null;
  }
}

function getRotatedDimensions(img, rotation) {
  const swapped = rotation === 90 || rotation === 270;
  return {
    w: swapped ? img.naturalHeight || img.height : img.naturalWidth || img.width,
    h: swapped ? img.naturalWidth || img.width : img.naturalHeight || img.height
  };
}

function sampleEdgeColor(img) {
  try {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = typeof c.getContext === 'function' ? c.getContext('2d') : null;
    if (!ctx) return '#1e293b';
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (x > 1 && x < 14 && y > 1 && y < 14) continue;
        const idx = (y * 16 + x) * 4;
        r += data[idx];
        g += data[idx + 1];
        b += data[idx + 2];
        count++;
      }
    }
    if (count === 0) return '#1e293b';
    const toHex = (v) => Math.round(v / count).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  } catch {
    return '#1e293b';
  }
}

function drawTransformedImage(ctx, img, cx, cy, scale, rotation, flipX) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(flipX ? -scale : scale, scale);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function renderBackgroundFill(ctx, st, regionX, regionY, regionW, regionH) {
  const mode = st.bgMode || 'blur';
  if (mode === 'white') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(regionX, regionY, regionW, regionH);
    return;
  }
  if (mode === 'black') {
    ctx.fillStyle = '#0b0f19';
    ctx.fillRect(regionX, regionY, regionW, regionH);
    return;
  }
  if (mode === 'custom') {
    ctx.fillStyle = st.bgColor || '#1e293b';
    ctx.fillRect(regionX, regionY, regionW, regionH);
    return;
  }
  if (mode === 'auto') {
    ctx.fillStyle = st.autoEdgeColor || '#1e293b';
    ctx.fillRect(regionX, regionY, regionW, regionH);
    return;
  }

  // 'blur' background fill
  ctx.fillStyle = st.autoEdgeColor || '#0f172a';
  ctx.fillRect(regionX, regionY, regionW, regionH);
  const rot = getRotatedDimensions(st.img, st.rotation);
  const bgScale = computeFitScale(rot.w, rot.h, regionW, regionH, 'cover') * 1.15;
  ctx.save();
  ctx.beginPath();
  ctx.rect(regionX, regionY, regionW, regionH);
  ctx.clip();
  if ('filter' in ctx) {
    ctx.filter = 'blur(18px) brightness(0.78)';
  }
  drawTransformedImage(ctx, st.img, regionX + regionW / 2, regionY + regionH / 2, bgScale, st.rotation, st.flipX);
  ctx.restore();
}

function getHandlePoints(crop) {
  return {
    nw: { x: crop.x, y: crop.y },
    ne: { x: crop.x + crop.w, y: crop.y },
    sw: { x: crop.x, y: crop.y + crop.h },
    se: { x: crop.x + crop.w, y: crop.y + crop.h }
  };
}

function renderEditorCanvas() {
  if (!editorState) return;
  const canvas = $('cover-editor-canvas');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width: cw, height: ch } = canvas;
  const { img, crop, baseScale, zoom, offsetX, offsetY, rotation, flipX, isInteracting } = editorState;

  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, cw, ch);

  const scale = baseScale * zoom;
  const { x: imgCx, y: imgCy } = computeCoverImageCenter(cw, ch, offsetX, offsetY);

  // Render background inside crop area first
  renderBackgroundFill(ctx, editorState, crop.x, crop.y, crop.w, crop.h);

  // Draw dimmed full image outside crop region
  ctx.save();
  ctx.globalAlpha = 0.28;
  drawTransformedImage(ctx, img, imgCx, imgCy, scale, rotation, flipX);
  ctx.restore();

  // Draw crisp cropped region
  ctx.save();
  ctx.beginPath();
  ctx.rect(crop.x, crop.y, crop.w, crop.h);
  ctx.clip();
  renderBackgroundFill(ctx, editorState, crop.x, crop.y, crop.w, crop.h);
  drawTransformedImage(ctx, img, imgCx, imgCy, scale, rotation, flipX);

  if (isInteracting) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 2; i++) {
      const gx = crop.x + (crop.w * i) / 3;
      const gy = crop.y + (crop.h * i) / 3;
      ctx.beginPath();
      ctx.moveTo(gx, crop.y);
      ctx.lineTo(gx, crop.y + crop.h);
      ctx.moveTo(crop.x, gy);
      ctx.lineTo(crop.x + crop.w, gy);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Outer crop frame border & corner handles
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.strokeRect(crop.x, crop.y, crop.w, crop.h);

  const handles = getHandlePoints(crop);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#0284c7';
  ctx.lineWidth = 2;
  for (const pt of Object.values(handles)) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function syncEditorControlsUi() {
  if (!editorState) return;
  const pct = Math.round(editorState.zoom * 100);
  $('cover-editor-zoom').value = String(pct);
  $('cover-editor-zoom-val').textContent = `${pct}%`;
  $('cover-editor-aspect').value = editorState.aspect;
  $('cover-editor-bg-mode').value = editorState.bgMode;
  $('cover-editor-bg-color-wrap').classList.toggle('hidden', editorState.bgMode !== 'custom');
  $('cover-editor-bg-color').value = editorState.bgColor;
}

function resetEditorTransform({ fitMode = 'cover', keepAspect = false } = {}) {
  if (!editorState) return;
  const canvas = $('cover-editor-canvas');
  const cw = canvas?.width || 440;
  const ch = canvas?.height || 440;
  if (!keepAspect) {
    editorState.aspect = 'original';
    editorState.rotation = 0;
    editorState.flipX = false;
  }
  const rot = getRotatedDimensions(editorState.img, editorState.rotation);
  const keepExistingFreeCrop = Boolean(keepAspect && editorState.aspect === 'free' && editorState.crop);
  if (!keepExistingFreeCrop) {
    const ratio = getAspectRatioValue(editorState.aspect, rot.w, rot.h);
    editorState.crop = computeAspectCropRect(cw, ch, ratio || rot.w / Math.max(1, rot.h));
  }
  editorState.baseScale = computeFitScale(rot.w, rot.h, editorState.crop.w, editorState.crop.h, 'cover');
  const targetScale = computeFitScale(rot.w, rot.h, editorState.crop.w, editorState.crop.h, fitMode);
  editorState.zoom = clampCoverZoom(targetScale / Math.max(0.0001, editorState.baseScale));
  if (keepExistingFreeCrop) {
    editorState.offsetX = editorState.crop.x + editorState.crop.w / 2 - cw / 2;
    editorState.offsetY = editorState.crop.y + editorState.crop.h / 2 - ch / 2;
  } else {
    editorState.offsetX = 0;
    editorState.offsetY = 0;
  }
  syncEditorControlsUi();
  renderEditorCanvas();
}

function updateAspectSelection(nextAspect) {
  if (!editorState) return;
  const canvas = $('cover-editor-canvas');
  const cw = canvas?.width || 440;
  const ch = canvas?.height || 440;
  editorState.aspect = nextAspect;
  if (nextAspect !== 'free') {
    const rot = getRotatedDimensions(editorState.img, editorState.rotation);
    const ratio = getAspectRatioValue(nextAspect, rot.w, rot.h);
    editorState.crop = computeAspectCropRect(cw, ch, ratio);
    editorState.baseScale = computeFitScale(rot.w, rot.h, editorState.crop.w, editorState.crop.h, 'cover');
  }
  syncEditorControlsUi();
  renderEditorCanvas();
}

function getCanvasPoint(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / Math.max(1, rect.width);
  const scaleY = canvas.height / Math.max(1, rect.height);
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY
  };
}

function hitTestCornerHandle(pt, crop, hitRadius = 20) {
  const handles = getHandlePoints(crop);
  for (const [name, hp] of Object.entries(handles)) {
    if (Math.hypot(pt.x - hp.x, pt.y - hp.y) <= hitRadius) {
      return name;
    }
  }
  return null;
}

function getCursorForDragMode(mode, isDragging = false) {
  if (mode === 'nw' || mode === 'se') return 'nwse-resize';
  if (mode === 'ne' || mode === 'sw') return 'nesw-resize';
  return isDragging ? 'grabbing' : 'grab';
}

export function resizeCropFromCorner(handle, pt, startCrop, canvasW, canvasH, aspectKey, rotDims) {
  const minSize = 64;
  const anchorX = handle.includes('w') ? startCrop.x + startCrop.w : startCrop.x;
  const anchorY = handle.includes('n') ? startCrop.y + startCrop.h : startCrop.y;
  let newW = handle.includes('w') ? anchorX - pt.x : pt.x - anchorX;
  let newH = handle.includes('n') ? anchorY - pt.y : pt.y - anchorY;
  newW = Math.max(minSize, newW);
  newH = Math.max(minSize, newH);

  const ratio = getAspectRatioValue(aspectKey, rotDims.w, rotDims.h);
  if (ratio) {
    if (newW / newH > ratio) {
      newW = newH * ratio;
    } else {
      newH = newW / ratio;
    }
    if (newW < minSize) {
      newW = minSize;
      newH = newW / ratio;
    }
    if (newH < minSize) {
      newH = minSize;
      newW = newH * ratio;
    }
  }

  const maxW = handle.includes('w') ? anchorX : canvasW - anchorX;
  const maxH = handle.includes('n') ? anchorY : canvasH - anchorY;
  if (newW > maxW) {
    newW = maxW;
    if (ratio) newH = newW / ratio;
  }
  if (newH > maxH) {
    newH = maxH;
    if (ratio) newW = newH * ratio;
  }

  const x = handle.includes('w') ? anchorX - newW : anchorX;
  const y = handle.includes('n') ? anchorY - newH : anchorY;
  return clampCropRect({ x, y, w: newW, h: newH }, canvasW, canvasH, minSize);
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode cover image'));
    img.src = src;
  });
}

function wireCoverEditorEvents() {
  if (editorEventsWired) return;
  editorEventsWired = true;

  const canvas = $('cover-editor-canvas');
  const zoomSlider = $('cover-editor-zoom');
  const pointers = new Map();
  let dragMode = null; // 'pan' | 'nw' | 'ne' | 'sw' | 'se'
  let startCrop = null;
  let lastPt = null;
  let prevPinchDist = 0;
  let prevPinchMid = null;

  zoomSlider.addEventListener('input', () => {
    if (!editorState) return;
    editorState.zoom = clampCoverZoom(Number(zoomSlider.value) / 100);
    $('cover-editor-zoom-val').textContent = `${Math.round(editorState.zoom * 100)}%`;
    renderEditorCanvas();
  });

  $('btn-cover-zoom-out').addEventListener('click', () => {
    if (!editorState) return;
    editorState.zoom = clampCoverZoom(editorState.zoom - 0.1);
    syncEditorControlsUi();
    renderEditorCanvas();
  });

  $('btn-cover-zoom-in').addEventListener('click', () => {
    if (!editorState) return;
    editorState.zoom = clampCoverZoom(editorState.zoom + 0.1);
    syncEditorControlsUi();
    renderEditorCanvas();
  });

  $('cover-editor-aspect').addEventListener('change', () => {
    updateAspectSelection($('cover-editor-aspect').value);
  });

  $('cover-editor-bg-mode').addEventListener('change', () => {
    if (!editorState) return;
    editorState.bgMode = $('cover-editor-bg-mode').value;
    syncEditorControlsUi();
    renderEditorCanvas();
  });

  $('cover-editor-bg-color').addEventListener('input', () => {
    if (!editorState) return;
    editorState.bgColor = $('cover-editor-bg-color').value;
    renderEditorCanvas();
  });

  $('btn-cover-fit-cover').addEventListener('click', () => {
    resetEditorTransform({ fitMode: 'cover', keepAspect: true });
  });

  $('btn-cover-fit-contain').addEventListener('click', () => {
    resetEditorTransform({ fitMode: 'contain', keepAspect: true });
  });

  $('btn-cover-rotate').addEventListener('click', () => {
    if (!editorState) return;
    editorState.rotation = (editorState.rotation + 90) % 360;
    const rot = getRotatedDimensions(editorState.img, editorState.rotation);
    if (editorState.aspect === 'original') {
      editorState.crop = computeAspectCropRect(canvas.width, canvas.height, rot.w / Math.max(1, rot.h));
    }
    editorState.baseScale = computeFitScale(rot.w, rot.h, editorState.crop.w, editorState.crop.h, 'cover');
    renderEditorCanvas();
  });

  $('btn-cover-flip').addEventListener('click', () => {
    if (!editorState) return;
    editorState.flipX = !editorState.flipX;
    renderEditorCanvas();
  });

  $('btn-cover-reset').addEventListener('click', () => {
    resetEditorTransform({ fitMode: 'cover', keepAspect: false });
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!editorState) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      editorState.zoom = clampCoverZoom(editorState.zoom + delta);
      syncEditorControlsUi();
      renderEditorCanvas();
    },
    { passive: false }
  );

  canvas.addEventListener('pointerdown', (e) => {
    if (!editorState) return;
    canvas.setPointerCapture?.(e.pointerId);
    const pt = getCanvasPoint(canvas, e.clientX, e.clientY);
    pointers.set(e.pointerId, pt);
    editorState.isInteracting = true;

    if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      prevPinchMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      dragMode = null;
      canvas.style.cursor = 'grabbing';
    } else if (pointers.size === 1) {
      const hitRadius = e.pointerType === 'touch' ? 26 : 20;
      const corner = hitTestCornerHandle(pt, editorState.crop, hitRadius);
      dragMode = corner || 'pan';
      startCrop = { ...editorState.crop };
      lastPt = pt;
      canvas.style.cursor = getCursorForDragMode(dragMode, true);
    }
    renderEditorCanvas();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!editorState) return;
    const pt = getCanvasPoint(canvas, e.clientX, e.clientY);
    if (!pointers.has(e.pointerId)) {
      if (pointers.size === 0) {
        const hoverCorner = hitTestCornerHandle(pt, editorState.crop, e.pointerType === 'touch' ? 26 : 20);
        canvas.style.cursor = getCursorForDragMode(hoverCorner, false);
      }
      return;
    }
    pointers.set(e.pointerId, pt);

    if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      if (prevPinchDist > 5 && dist > 5) {
        editorState.zoom = clampCoverZoom(editorState.zoom * (dist / prevPinchDist));
      }
      if (prevPinchMid) {
        editorState.offsetX += mid.x - prevPinchMid.x;
        editorState.offsetY += mid.y - prevPinchMid.y;
      }
      prevPinchDist = dist;
      prevPinchMid = mid;
      syncEditorControlsUi();
      renderEditorCanvas();
      return;
    }

    if (pointers.size === 1 && lastPt) {
      if (dragMode === 'pan') {
        editorState.offsetX += pt.x - lastPt.x;
        editorState.offsetY += pt.y - lastPt.y;
      } else if (dragMode && startCrop) {
        const rot = getRotatedDimensions(editorState.img, editorState.rotation);
        editorState.crop = resizeCropFromCorner(
          dragMode,
          pt,
          startCrop,
          canvas.width,
          canvas.height,
          editorState.aspect,
          rot
        );
      }
      lastPt = pt;
      renderEditorCanvas();
    }
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) {
      prevPinchDist = 0;
      prevPinchMid = null;
    }
    if (pointers.size === 0 && editorState) {
      editorState.isInteracting = false;
      dragMode = null;
      startCrop = null;
      lastPt = null;
      canvas.style.cursor = 'grab';
      renderEditorCanvas();
    }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  $('btn-apply-cover-edit').addEventListener('click', () => {
    if (!editorState) return;
    const { img, crop, baseScale, zoom, offsetX, offsetY, rotation, flipX } = editorState;
    const cw = canvas.width || 440;
    const ch = canvas.height || 440;
    const maxOut = 1600;
    const outScaleFactor = Math.min(4, maxOut / Math.max(crop.w, crop.h));
    const outW = Math.max(1, Math.round(crop.w * outScaleFactor));
    const outH = Math.max(1, Math.round(crop.h * outScaleFactor));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = typeof outCanvas.getContext === 'function' ? outCanvas.getContext('2d') : null;
    if (!outCtx) return;

    renderBackgroundFill(outCtx, editorState, 0, 0, outW, outH);
    const totalScale = baseScale * zoom * outScaleFactor;
    const imgCenter = computeCoverImageCenter(cw, ch, offsetX, offsetY);
    const relCenter = computeCoverExportOffset(imgCenter, crop, outScaleFactor);
    drawTransformedImage(outCtx, img, relCenter.x, relCenter.y, totalScale, rotation, flipX);

    const dataUrl = outCanvas.toDataURL('image/jpeg', 0.92);
    $('meta-cover-url').value = dataUrl;
    readMetadataFromUi();
    state.metadata.coverUrl = dataUrl;
    state.metadata.coverThumbUrl = dataUrl;
    updateCoverPreview();
    if (state.activeBatchQueueIndex >= 0) {
      saveActiveBookToQueue();
      renderBatchQueueBar();
    }
    $('cover-editor-modal').close('apply');
    appendLog(`[IMG] Capa editada aplicada (${outW}x${outH} JPEG).`, 'debug');
    showBanner(t('msgCoverEdited'), 'success');
  });

  $('cover-editor-modal').addEventListener('close', () => {
    revokeActiveBlobUrl();
    editorState = null;
  });
}

export async function openCoverEditorModal() {
  wireCoverEditorEvents();
  const safeUrl = sanitizeCoverPreviewUrl($('meta-cover-url').value || state.metadata.coverUrl);
  if (!safeUrl) {
    showBanner(t('msgCoverEditNoImage'), 'info');
    return;
  }

  const seq = ++openSeq;
  const dialog = $('cover-editor-modal');
  const statusEl = $('cover-editor-status');
  const applyBtn = $('btn-apply-cover-edit');
  if (!dialog) return;

  statusEl.textContent = t('coverEditorLoading');
  statusEl.classList.remove('hidden');
  applyBtn.disabled = true;
  dialog.showModal();

  try {
    revokeActiveBlobUrl();
    let imgSrc = safeUrl;
    if (!/^data:/i.test(safeUrl)) {
      const { bytes, mime } = await fetchImageBytes(safeUrl, undefined, {
        refererUrl: state.metadata.startingUrl || ''
      });
      if (seq !== openSeq) return;
      const blob = new Blob([bytes], { type: mime });
      activeBlobUrl = URL.createObjectURL(blob);
      imgSrc = activeBlobUrl;
    }

    const img = await loadImageElement(imgSrc);
    if (seq !== openSeq) return;

    const canvas = $('cover-editor-canvas');
    const cw = canvas?.width || 440;
    const ch = canvas?.height || 440;
    const rot = getRotatedDimensions(img, 0);
    const crop = computeAspectCropRect(cw, ch, rot.w / Math.max(1, rot.h));
    const baseScale = computeFitScale(rot.w, rot.h, crop.w, crop.h, 'cover');

    editorState = {
      img,
      aspect: 'original',
      crop,
      baseScale,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      flipX: false,
      bgMode: 'blur',
      bgColor: '#1e293b',
      autoEdgeColor: sampleEdgeColor(img),
      isInteracting: false
    };

    statusEl.classList.add('hidden');
    applyBtn.disabled = false;
    syncEditorControlsUi();
    renderEditorCanvas();
  } catch (err) {
    if (seq !== openSeq) return;
    statusEl.textContent = t('msgCoverEditLoadFailed', { error: err.message });
    statusEl.classList.remove('hidden');
  }
}
