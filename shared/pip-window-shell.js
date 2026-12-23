/**
 * Layer 2 — Reusable Document Picture-in-Picture Window Shell.
 * Encapsulates PiP window styling, canvas DPR sizing, HUD mounting,
 * and interactive layout edit overlay (drag/resize).
 * Zero dependency on raw source videos, WebRTC, or chrome.storage.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewGeometry.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp } = global.ClipViewUtils;
  const { computeFitRect, getCropAspectRatio, resizeBottomRightCorner } = global.ClipViewGeometry;

  const PIP_SHELL_STYLES = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: ${C.COLORS.STAGE_BG};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      user-select: none;
    }
    .pip-stage {
      position: relative; width: 100%; height: 100%;
      display: flex; align-items: center; justify-content: center;
    }
    canvas { width: 100%; height: 100%; display: block; object-fit: contain; }
    .pip-hud {
      position: fixed; top: 8px; left: 50%; transform: translateX(-50%);
      display: flex; align-items: center; gap: 6px; flex-wrap: wrap; max-width: 94%;
      padding: 5px 9px; background: rgba(15, 18, 28, 0.88);
      border: 1px solid rgba(255,255,255,0.14); border-radius: 999px;
      backdrop-filter: blur(10px); opacity: 0; transition: opacity 0.16s ease; z-index: 30;
    }
    body:hover .pip-hud, body.editing .pip-hud { opacity: 1; }
    .pip-btn {
      border: none; background: rgba(255,255,255,0.1); color: #eef2ff;
      font-size: 11px; font-weight: 600; padding: 4px 9px; border-radius: 999px;
      cursor: pointer; white-space: nowrap;
    }
    .pip-btn:hover { background: rgba(255,255,255,0.2); }
    .pip-btn.is-active { background: #6366f1; color: #fff; }
    .pip-edit-layer { position: fixed; inset: 0; z-index: 20; display: none; }
    body.editing .pip-edit-layer { display: block; }
    .pip-edit-box {
      position: absolute; border: 2px dashed #818cf8; background: rgba(99,102,241,0.14);
      cursor: move;
    }
    .pip-edit-label {
      position: absolute; top: 4px; left: 4px; background: rgba(15,18,28,0.85);
      color: #fff; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px;
      pointer-events: none;
    }
    .pip-edit-handle {
      position: absolute; width: 10px; height: 10px; right: -5px; bottom: -5px;
      background: #fff; border: 2px solid #6366f1; border-radius: 2px; cursor: nwse-resize;
    }
  `;

  function computePipWindowSize(baseW, baseH, { scale, minW, maxW, minH, maxH }) {
    const w = baseW || C.DEFAULT_PIP_CANVAS.canvasWidth;
    const h = baseH || C.DEFAULT_PIP_CANVAS.canvasHeight;
    const ar = w / h;
    const targetW = Math.round(clamp(w * scale, minW, maxW));
    const targetH = Math.round(clamp(targetW / ar, minH, maxH));
    return { width: targetW, height: targetH };
  }

  class DocumentPipShell {
    constructor() {
      this.pipWindow = null;
      this.canvas = null;
      this.ctx = null;
      this.editOverlay = null;
      this.rafId = null;
      this.isEditing = false;
      this.dragState = null;
      this.active = false;
      this.options = null;
    }

    isOpen() {
      return this.active && Boolean(this.pipWindow) && !this.pipWindow.closed;
    }

    isDragging() {
      return Boolean(this.dragState);
    }

    getDocument() {
      return this.pipWindow ? this.pipWindow.document : null;
    }

    /**
     * Opens a Document PiP window with standardized HUD, canvas, and edit overlay.
     */
    async open({
      title,
      windowSize,
      hudButtons = [],
      getLayout,
      getEntries,
      onItemDragMove,
      onItemDragEnd,
      onRenderFrame,
      onClose
    }) {
      this.close(false);

      const pipWin = await global.documentPictureInPicture.requestWindow(windowSize);
      this.pipWindow = pipWin;
      this.active = true;
      this.isEditing = false;
      this.dragState = null;
      this.options = {
        getLayout,
        getEntries,
        onItemDragMove,
        onItemDragEnd,
        onRenderFrame,
        onClose
      };

      const doc = pipWin.document;
      doc.title = title;

      const style = doc.createElement('style');
      style.textContent = PIP_SHELL_STYLES;
      doc.head.appendChild(style);

      const stage = doc.createElement('div');
      stage.className = 'pip-stage';
      const canvas = doc.createElement('canvas');
      stage.appendChild(canvas);

      const hud = doc.createElement('div');
      hud.className = 'pip-hud';
      this._buildHudButtons(doc, hud, hudButtons);

      const editOverlay = doc.createElement('div');
      editOverlay.className = 'pip-edit-layer';

      doc.body.appendChild(stage);
      doc.body.appendChild(hud);
      doc.body.appendChild(editOverlay);

      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.editOverlay = editOverlay;

      this.resizeCanvas();
      this._bindEditEvents(doc, editOverlay);

      pipWin.addEventListener('resize', () => this.resizeCanvas());
      pipWin.addEventListener('pagehide', () => this.close(true));

      const loop = () => {
        if (!this.isOpen()) return;
        this.options.onRenderFrame({
          ctx: this.ctx,
          width: this.canvas.width,
          height: this.canvas.height
        });
        this.rafId = this.pipWindow.requestAnimationFrame(loop);
      };
      this.rafId = pipWin.requestAnimationFrame(loop);

      return pipWin;
    }

    _buildHudButtons(doc, hud, buttons) {
      for (const def of buttons) {
        const btn = doc.createElement('button');
        btn.className = 'pip-btn';
        btn.textContent = def.label;
        if (def.title) btn.title = def.title;
        if (def.toggleEdit) {
          btn.addEventListener('click', () => this.toggleEditMode(btn));
        } else if (typeof def.onClick === 'function') {
          btn.addEventListener('click', () => def.onClick(btn));
        }
        hud.appendChild(btn);
      }
    }

    toggleEditMode(toggleBtn) {
      if (!this.pipWindow) return;
      this.isEditing = !this.isEditing;
      this.pipWindow.document.body.classList.toggle('editing', this.isEditing);
      if (toggleBtn) toggleBtn.classList.toggle('is-active', this.isEditing);
      if (this.isEditing) this.renderEditBoxes();
    }

    resizeCanvas() {
      if (!this.pipWindow || !this.canvas) return;
      const dpr = Math.min(this.pipWindow.devicePixelRatio || 1, C.CANVAS_LIMITS.MAX_DPR);
      this.canvas.width = Math.max(C.CANVAS_LIMITS.MIN_CANVAS_DIM, Math.round(this.pipWindow.innerWidth * dpr));
      this.canvas.height = Math.max(C.CANVAS_LIMITS.MIN_CANVAS_DIM, Math.round(this.pipWindow.innerHeight * dpr));
    }

    _getStageRect() {
      if (!this.pipWindow) return { x: 0, y: 0, w: 1, h: 1 };
      const layout = this.options.getLayout();
      const layoutW = layout?.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth;
      const layoutH = layout?.canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight;
      return computeFitRect(
        layoutW / layoutH,
        this.pipWindow.innerWidth || 1,
        this.pipWindow.innerHeight || 1,
        C.FIT_MODES.CONTAIN
      );
    }

    renderEditBoxes() {
      if (!this.editOverlay || !this.pipWindow || !this.options) return;
      const layout = this.options.getLayout();
      if (!layout) return;

      this.editOverlay.innerHTML = '';
      const stage = this._getStageRect();
      const entryMap = new Map(this.options.getEntries().map((e, idx) => [e.crop.id, { ...e, idx }]));
      const doc = this.pipWindow.document;

      for (const item of layout.items || []) {
        const entry = entryMap.get(item.cropId);
        if (!entry || item.visible === false) continue;

        const box = doc.createElement('div');
        box.className = 'pip-edit-box';
        box.dataset.cropId = item.cropId;
        box.style.left = `${stage.x + item.x * stage.w}px`;
        box.style.top = `${stage.y + item.y * stage.h}px`;
        box.style.width = `${item.w * stage.w}px`;
        box.style.height = `${item.h * stage.h}px`;

        const label = doc.createElement('div');
        label.className = 'pip-edit-label';
        label.textContent = `#${entry.idx + 1} ${entry.crop.label || ''}`;

        const handle = doc.createElement('div');
        handle.className = 'pip-edit-handle';
        handle.dataset.resizeId = item.cropId;

        box.appendChild(label);
        box.appendChild(handle);
        this.editOverlay.appendChild(box);
      }
    }

    _bindEditEvents(doc, overlay) {
      overlay.addEventListener('pointerdown', (e) => {
        const resizeEl = e.target.closest('[data-resize-id]');
        const boxEl = e.target.closest('[data-crop-id]');
        if (!resizeEl && !boxEl) return;

        const layout = this.options.getLayout();
        const cropId = resizeEl ? resizeEl.dataset.resizeId : boxEl.dataset.cropId;
        const item = layout?.items?.find((it) => it.cropId === cropId);
        if (!item) return;

        e.preventDefault();
        this.dragState = {
          mode: resizeEl ? 'resize' : 'move',
          cropId,
          startX: e.clientX,
          startY: e.clientY,
          orig: { ...item }
        };
      });

      doc.addEventListener('pointermove', (e) => {
        if (!this.dragState || !this.options) return;
        const layout = this.options.getLayout();
        if (!layout) return;

        const stage = this._getStageRect();
        const dx = (e.clientX - this.dragState.startX) / stage.w;
        const dy = (e.clientY - this.dragState.startY) / stage.h;
        const item = layout.items.find((it) => it.cropId === this.dragState.cropId);
        if (!item) return;

        let patch;
        if (this.dragState.mode === 'move') {
          patch = {
            x: clamp(this.dragState.orig.x + dx, 0, 1 - item.w),
            y: clamp(this.dragState.orig.y + dy, 0, 1 - item.h)
          };
        } else {
          const entry = this.options.getEntries().find((en) => en.crop.id === this.dragState.cropId);
          const cropAspect = entry
            ? getCropAspectRatio(entry.crop, entry.videoWidth, entry.videoHeight)
            : null;
          patch = resizeBottomRightCorner({
            orig: this.dragState.orig,
            dx,
            dy,
            minSize: C.LAYOUT_CONFIG.PIP_EDIT_MIN_SIZE,
            lockAspect: Boolean(item.lockAspect),
            cropAspect,
            canvasWidth: layout.canvasWidth,
            canvasHeight: layout.canvasHeight
          });
        }

        if (typeof this.options.onItemDragMove === 'function') {
          this.options.onItemDragMove(this.dragState.cropId, patch);
        }
        this.renderEditBoxes();
      });

      doc.addEventListener('pointerup', () => {
        if (!this.dragState) return;
        this.dragState = null;
        if (typeof this.options?.onItemDragEnd === 'function') {
          this.options.onItemDragEnd();
        }
      });
    }

    close(notify = true) {
      if (!this.active && !this.pipWindow) return;
      const onClose = this.options?.onClose;
      this.active = false;
      this.isEditing = false;
      this.dragState = null;

      if (this.rafId && this.pipWindow && !this.pipWindow.closed) {
        this.pipWindow.cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;

      if (this.pipWindow && !this.pipWindow.closed) {
        try {
          this.pipWindow.close();
        } catch {}
      }
      this.pipWindow = null;
      this.canvas = null;
      this.ctx = null;
      this.editOverlay = null;
      this.options = null;

      if (notify && typeof onClose === 'function') {
        onClose();
      }
    }
  }

  global.ClipViewPipShell = {
    DocumentPipShell,
    computePipWindowSize
  };
})(typeof self !== 'undefined' ? self : window);
