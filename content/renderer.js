(function (global) {
  'use strict';

  const Shared = global.ClipViewShared;

  function applyShapeClip(ctx, x, y, w, h, shape, radiusPx = 14) {
    ctx.beginPath();
    if (shape === 'circle') {
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
    } else if (shape === 'rounded' && ctx.roundRect) {
      const r = Math.min(radiusPx, w / 2, h / 2);
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
    ctx.clip();
  }

  /**
   * Shared high-precision crop compositor used by both in-place renderer and PiP window.
   */
  function drawCropsFrame({
    ctx,
    canvasWidth,
    canvasHeight,
    sourceVideo,
    crops,
    pipLayout,
    focusIndex = 0,
    fitMode = 'contain'
  }) {
    if (!ctx || !sourceVideo || sourceVideo.readyState < 2) return;
    const vw = sourceVideo.videoWidth;
    const vh = sourceVideo.videoHeight;
    if (!vw || !vh || canvasWidth < 2 || canvasHeight < 2) return;

    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    // Single crop focus mode (or 1 crop active)
    if (crops.length === 1 || (focusIndex >= 0 && focusIndex < crops.length)) {
      const crop = crops[crops.length === 1 ? 0 : focusIndex];
      if (!crop) return;

      ctx.fillStyle = '#070910';
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);

      const sx = crop.x * vw;
      const sy = crop.y * vh;
      const sw = Math.max(1, crop.w * vw);
      const sh = Math.max(1, crop.h * vh);

      const cropAr = sw / sh;
      const dstAr = canvasWidth / canvasHeight;

      let dx = 0, dy = 0, dw = canvasWidth, dh = canvasHeight;
      if (fitMode === 'cover') {
        if (cropAr > dstAr) {
          dh = canvasHeight;
          dw = dh * cropAr;
          dx = (canvasWidth - dw) / 2;
        } else {
          dw = canvasWidth;
          dh = dw / cropAr;
          dy = (canvasHeight - dh) / 2;
        }
      } else {
        // contain
        if (cropAr > dstAr) {
          dw = canvasWidth;
          dh = dw / cropAr;
          dy = (canvasHeight - dh) / 2;
        } else {
          dh = canvasHeight;
          dw = dh * cropAr;
          dx = (canvasWidth - dw) / 2;
        }
      }

      ctx.save();
      const shape = crop.shape || 'rect';
      if (shape !== 'rect') {
        applyShapeClip(ctx, dx, dy, dw, dh, shape, Math.min(28, dw * 0.06, dh * 0.06));
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      try {
        ctx.drawImage(sourceVideo, sx, sy, sw, sh, dx, dy, dw, dh);
      } catch {
        // Ignore transient decode errors
      }
      ctx.restore();
      return;
    }

    // Multi-crop composite layout mode
    const layout = pipLayout && Array.isArray(pipLayout.items) && pipLayout.items.length > 0
      ? pipLayout
      : Shared.buildAutoPipLayout(crops, vw, vh, null, 'auto');

    ctx.fillStyle = layout.bgColor || '#0b0d14';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const layoutW = layout.canvasWidth || 800;
    const layoutH = layout.canvasHeight || 450;
    const layoutAr = layoutW / layoutH;
    const dstAr = canvasWidth / canvasHeight;

    let stageW = canvasWidth;
    let stageH = canvasHeight;
    let stageX = 0;
    let stageY = 0;
    if (layoutAr > dstAr) {
      stageW = canvasWidth;
      stageH = stageW / layoutAr;
      stageY = (canvasHeight - stageH) / 2;
    } else {
      stageH = canvasHeight;
      stageW = stageH * layoutAr;
      stageX = (canvasWidth - stageW) / 2;
    }

    const cropMap = new Map(crops.map((c) => [c.id, c]));
    const sortedItems = [...layout.items]
      .filter((it) => it.visible !== false && cropMap.has(it.cropId))
      .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (const item of sortedItems) {
      const crop = cropMap.get(item.cropId);
      const sx = crop.x * vw;
      const sy = crop.y * vh;
      const sw = Math.max(1, crop.w * vw);
      const sh = Math.max(1, crop.h * vh);

      const dx = stageX + item.x * stageW;
      const dy = stageY + item.y * stageH;
      const dw = Math.max(2, item.w * stageW);
      const dh = Math.max(2, item.h * stageH);

      const shape = item.shape || crop.shape || 'rect';
      const radiusScale = stageW / layoutW;
      const radiusPx = (item.borderRadius || 14) * radiusScale;

      ctx.save();
      applyShapeClip(ctx, dx, dy, dw, dh, shape, radiusPx);
      try {
        ctx.drawImage(sourceVideo, sx, sy, sw, sh, dx, dy, dw, dh);
      } catch {
        // Ignore transient decode errors
      }
      ctx.restore();
    }
  }

  class InPlaceRenderer {
    constructor() {
      this.active = false;
      this.video = null;
      this.crops = [];
      this.pipLayout = null;
      this.focusIndex = 0; // -1 for multi-crop composite, >=0 for single crop focus
      this.fitMode = 'contain';
      this.showControlPill = true;

      this.canvas = null;
      this.ctx = null;
      this.mountContainer = null;
      this.pill = null;
      this.parentModifiedPos = null;
      this.prevParentPosition = '';
      this.parentModifiedIso = null;
      this.prevParentIsolation = '';
      this.vfcHandle = null;
      this.rafHandle = null;
      this.resizeObserver = null;

      this.callbacks = {};
      this._renderLoop = this._renderLoop.bind(this);
      this._syncGeometry = this._syncGeometry.bind(this);
      this._onFullscreenChange = this._onFullscreenChange.bind(this);
    }

    start({
      video,
      crops,
      pipLayout,
      fitMode = 'contain',
      showControlPill = true,
      onEdit,
      onTogglePip,
      onOpenOptions,
      onReset
    }) {
      this.stop();

      this.active = true;
      this.video = video;
      this.crops = crops || [];
      this.pipLayout = pipLayout || null;
      this.focusIndex = this.crops.length > 1 ? -1 : 0;
      this.fitMode = fitMode;
      this.showControlPill = showControlPill;
      this.callbacks = { onEdit, onTogglePip, onOpenOptions, onReset };

      this._mountCanvas();
      this._mountPill();
      this._syncGeometry();

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(this._syncGeometry);
        this.resizeObserver.observe(this.video);
        if (this.mountContainer) {
          this.resizeObserver.observe(this.mountContainer);
        }
      }
      window.addEventListener('resize', this._syncGeometry, true);
      document.addEventListener('fullscreenchange', this._onFullscreenChange, true);

      if (this.ctx && this.canvas) {
        drawCropsFrame({
          ctx: this.ctx,
          canvasWidth: this.canvas.width,
          canvasHeight: this.canvas.height,
          sourceVideo: this.video,
          crops: this.crops,
          pipLayout: this.pipLayout,
          focusIndex: this.focusIndex,
          fitMode: this.fitMode
        });
      }
      this._scheduleNextFrame();
    }

    update({ crops, pipLayout, fitMode, showControlPill, focusIndex }) {
      if (!this.active) return;
      if (crops) {
        this.crops = crops;
        if (this.crops.length <= 1) {
          this.focusIndex = 0;
        } else if (this.focusIndex >= this.crops.length) {
          this.focusIndex = -1;
        }
      }
      if (pipLayout !== undefined) this.pipLayout = pipLayout;
      if (fitMode !== undefined) this.fitMode = fitMode;
      if (focusIndex !== undefined) this.focusIndex = focusIndex;
      if (showControlPill !== undefined) {
        this.showControlPill = showControlPill;
        if (this.showControlPill && !this.pill) {
          this._mountPill();
          this._syncGeometry();
        } else if (!this.showControlPill && this.pill) {
          this.pill.remove();
          this.pill = null;
        }
      }
      this._updatePill();
    }

    stop() {
      if (!this.active) return;
      this.active = false;

      if (this.vfcHandle && this.video && typeof this.video.cancelVideoFrameCallback === 'function') {
        try {
          this.video.cancelVideoFrameCallback(this.vfcHandle);
        } catch {}
      }
      if (this.rafHandle) {
        cancelAnimationFrame(this.rafHandle);
      }
      this.vfcHandle = null;
      this.rafHandle = null;

      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      window.removeEventListener('resize', this._syncGeometry, true);
      document.removeEventListener('fullscreenchange', this._onFullscreenChange, true);

      if (this.video) {
        this.video.classList.remove('clipview-source-hidden');
      }
      if (this.parentModifiedPos) {
        this.parentModifiedPos.style.position = this.prevParentPosition;
        this.parentModifiedPos = null;
      }
      if (this.parentModifiedIso) {
        this.parentModifiedIso.style.isolation = this.prevParentIsolation;
        this.parentModifiedIso = null;
      }
      if (this.canvas) {
        this.canvas.remove();
        this.canvas = null;
        this.ctx = null;
      }
      if (this.pill) {
        this.pill.remove();
        this.pill = null;
      }
      this.mountContainer = null;
      this.video = null;
    }

    _resolveMountTarget() {
      const vRect = this.video.getBoundingClientRect();
      let container = this.video.parentElement;
      let anchor = this.video;

      // Walk past zero-height / display:contents wrappers (e.g., ci.me Video.js/IVS tech wrapper)
      // so we never turn a 0px-tall wrapper into a relative containing block and collapse <video>.
      while (
        container &&
        container !== document.body &&
        container !== document.documentElement
      ) {
        const cs = window.getComputedStyle(container);
        const cRect = container.getBoundingClientRect();
        const isCollapsed =
          cs.display === 'contents' ||
          cRect.width < Math.max(10, vRect.width * 0.5) ||
          cRect.height < Math.max(10, vRect.height * 0.5);

        if (!isCollapsed) break;
        anchor = container;
        container = container.parentElement;
      }

      if (!container) {
        container = document.body || document.documentElement;
        anchor = container.lastElementChild || this.video;
      }
      return { container, anchor };
    }

    _mountCanvas() {
      const { container, anchor } = this._resolveMountTarget();
      if (!container) return;

      this.mountContainer = container;
      const containerStyle = window.getComputedStyle(container);
      if (containerStyle.position === 'static') {
        this.parentModifiedPos = container;
        this.prevParentPosition = container.style.position || '';
        container.style.position = 'relative';
      }

      // If container has no player controls, isolate its stacking context so our canvas
      // never paints above sibling control layers (fixes Chzzk & Twitch player UI visibility).
      const hasUiInsideContainer = Boolean(
        container.querySelector('button, [role="button"], [role="slider"], input')
      );
      const isVideoWrapper =
        container !== document.body &&
        container !== document.documentElement &&
        !hasUiInsideContainer;
      if (isVideoWrapper && containerStyle.isolation !== 'isolate') {
        this.parentModifiedIso = container;
        this.prevParentIsolation = container.style.isolation || '';
        container.style.isolation = 'isolate';
      }

      const canvas = document.createElement('canvas');
      canvas.className = 'clipview-inplace-canvas';
      const videoStyle = window.getComputedStyle(this.video);
      if (videoStyle.zIndex && videoStyle.zIndex !== 'auto') {
        canvas.style.zIndex = videoStyle.zIndex;
      }

      if (anchor && anchor.parentElement === container) {
        anchor.after(canvas);
      } else {
        container.appendChild(canvas);
      }
      this.video.classList.add('clipview-source-hidden');

      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
    }

    _mountPill() {
      if (!this.showControlPill) return;
      const pill = document.createElement('div');
      pill.className = 'clipview-control-pill';
      const container = document.fullscreenElement || document.documentElement;
      container.appendChild(pill);
      this.pill = pill;
      this._updatePill();
    }

    _onFullscreenChange() {
      if (this.pill) {
        const container = document.fullscreenElement || document.documentElement;
        if (this.pill.parentElement !== container) {
          container.appendChild(this.pill);
        }
      }
      setTimeout(this._syncGeometry, 60);
    }

    _updatePill() {
      if (!this.pill) return;
      const hasMulti = this.crops.length > 1;
      const focusButtons = hasMulti
        ? `<button type="button" class="clipview-cp-btn ${this.focusIndex === -1 ? 'is-active' : ''}" data-focus="-1">전체</button>` +
          this.crops
            .map(
              (c, i) =>
                `<button type="button" class="clipview-cp-btn ${this.focusIndex === i ? 'is-active' : ''}" data-focus="${i}">#${i + 1}</button>`
            )
            .join('')
        : '';

      const showFit = this.crops.length === 1 || this.focusIndex >= 0;
      const fitLabel = this.fitMode === 'cover' ? '채움' : '맞춤';

      this.pill.innerHTML = `
        <span class="clipview-cp-brand">ClipView</span>
        ${focusButtons}
        ${showFit ? `<button type="button" class="clipview-cp-btn" data-cmd="fit" title="비율 맞춤 / 꽉 채우기 전환">${fitLabel}</button>` : ''}
        <button type="button" class="clipview-cp-btn" data-cmd="edit">영역 편집</button>
        <button type="button" class="clipview-cp-btn accent" data-cmd="pip">PiP</button>
        <button type="button" class="clipview-cp-btn" data-cmd="options" title="설정 및 PiP 레이아웃">설정</button>
        <button type="button" class="clipview-cp-btn danger" data-cmd="reset" title="크롭 해제">✕</button>
      `;

      this.pill.querySelectorAll('[data-focus]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.focusIndex = Number(btn.dataset.focus);
          this._updatePill();
        });
      });

      this.pill.querySelectorAll('[data-cmd]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cmd = btn.dataset.cmd;
          if (cmd === 'fit') {
            this.fitMode = this.fitMode === 'contain' ? 'cover' : 'contain';
            this._updatePill();
          } else if (cmd === 'edit' && this.callbacks.onEdit) {
            this.callbacks.onEdit();
          } else if (cmd === 'pip' && this.callbacks.onTogglePip) {
            this.callbacks.onTogglePip();
          } else if (cmd === 'options' && this.callbacks.onOpenOptions) {
            this.callbacks.onOpenOptions();
          } else if (cmd === 'reset' && this.callbacks.onReset) {
            this.callbacks.onReset();
          }
        });
      });
    }

    _syncGeometry() {
      if (!this.active || !this.video || !this.canvas) return;
      const container = this.mountContainer || this.video.parentElement;
      if (!container) return;

      const vRect = this.video.getBoundingClientRect();
      const cRect = container.getBoundingClientRect();
      const useContainerBox =
        container !== document.body &&
        container !== document.documentElement &&
        cRect.width >= vRect.width * 0.9 &&
        cRect.height >= vRect.height * 0.9 &&
        cRect.height <= vRect.height * 1.45;

      let cssLeft, cssTop, cssW, cssH;
      if (useContainerBox) {
        cssLeft = 0;
        cssTop = 0;
        cssW = cRect.width;
        cssH = cRect.height;
      } else {
        cssLeft = vRect.left - cRect.left;
        cssTop = vRect.top - cRect.top;
        cssW = vRect.width;
        cssH = vRect.height;
      }

      this.canvas.style.left = `${cssLeft}px`;
      this.canvas.style.top = `${cssTop}px`;
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(2, Math.round(cssW * dpr));
      const targetH = Math.max(2, Math.round(cssH * dpr));
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }

      if (this.pill) {
        const anchorRect = useContainerBox ? cRect : vRect;
        if (anchorRect.width < 10 || anchorRect.height < 10) {
          this.pill.style.display = 'none';
        } else {
          this.pill.style.display = 'flex';
          const top = Shared.clamp(anchorRect.top + 10, 8, window.innerHeight - 44);
          const right = Shared.clamp(window.innerWidth - anchorRect.right + 10, 8, window.innerWidth - 200);
          this.pill.style.top = `${top}px`;
          this.pill.style.right = `${right}px`;
        }
      }
    }

    _scheduleNextFrame() {
      if (!this.active || !this.video) return;
      if (typeof this.video.requestVideoFrameCallback === 'function') {
        this.vfcHandle = this.video.requestVideoFrameCallback(this._renderLoop);
      } else {
        this.rafHandle = requestAnimationFrame(this._renderLoop);
      }
    }

    _renderLoop() {
      if (!this.active) return;
      if (this.ctx && this.canvas && this.video) {
        drawCropsFrame({
          ctx: this.ctx,
          canvasWidth: this.canvas.width,
          canvasHeight: this.canvas.height,
          sourceVideo: this.video,
          crops: this.crops,
          pipLayout: this.pipLayout,
          focusIndex: this.focusIndex,
          fitMode: this.fitMode
        });
      }
      this._scheduleNextFrame();
    }
  }

  global.ClipViewRenderer = {
    InPlaceRenderer,
    drawCropsFrame
  };
})(window);
