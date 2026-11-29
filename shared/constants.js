(function (global) {
  'use strict';

  const CROP_COLORS = [
    '#6366f1', // indigo
    '#ec4899', // pink
    '#10b981', // emerald
    '#f59e0b', // amber
    '#06b6d4', // cyan
    '#8b5cf6', // violet
    '#ef4444', // red
    '#84cc16'  // lime
  ];

  const DEFAULT_SETTINGS = {
    settingsVersion: 2,
    pickerShortcut: {
      code: 'KeyC',
      key: 'c',
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false
    },
    pipShortcut: {
      code: 'KeyP',
      key: 'p',
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false
    },
    resetShortcut: {
      code: 'KeyR',
      key: 'r',
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false
    },
    defaultFitMode: 'contain', // 'contain' | 'cover'
    showControlPill: false,
    autoLoadSitePreset: true
  };

  const DEFAULT_PIP_CANVAS = {
    canvasWidth: 800,
    canvasHeight: 450,
    bgColor: '#0b0d14',
    snapGrid: true
  };

  function generateId(prefix = 'crop') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function formatShortcut(sc) {
    if (!sc || !sc.code) return '미설정';
    const parts = [];
    if (sc.ctrlKey) parts.push('Ctrl');
    if (sc.altKey) parts.push('Alt');
    if (sc.shiftKey) parts.push('Shift');
    if (sc.metaKey) parts.push('Win/Cmd');

    let keyLabel = sc.key || sc.code;
    if (sc.code.startsWith('Key')) {
      keyLabel = sc.code.slice(3);
    } else if (sc.code.startsWith('Digit')) {
      keyLabel = sc.code.slice(5);
    } else if (sc.code === 'Space') {
      keyLabel = 'Space';
    } else if (keyLabel.length === 1) {
      keyLabel = keyLabel.toUpperCase();
    }
    parts.push(keyLabel);
    return parts.join('+');
  }

  function matchesShortcut(event, sc) {
    if (!sc || !sc.code) return false;
    return (
      event.code === sc.code &&
      Boolean(event.altKey) === Boolean(sc.altKey) &&
      Boolean(event.shiftKey) === Boolean(sc.shiftKey) &&
      Boolean(event.ctrlKey) === Boolean(sc.ctrlKey) &&
      Boolean(event.metaKey) === Boolean(sc.metaKey)
    );
  }

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (target.isContentEditable) return true;
    return false;
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /**
   * Computes true pixel aspect ratio of a crop on a video.
   */
  function getCropAspectRatio(crop, videoWidth, videoHeight) {
    const vw = videoWidth || 1920;
    const vh = videoHeight || 1080;
    const pw = Math.max(1, (crop.w || 0.25) * vw);
    const ph = Math.max(1, (crop.h || 0.25) * vh);
    return pw / ph;
  }

  function fitBoxNormalized(boxX, boxY, boxW, boxH, cropAspect, canvasWidth, canvasHeight) {
    const boxPixelW = boxW * canvasWidth;
    const boxPixelH = boxH * canvasHeight;
    const boxAspect = boxPixelW / Math.max(1, boxPixelH);

    let wNorm, hNorm;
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
      w: clamp(wNorm, 0.05, 1),
      h: clamp(hNorm, 0.05, 1)
    };
  }

  /**
   * Flattens tabSessions map into an ordered list of crop entries with owning video dimensions.
   */
  function flattenTabSessions(tabSessions) {
    const sessions = Object.values(tabSessions || {}).sort((a, b) => (a.createdAt || a.updatedAt || 0) - (b.createdAt || b.updatedAt || 0));
    const entries = [];
    for (const sess of sessions) {
      const vw = sess.videoWidth || 1920;
      const vh = sess.videoHeight || 1080;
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
   * Auto-arranges a list of { crop, sourceId, videoWidth, videoHeight } entries.
   */
  function buildAutoLayoutFromEntries(entries, existingLayout, presetMode = 'auto') {
    const canvasWidth = existingLayout?.canvasWidth || DEFAULT_PIP_CANVAS.canvasWidth;
    const canvasHeight = existingLayout?.canvasHeight || DEFAULT_PIP_CANVAS.canvasHeight;
    const bgColor = existingLayout?.bgColor || DEFAULT_PIP_CANVAS.bgColor;
    const snapGrid = existingLayout?.snapGrid !== undefined ? existingLayout.snapGrid : true;

    if (!entries || entries.length === 0) {
      return { canvasWidth, canvasHeight, bgColor, snapGrid, items: [] };
    }

    const items = [];
    const n = entries.length;

    if (n === 1) {
      const { crop, sourceId, videoWidth, videoHeight } = entries[0];
      const ar = getCropAspectRatio(crop, videoWidth, videoHeight);
      const rect = fitBoxNormalized(0, 0, 1, 1, ar, canvasWidth, canvasHeight);
      items.push({
        cropId: crop.id,
        sourceId,
        ...rect,
        zIndex: 1,
        lockAspect: true,
        visible: true,
        shape: crop.shape || 'rect',
        borderRadius: crop.shape === 'rounded' ? 16 : 0
      });
    } else if (presetMode === 'pip-corner' && n >= 2) {
      const main = entries[0];
      const mainRect = fitBoxNormalized(
        0, 0, 1, 1,
        getCropAspectRatio(main.crop, main.videoWidth, main.videoHeight),
        canvasWidth,
        canvasHeight
      );
      items.push({
        cropId: main.crop.id,
        sourceId: main.sourceId,
        ...mainRect,
        zIndex: 1,
        lockAspect: true,
        visible: true,
        shape: main.crop.shape || 'rect',
        borderRadius: main.crop.shape === 'rounded' ? 12 : 0
      });

      const subW = 0.28;
      const subH = 0.28;
      const margin = 0.03;
      entries.slice(1).forEach((entry, idx) => {
        const ar = getCropAspectRatio(entry.crop, entry.videoWidth, entry.videoHeight);
        const slotX = 1 - margin - subW - idx * (subW + 0.02);
        const slotY = 1 - margin - subH;
        const rect = fitBoxNormalized(Math.max(margin, slotX), slotY, subW, subH, ar, canvasWidth, canvasHeight);
        items.push({
          cropId: entry.crop.id,
          sourceId: entry.sourceId,
          ...rect,
          zIndex: idx + 2,
          lockAspect: true,
          visible: true,
          shape: entry.crop.shape || 'rounded',
          borderRadius: entry.crop.shape === 'rect' ? 0 : 14
        });
      });
    } else if (presetMode === 'horizontal' || (presetMode === 'auto' && n >= 2 && n <= 3)) {
      // Uniform pixel scale so each crop's size on the PiP board reflects its actual cropped pixel size
      const padX = Math.round(canvasWidth * 0.025);
      const padY = Math.round(canvasHeight * 0.03);
      const gapPx = Math.round(canvasWidth * 0.02);

      const rawSizes = entries.map((e) => ({
        pw: Math.max(1, (e.crop.w || 0.25) * (e.videoWidth || 1920)),
        ph: Math.max(1, (e.crop.h || 0.25) * (e.videoHeight || 1080))
      }));
      const totalRawW = rawSizes.reduce((s, r) => s + r.pw, 0);
      const maxRawH = rawSizes.reduce((m, r) => Math.max(m, r.ph), 1);

      const availW = Math.max(100, canvasWidth - padX * 2 - gapPx * (n - 1));
      const availH = Math.max(100, canvasHeight - padY * 2);
      const scale = Math.min(availW / totalRawW, availH / maxRawH);

      const scaledW = rawSizes.map((r) => r.pw * scale);
      const scaledH = rawSizes.map((r) => r.ph * scale);
      const groupW = scaledW.reduce((s, w) => s + w, 0) + gapPx * (n - 1);
      let cursorX = (canvasWidth - groupW) / 2;

      entries.forEach((entry, idx) => {
        const wPx = scaledW[idx];
        const hPx = scaledH[idx];
        const xPx = cursorX;
        const yPx = (canvasHeight - hPx) / 2;
        cursorX += wPx + gapPx;

        items.push({
          cropId: entry.crop.id,
          sourceId: entry.sourceId,
          x: clamp(xPx / canvasWidth, 0, 1),
          y: clamp(yPx / canvasHeight, 0, 1),
          w: clamp(wPx / canvasWidth, 0.05, 1),
          h: clamp(hPx / canvasHeight, 0.05, 1),
          zIndex: idx + 1,
          lockAspect: true,
          visible: true,
          shape: entry.crop.shape || 'rect',
          borderRadius: entry.crop.shape === 'rounded' ? 14 : 0
        });
      });
    } else if (presetMode === 'vertical') {
      const padX = Math.round(canvasWidth * 0.03);
      const padY = Math.round(canvasHeight * 0.025);
      const gapPx = Math.round(canvasHeight * 0.02);

      const rawSizes = entries.map((e) => ({
        pw: Math.max(1, (e.crop.w || 0.25) * (e.videoWidth || 1920)),
        ph: Math.max(1, (e.crop.h || 0.25) * (e.videoHeight || 1080))
      }));
      const maxRawW = rawSizes.reduce((m, r) => Math.max(m, r.pw), 1);
      const totalRawH = rawSizes.reduce((s, r) => s + r.ph, 0);

      const availW = Math.max(100, canvasWidth - padX * 2);
      const availH = Math.max(100, canvasHeight - padY * 2 - gapPx * (n - 1));
      const scale = Math.min(availW / maxRawW, availH / totalRawH);

      const scaledW = rawSizes.map((r) => r.pw * scale);
      const scaledH = rawSizes.map((r) => r.ph * scale);
      const groupH = scaledH.reduce((s, h) => s + h, 0) + gapPx * (n - 1);
      let cursorY = (canvasHeight - groupH) / 2;

      entries.forEach((entry, idx) => {
        const wPx = scaledW[idx];
        const hPx = scaledH[idx];
        const xPx = (canvasWidth - wPx) / 2;
        const yPx = cursorY;
        cursorY += hPx + gapPx;

        items.push({
          cropId: entry.crop.id,
          sourceId: entry.sourceId,
          x: clamp(xPx / canvasWidth, 0, 1),
          y: clamp(yPx / canvasHeight, 0, 1),
          w: clamp(wPx / canvasWidth, 0.05, 1),
          h: clamp(hPx / canvasHeight, 0.05, 1),
          zIndex: idx + 1,
          lockAspect: true,
          visible: true,
          shape: entry.crop.shape || 'rect',
          borderRadius: entry.crop.shape === 'rounded' ? 14 : 0
        });
      });
    } else {
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const gap = 0.015;
      const cellW = (1 - gap * (cols + 1)) / cols;
      const cellH = (1 - gap * (rows + 1)) / rows;
      entries.forEach((entry, idx) => {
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
        items.push({
          cropId: entry.crop.id,
          sourceId: entry.sourceId,
          ...rect,
          zIndex: idx + 1,
          lockAspect: true,
          visible: true,
          shape: entry.crop.shape || 'rect',
          borderRadius: entry.crop.shape === 'rounded' ? 14 : 0
        });
      });
    }

    return {
      canvasWidth,
      canvasHeight,
      bgColor,
      snapGrid,
      items
    };
  }

  function buildAutoPipLayout(crops, videoWidth, videoHeight, existingLayout, presetMode = 'auto') {
    const entries = (crops || []).map((crop) => ({
      crop,
      sourceId: crop.sourceId || null,
      videoWidth: videoWidth || 1920,
      videoHeight: videoHeight || 1080
    }));
    return buildAutoLayoutFromEntries(entries, existingLayout, presetMode);
  }

  /**
   * Syncs a layout against multi-tab entries (preserves existing crop positions, auto-places new crops cleanly).
   */
  function syncLayoutWithEntries(entries, existingLayout) {
    if (!existingLayout || !Array.isArray(existingLayout.items) || existingLayout.items.length === 0) {
      return buildAutoLayoutFromEntries(entries, existingLayout, 'auto');
    }

    const canvasWidth = existingLayout.canvasWidth || DEFAULT_PIP_CANVAS.canvasWidth;
    const canvasHeight = existingLayout.canvasHeight || DEFAULT_PIP_CANVAS.canvasHeight;
    const bgColor = existingLayout.bgColor || DEFAULT_PIP_CANVAS.bgColor;
    const snapGrid = existingLayout.snapGrid !== undefined ? existingLayout.snapGrid : true;

    const entryMap = new Map(entries.map((e) => [e.crop.id, e]));
    const existingItemMap = new Map(existingLayout.items.map((it) => [it.cropId, it]));

    // When going from 1 item -> 2 items, auto-tile both cleanly with uniform relative scale
    const activePrevCount = existingLayout.items.filter((it) => entryMap.has(it.cropId)).length;
    if (activePrevCount === 1 && entries.length === 2) {
      return buildAutoLayoutFromEntries(entries, existingLayout, 'horizontal');
    }

    // Compute average pixel-to-canvas scale of existing items so newly added crops match real relative size
    let scaleSum = 0;
    let scaleCount = 0;
    for (const prev of existingLayout.items) {
      const e = entryMap.get(prev.cropId);
      if (!e) continue;
      const rawW = Math.max(1, (e.crop.w || 0.25) * (e.videoWidth || 1920));
      scaleSum += (prev.w * canvasWidth) / rawW;
      scaleCount += 1;
    }
    const refScale = scaleCount > 0 ? scaleSum / scaleCount : 0.4;

    const items = [];
    let maxZ = 0;
    let maxRightNorm = 0;
    existingLayout.items.forEach((it) => {
      if (it.zIndex > maxZ) maxZ = it.zIndex;
      if (entryMap.has(it.cropId)) {
        maxRightNorm = Math.max(maxRightNorm, it.x + it.w);
      }
    });

    entries.forEach((entry, idx) => {
      const { crop, sourceId, videoWidth, videoHeight } = entry;
      const prev = existingItemMap.get(crop.id);
      if (prev) {
        const nextItem = {
          ...prev,
          sourceId: sourceId || prev.sourceId || null,
          shape: crop.shape || prev.shape || 'rect'
        };
        if (nextItem.lockAspect) {
          const ar = getCropAspectRatio(crop, videoWidth, videoHeight);
          const curWpx = nextItem.w * canvasWidth;
          const newHpx = curWpx / ar;
          let newH = newHpx / canvasHeight;
          let newW = nextItem.w;
          if (newH > 1) {
            newH = 1;
            newW = (canvasHeight / canvasWidth) * ar;
          }
          nextItem.w = clamp(newW, 0.05, 1);
          nextItem.h = clamp(newH, 0.05, 1);
          nextItem.x = clamp(nextItem.x, 0, 1 - nextItem.w);
          nextItem.y = clamp(nextItem.y, 0, 1 - nextItem.h);
        }
        items.push(nextItem);
      } else {
        const rawW = Math.max(1, (crop.w || 0.25) * (videoWidth || 1920));
        const rawH = Math.max(1, (crop.h || 0.25) * (videoHeight || 1080));
        const ar = rawW / rawH;

        let wPx = rawW * refScale;
        let hPx = rawH * refScale;

        // Clamp within 90% of canvas while preserving aspect ratio
        if (hPx > canvasHeight * 0.9) {
          hPx = canvasHeight * 0.9;
          wPx = hPx * ar;
        }
        if (wPx > canvasWidth * 0.9) {
          wPx = canvasWidth * 0.9;
          hPx = wPx / ar;
        }
        // Ensure visible minimum size
        if (wPx < 80 && hPx < 80) {
          if (ar >= 1) {
            wPx = 120;
            hPx = 120 / ar;
          } else {
            hPx = 120;
            wPx = 120 * ar;
          }
        }

        const wNorm = clamp(wPx / canvasWidth, 0.06, 0.96);
        const hNorm = clamp(hPx / canvasHeight, 0.06, 0.96);
        const placeX = maxRightNorm + 0.02 + wNorm <= 0.98
          ? maxRightNorm + 0.02
          : clamp(1 - wNorm - 0.03 - (idx % 3) * 0.03, 0.02, 1 - wNorm);
        const placeY = clamp((1 - hNorm) / 2, 0.02, 1 - hNorm);
        maxRightNorm = Math.max(maxRightNorm, placeX + wNorm);

        items.push({
          cropId: crop.id,
          sourceId,
          x: entries.length === 1 ? (1 - wNorm) / 2 : placeX,
          y: entries.length === 1 ? (1 - hNorm) / 2 : placeY,
          w: wNorm,
          h: hNorm,
          zIndex: ++maxZ,
          lockAspect: true,
          visible: true,
          shape: crop.shape || 'rect',
          borderRadius: crop.shape === 'rounded' ? 14 : 0
        });
      }
    });

    return {
      canvasWidth,
      canvasHeight,
      bgColor,
      snapGrid,
      items: items.filter((it) => entryMap.has(it.cropId))
    };
  }

  function syncPipLayoutWithCrops(crops, videoWidth, videoHeight, existingLayout) {
    const entries = (crops || []).map((crop) => ({
      crop,
      sourceId: crop.sourceId || null,
      videoWidth: videoWidth || 1920,
      videoHeight: videoHeight || 1080
    }));
    return syncLayoutWithEntries(entries, existingLayout);
  }

  function getSitePresetKey(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.hostname.includes('youtube.com')) {
        const v = u.searchParams.get('v');
        if (v) return `${u.origin}/watch?v=${v}`;
        return `${u.origin}${u.pathname}`;
      }
      return `${u.origin}${u.pathname}`;
    } catch {
      return rawUrl || 'default';
    }
  }

  global.ClipViewShared = {
    CROP_COLORS,
    DEFAULT_SETTINGS,
    DEFAULT_PIP_CANVAS,
    generateId,
    formatShortcut,
    matchesShortcut,
    isEditableTarget,
    clamp,
    getCropAspectRatio,
    flattenTabSessions,
    buildAutoLayoutFromEntries,
    buildAutoPipLayout,
    syncLayoutWithEntries,
    syncPipLayoutWithCrops,
    getSitePresetKey
  };
})(typeof self !== 'undefined' ? self : window);
