/**
 * Layer 1 — Pure Geometry, Aspect-Ratio & Canvas Shape Primitives.
 * Depends on: ClipViewConstants, ClipViewUtils.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp } = global.ClipViewUtils;

  /**
   * Returns the pixel dimensions of a normalized crop region on a source video.
   */
  function getCropPixelSize(crop, videoWidth, videoHeight) {
    const vw = videoWidth || C.VIDEO_DEFAULTS.WIDTH;
    const vh = videoHeight || C.VIDEO_DEFAULTS.HEIGHT;
    const fallback = C.VIDEO_DEFAULTS.FALLBACK_CROP_FRACTION;
    return {
      pw: Math.max(1, (crop.w || fallback) * vw),
      ph: Math.max(1, (crop.h || fallback) * vh)
    };
  }

  /**
   * Computes true pixel aspect ratio of a crop on a video.
   */
  function getCropAspectRatio(crop, videoWidth, videoHeight) {
    const { pw, ph } = getCropPixelSize(crop, videoWidth, videoHeight);
    return pw / ph;
  }

  /**
   * Returns source pixel rectangle for ctx.drawImage.
   */
  function getSourceCropRect(crop, videoWidth, videoHeight) {
    return {
      sx: crop.x * videoWidth,
      sy: crop.y * videoHeight,
      sw: Math.max(1, crop.w * videoWidth),
      sh: Math.max(1, crop.h * videoHeight)
    };
  }

  /**
   * Computes a centered rect fitting srcAr inside (dstW x dstH) using 'contain' or 'cover'.
   */
  function computeFitRect(srcAr, dstW, dstH, mode = C.FIT_MODES.CONTAIN) {
    const dstAr = dstW / Math.max(1, dstH);
    let x = 0;
    let y = 0;
    let w = dstW;
    let h = dstH;

    const useWidth = mode === C.FIT_MODES.COVER ? srcAr <= dstAr : srcAr > dstAr;
    if (useWidth) {
      w = dstW;
      h = w / srcAr;
      y = (dstH - h) / 2;
    } else {
      h = dstH;
      w = h * srcAr;
      x = (dstW - w) / 2;
    }
    return { x, y, w, h };
  }

  /**
   * Computes contained stage box dimensions inside a wrapper box.
   */
  function computeContainedSize(contentW, contentH, maxW, maxH) {
    const ar = contentW / Math.max(1, contentH);
    let w = maxW;
    let h = w / ar;
    if (h > maxH) {
      h = maxH;
      w = h * ar;
    }
    return { w: Math.round(w), h: Math.round(h) };
  }

  /**
   * Fits a crop aspect ratio inside a normalized box on a canvas of (canvasWidth x canvasHeight).
   */
  function fitBoxNormalized(boxX, boxY, boxW, boxH, cropAspect, canvasWidth, canvasHeight) {
    const boxPixelW = boxW * canvasWidth;
    const boxPixelH = boxH * canvasHeight;
    const boxAspect = boxPixelW / Math.max(1, boxPixelH);

    let wNorm;
    let hNorm;
    if (cropAspect >= boxAspect) {
      wNorm = boxW;
      hNorm = (boxPixelW / cropAspect) / canvasHeight;
    } else {
      hNorm = boxH;
      wNorm = (boxPixelH * cropAspect) / canvasWidth;
    }
    return {
      x: clamp(boxX + (boxW - wNorm) / 2, 0, 1 - wNorm),
      y: clamp(boxY + (boxH - hNorm) / 2, 0, 1 - hNorm),
      w: clamp(wNorm, C.LAYOUT_CONFIG.MIN_ITEM_SIZE, 1),
      h: clamp(hNorm, C.LAYOUT_CONFIG.MIN_ITEM_SIZE, 1)
    };
  }

  function snapValue(val, targets, threshold = C.LAYOUT_CONFIG.SNAP_THRESHOLD) {
    for (const t of targets) {
      if (Math.abs(val - t) < threshold) return t;
    }
    return val;
  }

  /**
   * Traces a shape path ('rect' | 'rounded' | 'circle') on a 2D canvas context.
   */
  function traceShapePath(ctx, x, y, w, h, shape, radiusPx = C.BORDER_RADIUS.DEFAULT_ROUNDED) {
    ctx.beginPath();
    if (shape === C.CROP_SHAPES.CIRCLE) {
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
    } else if (shape === C.CROP_SHAPES.ROUNDED && ctx.roundRect) {
      const r = Math.min(radiusPx, w / 2, h / 2);
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
  }

  /**
   * Clips a 2D canvas context to the given shape.
   */
  function applyShapeClip(ctx, x, y, w, h, shape, radiusPx = C.BORDER_RADIUS.DEFAULT_ROUNDED) {
    traceShapePath(ctx, x, y, w, h, shape, radiusPx);
    ctx.clip();
  }

  /**
   * Computes a resized normalized rect from an 8-way handle drag delta,
   * optionally preserving a normalized aspect ratio (targetAr / containerAr).
   */
  function resizeRectFromHandle({ orig, handle, dx, dy, minSize, normRatio = null }) {
    let left = orig.x;
    let top = orig.y;
    let right = orig.x + orig.w;
    let bottom = orig.y + orig.h;

    if (handle.includes('w')) left = clamp(orig.x + dx, 0, right - minSize);
    if (handle.includes('e')) right = clamp(orig.x + orig.w + dx, left + minSize, 1);
    if (handle.includes('n')) top = clamp(orig.y + dy, 0, bottom - minSize);
    if (handle.includes('s')) bottom = clamp(orig.y + orig.h + dy, top + minSize, 1);

    let newW = right - left;
    let newH = bottom - top;

    if (normRatio) {
      if (handle === 'n' || handle === 's') {
        newW = newH * normRatio;
      } else {
        newH = newW / normRatio;
      }
      if (handle.includes('w')) left = right - newW;
      if (handle.includes('n')) top = bottom - newH;
    }

    const x = clamp(left, 0, 1 - minSize);
    const y = clamp(top, 0, 1 - minSize);
    return {
      x,
      y,
      w: clamp(newW, minSize, 1 - x),
      h: clamp(newH, minSize, 1 - y)
    };
  }

  /**
   * Computes a resized normalized rect from a bottom-right corner drag with optional aspect lock.
   */
  function resizeBottomRightCorner({ orig, dx, dy, minSize, lockAspect, cropAspect, canvasWidth, canvasHeight }) {
    let newW = clamp(orig.w + dx, minSize, 1 - orig.x);
    let newH = clamp(orig.h + dy, minSize, 1 - orig.y);
    if (lockAspect && cropAspect) {
      const cw = canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth;
      const ch = canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight;
      newH = (newW * cw) / cropAspect / ch;
      if (orig.y + newH > 1) {
        newH = 1 - orig.y;
        newW = (newH * ch * cropAspect) / cw;
      }
    }
    return { w: newW, h: newH };
  }

  global.ClipViewGeometry = {
    getCropPixelSize,
    getCropAspectRatio,
    getSourceCropRect,
    computeFitRect,
    computeContainedSize,
    fitBoxNormalized,
    snapValue,
    traceShapePath,
    applyShapeClip,
    resizeRectFromHandle,
    resizeBottomRightCorner
  };
})(typeof self !== 'undefined' ? self : window);
