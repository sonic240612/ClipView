/**
 * Layer 3 — Pure Crop Editor Geometry Math.
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewGeometry.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp, parseAspectRatio } = global.ClipViewUtils;
  const { resizeRectFromHandle } = global.ClipViewGeometry;

  /**
   * Returns the rendered content rectangle of a <video> inside its bounding box
   * (accounts for object-fit letterboxing if intrinsic aspect differs from box aspect).
   */
  function getVideoDisplayRect(video) {
    const r = video.getBoundingClientRect();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || r.width === 0 || r.height === 0) {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    const style = window.getComputedStyle(video);
    const fit = style.objectFit || C.FIT_MODES.CONTAIN;
    const boxRatio = r.width / r.height;
    const videoRatio = vw / vh;

    if (fit === 'fill' || fit === C.FIT_MODES.COVER || Math.abs(boxRatio - videoRatio) < C.LAYOUT_CONFIG.ASPECT_TOLERANCE) {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }

    let drawW = r.width;
    let drawH = r.height;
    if (videoRatio > boxRatio) {
      drawH = r.width / videoRatio;
    } else {
      drawW = r.height * videoRatio;
    }
    return {
      left: r.left + (r.width - drawW) / 2,
      top: r.top + (r.height - drawH) / 2,
      width: drawW,
      height: drawH
    };
  }

  /**
   * Adjusts a crop rectangle to match target aspect ratio string (e.g., '16:9').
   */
  function computeAspectLockedCropRect(crop, aspectStr, videoWidth, videoHeight) {
    const targetAr = parseAspectRatio(aspectStr);
    if (!targetAr) return null;

    const vw = videoWidth || C.VIDEO_DEFAULTS.WIDTH;
    const vh = videoHeight || C.VIDEO_DEFAULTS.HEIGHT;
    const normRatio = targetAr / (vw / vh);
    const clampScale = C.EDITOR_CONFIG.DEFAULT_CROP_CLAMP_SCALE;
    const minItem = C.LAYOUT_CONFIG.MIN_ITEM_SIZE;

    const cx = crop.x + crop.w / 2;
    const cy = crop.y + crop.h / 2;
    let newW = crop.w;
    let newH = newW / normRatio;
    if (newH > 1) {
      newH = clampScale;
      newW = newH * normRatio;
    }
    if (newW > 1) {
      newW = clampScale;
      newH = newW / normRatio;
    }
    const w = clamp(newW, minItem, 1);
    const h = clamp(newH, minItem, 1);
    return {
      x: clamp(cx - w / 2, 0, 1 - w),
      y: clamp(cy - h / 2, 0, 1 - h),
      w,
      h
    };
  }

  function computeDrawnCropRect({ anchorX, anchorY, nx, ny, aspectStr, videoWidth, videoHeight }) {
    const minSize = C.LAYOUT_CONFIG.CROP_MIN_SIZE;
    const x1 = Math.min(anchorX, nx);
    const y1 = Math.min(anchorY, ny);
    let w = Math.max(minSize, Math.abs(nx - anchorX));
    let h = Math.max(minSize, Math.abs(ny - anchorY));

    const targetAr = parseAspectRatio(aspectStr);
    if (targetAr) {
      const vw = videoWidth || C.VIDEO_DEFAULTS.WIDTH;
      const vh = videoHeight || C.VIDEO_DEFAULTS.HEIGHT;
      const normRatio = targetAr / (vw / vh);
      h = w / normRatio;
      if (y1 + h > 1) {
        h = 1 - y1;
        w = h * normRatio;
      }
    }
    return {
      x: clamp(x1, 0, 1 - w),
      y: clamp(y1, 0, 1 - h),
      w: clamp(w, minSize, 1),
      h: clamp(h, minSize, 1)
    };
  }

  function computeMovedCropRect(orig, dx, dy) {
    return {
      x: clamp(orig.x + dx, 0, 1 - orig.w),
      y: clamp(orig.y + dy, 0, 1 - orig.h)
    };
  }

  function computeResizedCropRect({ orig, handle, nx, ny, aspectStr, videoWidth, videoHeight }) {
    const minSize = C.LAYOUT_CONFIG.CROP_MIN_SIZE;
    const targetAr = parseAspectRatio(aspectStr);
    const normRatio = targetAr
      ? targetAr / ((videoWidth || C.VIDEO_DEFAULTS.WIDTH) / (videoHeight || C.VIDEO_DEFAULTS.HEIGHT))
      : null;

    let left = orig.x;
    let top = orig.y;
    let right = orig.x + orig.w;
    let bottom = orig.y + orig.h;

    if (handle.includes('w')) left = Math.min(nx, right - minSize);
    if (handle.includes('e')) right = Math.max(nx, left + minSize);
    if (handle.includes('n')) top = Math.min(ny, bottom - minSize);
    if (handle.includes('s')) bottom = Math.max(ny, top + minSize);

    // Delegate aspect locking and clamping to shared geometry helper
    return resizeRectFromHandle({
      orig,
      handle,
      dx: (handle.includes('w') ? left - orig.x : handle.includes('e') ? right - (orig.x + orig.w) : 0),
      dy: (handle.includes('n') ? top - orig.y : handle.includes('s') ? bottom - (orig.y + orig.h) : 0),
      minSize,
      normRatio
    });
  }

  function computeToolbarPosition({ videoRect, toolbarWidth, toolbarHeight, customPos, viewportWidth, viewportHeight }) {
    const cfg = C.EDITOR_CONFIG;
    const margin = cfg.TOOLBAR_MARGIN_PX;

    if (customPos) {
      return {
        left: clamp(customPos.left, margin, Math.max(margin, viewportWidth - toolbarWidth - margin)),
        top: clamp(customPos.top, margin, Math.max(margin, viewportHeight - toolbarHeight - margin))
      };
    }

    const left = clamp(
      videoRect.left + (videoRect.width - toolbarWidth) / 2,
      margin,
      Math.max(margin, viewportWidth - toolbarWidth - margin)
    );
    const belowTop = videoRect.top + videoRect.height + cfg.TOOLBAR_GAP_PX;
    const aboveTop = videoRect.top - toolbarHeight - cfg.TOOLBAR_GAP_PX;

    let top;
    if (belowTop + toolbarHeight <= viewportHeight - cfg.TOOLBAR_EDGE_PX) {
      top = belowTop;
    } else if (aboveTop >= cfg.TOOLBAR_EDGE_PX) {
      top = aboveTop;
    } else {
      top = margin;
    }
    return { left, top };
  }

  global.ClipViewCropMath = {
    getVideoDisplayRect,
    computeAspectLockedCropRect,
    computeDrawnCropRect,
    computeMovedCropRect,
    computeResizedCropRect,
    computeToolbarPosition
  };
})(window);
