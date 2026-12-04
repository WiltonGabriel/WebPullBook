/**
 * Pure cover crop, zoom, rotation, aspect-ratio, and corner-handle geometry helpers.
 */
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

export function getRotatedDimensions(img, rotation) {
  const swapped = rotation === 90 || rotation === 270;
  return {
    w: swapped ? img.naturalHeight || img.height : img.naturalWidth || img.width,
    h: swapped ? img.naturalWidth || img.width : img.naturalHeight || img.height
  };
}

export function getHandlePoints(crop) {
  return {
    nw: { x: crop.x, y: crop.y },
    ne: { x: crop.x + crop.w, y: crop.y },
    sw: { x: crop.x, y: crop.y + crop.h },
    se: { x: crop.x + crop.w, y: crop.y + crop.h }
  };
}

export function hitTestCornerHandle(pt, crop, hitRadius = 20) {
  const handles = getHandlePoints(crop);
  for (const [name, hp] of Object.entries(handles)) {
    if (Math.hypot(pt.x - hp.x, pt.y - hp.y) <= hitRadius) {
      return name;
    }
  }
  return null;
}

export function getCursorForDragMode(mode, isDragging = false) {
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
