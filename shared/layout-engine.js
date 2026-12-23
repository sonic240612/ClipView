/**
 * Layer 1 — Pure Layout Engine & Tab Session Collection Helpers.
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewGeometry.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp, cloneData } = global.ClipViewUtils;
  const { getCropPixelSize, getCropAspectRatio, fitBoxNormalized } = global.ClipViewGeometry;

  function resolveLayoutCanvasMeta(existingLayout) {
    return {
      canvasWidth: existingLayout?.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth,
      canvasHeight: existingLayout?.canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight,
      bgColor: existingLayout?.bgColor || C.DEFAULT_PIP_CANVAS.bgColor,
      snapGrid: existingLayout?.snapGrid !== undefined ? existingLayout.snapGrid : C.DEFAULT_PIP_CANVAS.snapGrid
    };
  }

  function createLayoutItem({
    crop,
    sourceId,
    rect,
    zIndex,
    lockAspect = true,
    visible = true,
    shape,
    borderRadius
  }) {
    const resolvedShape = shape || crop.shape || C.CROP_SHAPES.RECT;
    const resolvedRadius =
      borderRadius !== undefined
        ? borderRadius
        : resolvedShape === C.CROP_SHAPES.ROUNDED
          ? C.BORDER_RADIUS.DEFAULT_ROUNDED
          : C.BORDER_RADIUS.RECT;

    return {
      cropId: crop.id,
      sourceId: sourceId ?? null,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      zIndex,
      lockAspect,
      visible,
      shape: resolvedShape,
      borderRadius: resolvedRadius
    };
  }

  /**
   * Flattens tabSessions map into an ordered list of CropEntry objects.
   */
  function flattenTabSessions(tabSessions) {
    const sessions = Object.values(tabSessions || {}).sort(
      (a, b) => (a.createdAt || a.updatedAt || 0) - (b.createdAt || b.updatedAt || 0)
    );
    const entries = [];
    for (const sess of sessions) {
      const vw = sess.videoWidth || C.VIDEO_DEFAULTS.WIDTH;
      const vh = sess.videoHeight || C.VIDEO_DEFAULTS.HEIGHT;
      for (const crop of sess.crops || []) {
        entries.push({
          crop,
          sourceId: sess.sourceId,
          tabId: sess.tabId,
          frameId: sess.frameId || 0,
          videoWidth: vw,
          videoHeight: vh,
          session: sess
        });
      }
    }
    return entries;
  }

  /**
   * Arranges entries along a single axis ('horizontal' | 'vertical') using uniform pixel scale
   * so each crop's size reflects its real cropped pixel dimensions.
   */
  function layoutAlongAxis(entries, canvasWidth, canvasHeight, axis) {
    const cfg = C.LAYOUT_CONFIG;
    const n = entries.length;
    const isHorizontal = axis === 'horizontal';

    const padX = Math.round(canvasWidth * (isHorizontal ? cfg.HORIZONTAL_PAD_X_RATIO : cfg.VERTICAL_PAD_X_RATIO));
    const padY = Math.round(canvasHeight * (isHorizontal ? cfg.HORIZONTAL_PAD_Y_RATIO : cfg.VERTICAL_PAD_Y_RATIO));
    const gapPx = Math.round((isHorizontal ? canvasWidth : canvasHeight) * (isHorizontal ? cfg.HORIZONTAL_GAP_RATIO : cfg.VERTICAL_GAP_RATIO));

    const rawSizes = entries.map((e) => getCropPixelSize(e.crop, e.videoWidth, e.videoHeight));
    const primarySum = rawSizes.reduce((s, r) => s + (isHorizontal ? r.pw : r.ph), 0);
    const crossMax = rawSizes.reduce((m, r) => Math.max(m, isHorizontal ? r.ph : r.pw), 1);

    const availW = Math.max(cfg.MIN_AVAIL_PX, canvasWidth - padX * 2 - (isHorizontal ? gapPx * (n - 1) : 0));
    const availH = Math.max(cfg.MIN_AVAIL_PX, canvasHeight - padY * 2 - (isHorizontal ? 0 : gapPx * (n - 1)));
    const scale = isHorizontal
      ? Math.min(availW / primarySum, availH / crossMax)
      : Math.min(availW / crossMax, availH / primarySum);

    const scaledW = rawSizes.map((r) => r.pw * scale);
    const scaledH = rawSizes.map((r) => r.ph * scale);
    const groupSize = (isHorizontal ? scaledW : scaledH).reduce((s, v) => s + v, 0) + gapPx * (n - 1);
    let cursor = ((isHorizontal ? canvasWidth : canvasHeight) - groupSize) / 2;

    return entries.map((entry, idx) => {
      const wPx = scaledW[idx];
      const hPx = scaledH[idx];
      const xPx = isHorizontal ? cursor : (canvasWidth - wPx) / 2;
      const yPx = isHorizontal ? (canvasHeight - hPx) / 2 : cursor;
      cursor += (isHorizontal ? wPx : hPx) + gapPx;

      return createLayoutItem({
        crop: entry.crop,
        sourceId: entry.sourceId,
        zIndex: idx + 1,
        rect: {
          x: clamp(xPx / canvasWidth, 0, 1),
          y: clamp(yPx / canvasHeight, 0, 1),
          w: clamp(wPx / canvasWidth, cfg.MIN_ITEM_SIZE, 1),
          h: clamp(hPx / canvasHeight, cfg.MIN_ITEM_SIZE, 1)
        }
      });
    });
  }

  function layoutCornerPip(entries, canvasWidth, canvasHeight) {
    const cfg = C.LAYOUT_CONFIG;
    const main = entries[0];
    const mainRect = fitBoxNormalized(
      0, 0, 1, 1,
      getCropAspectRatio(main.crop, main.videoWidth, main.videoHeight),
      canvasWidth,
      canvasHeight
    );
    const items = [
      createLayoutItem({
        crop: main.crop,
        sourceId: main.sourceId,
        rect: mainRect,
        zIndex: 1,
        shape: main.crop.shape || C.CROP_SHAPES.RECT,
        borderRadius: main.crop.shape === C.CROP_SHAPES.ROUNDED ? C.BORDER_RADIUS.CORNER_SUB : C.BORDER_RADIUS.RECT
      })
    ];

    entries.slice(1).forEach((entry, idx) => {
      const ar = getCropAspectRatio(entry.crop, entry.videoWidth, entry.videoHeight);
      const slotX = 1 - cfg.CORNER_MARGIN - cfg.CORNER_SUB_WIDTH - idx * (cfg.CORNER_SUB_WIDTH + cfg.CORNER_GAP);
      const slotY = 1 - cfg.CORNER_MARGIN - cfg.CORNER_SUB_HEIGHT;
      const rect = fitBoxNormalized(
        Math.max(cfg.CORNER_MARGIN, slotX),
        slotY,
        cfg.CORNER_SUB_WIDTH,
        cfg.CORNER_SUB_HEIGHT,
        ar,
        canvasWidth,
        canvasHeight
      );
      items.push(
        createLayoutItem({
          crop: entry.crop,
          sourceId: entry.sourceId,
          rect,
          zIndex: idx + 2,
          shape: entry.crop.shape || C.CROP_SHAPES.ROUNDED,
          borderRadius: entry.crop.shape === C.CROP_SHAPES.RECT ? C.BORDER_RADIUS.RECT : C.BORDER_RADIUS.DEFAULT_ROUNDED
        })
      );
    });

    return items;
  }

  function layoutGrid(entries, canvasWidth, canvasHeight) {
    const n = entries.length;
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const gap = C.LAYOUT_CONFIG.GRID_GAP;
    const cellW = (1 - gap * (cols + 1)) / cols;
    const cellH = (1 - gap * (rows + 1)) / rows;

    return entries.map((entry, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ar = getCropAspectRatio(entry.crop, entry.videoWidth, entry.videoHeight);
      const rect = fitBoxNormalized(
        gap + col * (cellW + gap),
        gap + row * (cellH + gap),
        cellW,
        cellH,
        ar,
        canvasWidth,
        canvasHeight
      );
      return createLayoutItem({
        crop: entry.crop,
        sourceId: entry.sourceId,
        rect,
        zIndex: idx + 1
      });
    });
  }

  /**
   * Auto-arranges a list of CropEntry objects.
   */
  function buildAutoLayoutFromEntries(entries, existingLayout, presetMode = C.LAYOUT_PRESETS.AUTO) {
    const meta = resolveLayoutCanvasMeta(existingLayout);
    const { canvasWidth, canvasHeight } = meta;

    if (!entries || entries.length === 0) {
      return { ...meta, items: [] };
    }

    const n = entries.length;
    let items;

    if (n === 1) {
      const entry = entries[0];
      const rect = fitBoxNormalized(
        0, 0, 1, 1,
        getCropAspectRatio(entry.crop, entry.videoWidth, entry.videoHeight),
        canvasWidth,
        canvasHeight
      );
      items = [
        createLayoutItem({
          crop: entry.crop,
          sourceId: entry.sourceId,
          rect,
          zIndex: 1,
          shape: entry.crop.shape || C.CROP_SHAPES.RECT,
          borderRadius: entry.crop.shape === C.CROP_SHAPES.ROUNDED ? C.BORDER_RADIUS.SINGLE_ROUNDED : C.BORDER_RADIUS.RECT
        })
      ];
    } else if (presetMode === C.LAYOUT_PRESETS.PIP_CORNER && n >= 2) {
      items = layoutCornerPip(entries, canvasWidth, canvasHeight);
    } else if (presetMode === C.LAYOUT_PRESETS.HORIZONTAL || (presetMode === C.LAYOUT_PRESETS.AUTO && n >= 2 && n <= 3)) {
      items = layoutAlongAxis(entries, canvasWidth, canvasHeight, 'horizontal');
    } else if (presetMode === C.LAYOUT_PRESETS.VERTICAL) {
      items = layoutAlongAxis(entries, canvasWidth, canvasHeight, 'vertical');
    } else {
      items = layoutGrid(entries, canvasWidth, canvasHeight);
    }

    return { ...meta, items };
  }

  function buildAutoPipLayout(crops, videoWidth, videoHeight, existingLayout, presetMode = C.LAYOUT_PRESETS.AUTO) {
    const entries = (crops || []).map((crop) => ({
      crop,
      sourceId: crop.sourceId || null,
      videoWidth: videoWidth || C.VIDEO_DEFAULTS.WIDTH,
      videoHeight: videoHeight || C.VIDEO_DEFAULTS.HEIGHT
    }));
    return buildAutoLayoutFromEntries(entries, existingLayout, presetMode);
  }

  function computeReferenceScale(existingItems, entryMap, canvasWidth) {
    let scaleSum = 0;
    let scaleCount = 0;
    for (const prev of existingItems) {
      const e = entryMap.get(prev.cropId);
      if (!e) continue;
      const { pw } = getCropPixelSize(e.crop, e.videoWidth, e.videoHeight);
      scaleSum += (prev.w * canvasWidth) / pw;
      scaleCount += 1;
    }
    return scaleCount > 0 ? scaleSum / scaleCount : C.LAYOUT_CONFIG.DEFAULT_REF_SCALE;
  }

  function preserveItemAspect(item, crop, videoWidth, videoHeight, canvasWidth, canvasHeight) {
    const ar = getCropAspectRatio(crop, videoWidth, videoHeight);
    const curWpx = item.w * canvasWidth;
    const newHpx = curWpx / ar;
    let newH = newHpx / canvasHeight;
    let newW = item.w;
    if (newH > 1) {
      newH = 1;
      newW = (canvasHeight / canvasWidth) * ar;
    }
    item.w = clamp(newW, C.LAYOUT_CONFIG.MIN_ITEM_SIZE, 1);
    item.h = clamp(newH, C.LAYOUT_CONFIG.MIN_ITEM_SIZE, 1);
    item.x = clamp(item.x, 0, 1 - item.w);
    item.y = clamp(item.y, 0, 1 - item.h);
  }

  function computeNewItemRect(crop, videoWidth, videoHeight, canvasWidth, canvasHeight, refScale, state, idx, totalCount) {
    const cfg = C.LAYOUT_CONFIG;
    const { pw: rawW, ph: rawH } = getCropPixelSize(crop, videoWidth, videoHeight);
    const ar = rawW / rawH;

    let wPx = rawW * refScale;
    let hPx = rawH * refScale;

    if (hPx > canvasHeight * cfg.MAX_AUTO_FIT_RATIO) {
      hPx = canvasHeight * cfg.MAX_AUTO_FIT_RATIO;
      wPx = hPx * ar;
    }
    if (wPx > canvasWidth * cfg.MAX_AUTO_FIT_RATIO) {
      wPx = canvasWidth * cfg.MAX_AUTO_FIT_RATIO;
      hPx = wPx / ar;
    }
    if (wPx < cfg.MIN_VISIBLE_PX && hPx < cfg.MIN_VISIBLE_PX) {
      if (ar >= 1) {
        wPx = cfg.MIN_FALLBACK_PX;
        hPx = cfg.MIN_FALLBACK_PX / ar;
      } else {
        hPx = cfg.MIN_FALLBACK_PX;
        wPx = cfg.MIN_FALLBACK_PX * ar;
      }
    }

    const wNorm = clamp(wPx / canvasWidth, cfg.SYNC_MIN_ITEM_SIZE, cfg.SYNC_MAX_ITEM_SIZE);
    const hNorm = clamp(hPx / canvasHeight, cfg.SYNC_MIN_ITEM_SIZE, cfg.SYNC_MAX_ITEM_SIZE);
    const placeX = state.maxRightNorm + cfg.EDGE_MARGIN + wNorm <= cfg.MAX_RIGHT_MARGIN
      ? state.maxRightNorm + cfg.EDGE_MARGIN
      : clamp(
          1 - wNorm - cfg.FALLBACK_PLACE_MARGIN - (idx % cfg.FALLBACK_CASCADE_MOD) * cfg.FALLBACK_CASCADE_STEP,
          cfg.EDGE_MARGIN,
          1 - wNorm
        );
    const placeY = clamp((1 - hNorm) / 2, cfg.EDGE_MARGIN, 1 - hNorm);
    state.maxRightNorm = Math.max(state.maxRightNorm, placeX + wNorm);

    return {
      x: totalCount === 1 ? (1 - wNorm) / 2 : placeX,
      y: totalCount === 1 ? (1 - hNorm) / 2 : placeY,
      w: wNorm,
      h: hNorm
    };
  }

  /**
   * Syncs a layout against multi-tab entries (preserves existing crop positions, auto-places new crops cleanly).
   */
  function syncLayoutWithEntries(entries, existingLayout) {
    if (!existingLayout || !Array.isArray(existingLayout.items) || existingLayout.items.length === 0) {
      return buildAutoLayoutFromEntries(entries, existingLayout, C.LAYOUT_PRESETS.AUTO);
    }

    const meta = resolveLayoutCanvasMeta(existingLayout);
    const { canvasWidth, canvasHeight } = meta;

    const entryMap = new Map(entries.map((e) => [e.crop.id, e]));
    const existingItemMap = new Map(existingLayout.items.map((it) => [it.cropId, it]));

    const activePrevCount = existingLayout.items.filter((it) => entryMap.has(it.cropId)).length;
    if (activePrevCount === 1 && entries.length === 2) {
      return buildAutoLayoutFromEntries(entries, existingLayout, C.LAYOUT_PRESETS.HORIZONTAL);
    }

    const refScale = computeReferenceScale(existingLayout.items, entryMap, canvasWidth);
    const state = { maxZ: 0, maxRightNorm: 0 };
    existingLayout.items.forEach((it) => {
      if (it.zIndex > state.maxZ) state.maxZ = it.zIndex;
      if (entryMap.has(it.cropId)) {
        state.maxRightNorm = Math.max(state.maxRightNorm, it.x + it.w);
      }
    });

    const items = [];
    entries.forEach((entry, idx) => {
      const { crop, sourceId, videoWidth, videoHeight } = entry;
      const prev = existingItemMap.get(crop.id);
      if (prev) {
        const nextItem = {
          ...prev,
          sourceId: sourceId || prev.sourceId || null,
          shape: crop.shape || prev.shape || C.CROP_SHAPES.RECT
        };
        if (nextItem.lockAspect) {
          preserveItemAspect(nextItem, crop, videoWidth, videoHeight, canvasWidth, canvasHeight);
        }
        items.push(nextItem);
      } else {
        const rect = computeNewItemRect(
          crop, videoWidth, videoHeight, canvasWidth, canvasHeight, refScale, state, idx, entries.length
        );
        items.push(
          createLayoutItem({
            crop,
            sourceId,
            rect,
            zIndex: ++state.maxZ
          })
        );
      }
    });

    return {
      ...meta,
      items: items.filter((it) => entryMap.has(it.cropId))
    };
  }

  function syncPipLayoutWithCrops(crops, videoWidth, videoHeight, existingLayout) {
    const entries = (crops || []).map((crop) => ({
      crop,
      sourceId: crop.sourceId || null,
      videoWidth: videoWidth || C.VIDEO_DEFAULTS.WIDTH,
      videoHeight: videoHeight || C.VIDEO_DEFAULTS.HEIGHT
    }));
    return syncLayoutWithEntries(entries, existingLayout);
  }

  /**
   * Returns a new sessions map with the given session upserted (preserving createdAt).
   */
  function upsertTabSession(tabSessions, incoming) {
    const next = cloneData(tabSessions || {});
    const prev = next[incoming.sourceId];
    next[incoming.sourceId] = {
      ...cloneData(incoming),
      createdAt: prev?.createdAt || incoming.updatedAt || Date.now()
    };
    return next;
  }

  /**
   * Returns a new sessions map without the specified sourceId.
   */
  function removeTabSessionById(tabSessions, sourceId) {
    const next = cloneData(tabSessions || {});
    const existed = Boolean(sourceId && next[sourceId]);
    if (existed) delete next[sourceId];
    return { tabSessions: next, changed: existed };
  }

  /**
   * Returns a new sessions map without any sessions belonging to tabId.
   */
  function removeTabSessionsByTabId(tabSessions, tabId) {
    const next = cloneData(tabSessions || {});
    let changed = false;
    for (const [sid, sess] of Object.entries(next)) {
      if (sess.tabId === tabId) {
        delete next[sid];
        changed = true;
      }
    }
    return { tabSessions: next, changed };
  }

  global.ClipViewLayout = {
    flattenTabSessions,
    buildAutoLayoutFromEntries,
    buildAutoPipLayout,
    syncLayoutWithEntries,
    syncPipLayoutWithCrops,
    upsertTabSession,
    removeTabSessionById,
    removeTabSessionsByTabId
  };
})(typeof self !== 'undefined' ? self : window);
