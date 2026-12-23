/**
 * Layer 2 — Shared 2D Canvas Crop Compositor & Thumbnail Capture.
 * Depends on: ClipViewConstants, ClipViewGeometry, ClipViewLayout.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const {
    getSourceCropRect,
    computeFitRect,
    applyShapeClip
  } = global.ClipViewGeometry;
  const { buildAutoPipLayout } = global.ClipViewLayout;

  function drawSingleCropFrame({ ctx, canvasWidth, canvasHeight, sourceVideo, crop, fitMode }) {
    const vw = sourceVideo.videoWidth;
    const vh = sourceVideo.videoHeight;
    if (!crop || !vw || !vh) return;

    ctx.fillStyle = C.COLORS.SINGLE_BG;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const { sx, sy, sw, sh } = getSourceCropRect(crop, vw, vh);
    const dst = computeFitRect(sw / sh, canvasWidth, canvasHeight, fitMode);

    ctx.save();
    const shape = crop.shape || C.CROP_SHAPES.RECT;
    if (shape !== C.CROP_SHAPES.RECT) {
      const radius = Math.min(
        C.BORDER_RADIUS.SINGLE_FOCUS_MAX,
        dst.w * C.BORDER_RADIUS.SINGLE_FOCUS_RATIO,
        dst.h * C.BORDER_RADIUS.SINGLE_FOCUS_RATIO
      );
      applyShapeClip(ctx, dst.x, dst.y, dst.w, dst.h, shape, radius);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try {
      ctx.drawImage(sourceVideo, sx, sy, sw, sh, dst.x, dst.y, dst.w, dst.h);
    } catch {
      // Ignore transient decode errors
    }
    ctx.restore();
  }

  /**
   * Draws multi-source composite entries onto a canvas using layout coordinates.
   * Each entry supplies { crop, video } via resolveVideo(entry).
   */
  function drawCompositeEntries({
    ctx,
    canvasWidth,
    canvasHeight,
    layout,
    entries,
    resolveVideo,
    clearFirst = false
  }) {
    if (!ctx || !layout || canvasWidth < C.CANVAS_LIMITS.MIN_RENDER_DIM || canvasHeight < C.CANVAS_LIMITS.MIN_RENDER_DIM) {
      return;
    }
    if (clearFirst) {
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    }

    ctx.fillStyle = layout.bgColor || C.COLORS.STAGE_BG;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const layoutW = layout.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth;
    const layoutH = layout.canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight;
    const stage = computeFitRect(layoutW / layoutH, canvasWidth, canvasHeight, C.FIT_MODES.CONTAIN);
    const radiusScale = stage.w / layoutW;

    const entryMap = new Map((entries || []).map((e) => [e.crop.id, e]));
    const sortedItems = [...(layout.items || [])]
      .filter((it) => it.visible !== false && entryMap.has(it.cropId))
      .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (const item of sortedItems) {
      const entry = entryMap.get(item.cropId);
      const video = resolveVideo(entry);
      if (!video || video.readyState < C.VIDEO_DEFAULTS.MIN_READY_STATE || !video.videoWidth || !video.videoHeight) {
        continue;
      }

      const { sx, sy, sw, sh } = getSourceCropRect(entry.crop, video.videoWidth, video.videoHeight);
      const dx = stage.x + item.x * stage.w;
      const dy = stage.y + item.y * stage.h;
      const dw = Math.max(C.CANVAS_LIMITS.MIN_RENDER_DIM, item.w * stage.w);
      const dh = Math.max(C.CANVAS_LIMITS.MIN_RENDER_DIM, item.h * stage.h);

      const shape = item.shape || entry.crop.shape || C.CROP_SHAPES.RECT;
      const radiusPx = (item.borderRadius || C.BORDER_RADIUS.DEFAULT_ROUNDED) * radiusScale;

      ctx.save();
      applyShapeClip(ctx, dx, dy, dw, dh, shape, radiusPx);
      try {
        ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
      } catch {
        // Ignore transient decode errors
      }
      ctx.restore();
    }
  }

  /**
   * Shared high-precision crop compositor used by single-source in-place renderer and PiP window.
   */
  function drawCropsFrame({
    ctx,
    canvasWidth,
    canvasHeight,
    sourceVideo,
    crops,
    pipLayout,
    focusIndex = 0,
    fitMode = C.FIT_MODES.CONTAIN
  }) {
    if (!ctx || !sourceVideo || sourceVideo.readyState < C.VIDEO_DEFAULTS.MIN_READY_STATE) return;
    const vw = sourceVideo.videoWidth;
    const vh = sourceVideo.videoHeight;
    if (!vw || !vh || canvasWidth < C.CANVAS_LIMITS.MIN_RENDER_DIM || canvasHeight < C.CANVAS_LIMITS.MIN_RENDER_DIM) {
      return;
    }

    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    if (crops.length === 1 || (focusIndex >= 0 && focusIndex < crops.length)) {
      const crop = crops[crops.length === 1 ? 0 : focusIndex];
      drawSingleCropFrame({ ctx, canvasWidth, canvasHeight, sourceVideo, crop, fitMode });
      return;
    }

    const layout = pipLayout && Array.isArray(pipLayout.items) && pipLayout.items.length > 0
      ? pipLayout
      : buildAutoPipLayout(crops, vw, vh, null, C.LAYOUT_PRESETS.AUTO);

    const entries = crops.map((crop) => ({ crop }));
    drawCompositeEntries({
      ctx,
      canvasWidth,
      canvasHeight,
      layout,
      entries,
      resolveVideo: () => sourceVideo
    });
  }

  function captureCropThumbnail(video, crop) {
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return null;

      const { sx, sy, sw, sh } = getSourceCropRect(crop, vw, vh);
      const scale = Math.min(1, C.EDITOR_CONFIG.THUMBNAIL_MAX_DIM / Math.max(sw, sh));
      const dw = Math.max(C.EDITOR_CONFIG.THUMBNAIL_MIN_DIM, Math.round(sw * scale));
      const dh = Math.max(C.EDITOR_CONFIG.THUMBNAIL_MIN_DIM, Math.round(sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
      return canvas.toDataURL('image/jpeg', C.EDITOR_CONFIG.THUMBNAIL_QUALITY);
    } catch {
      return null;
    }
  }

  global.ClipViewCompositor = {
    drawSingleCropFrame,
    drawCompositeEntries,
    drawCropsFrame,
    captureCropThumbnail
  };
})(typeof self !== 'undefined' ? self : window);
