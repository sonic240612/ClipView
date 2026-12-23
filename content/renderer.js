/**
 * Layer 3 — In-Place Canvas Video Renderer & Optional Floating Control Pill.
 * Delegates all frame compositing to ClipViewCompositor.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewCompositor.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp, cloneData } = global.ClipViewUtils;
  const { drawCropsFrame } = global.ClipViewCompositor;

  class InPlaceRenderer {
    constructor() {
      this.active = false;
      this.video = null;
      this.crops = [];
      this.pipLayout = null;
      this.focusIndex = 0; // -1 for multi-crop composite, >=0 for single crop focus
      this.fitMode = C.FIT_MODES.CONTAIN;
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
      fitMode = C.FIT_MODES.CONTAIN,
      showControlPill = true,
      onEdit,
      onTogglePip,
      onOpenOptions,
      onReset
    }) {
      this.stop();

      this.active = true;
      this.video = video;
      this.crops = cloneData(crops || []);
      this.pipLayout = pipLayout ? cloneData(pipLayout) : null;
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

      this._drawCurrentFrame();
      this._scheduleNextFrame();
    }

    update({ crops, pipLayout, fitMode, showControlPill, focusIndex }) {
      if (!this.active) return;
      if (crops) {
        this.crops = cloneData(crops);
        if (this.crops.length <= 1) {
          this.focusIndex = 0;
        } else if (this.focusIndex >= this.crops.length) {
          this.focusIndex = -1;
        }
      }
      if (pipLayout !== undefined) this.pipLayout = pipLayout ? cloneData(pipLayout) : null;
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
      const cfg = C.RENDERER_CONFIG;
      const vRect = this.video.getBoundingClientRect();
      let container = this.video.parentElement;
      let anchor = this.video;

      // Walk past zero-height / display:contents wrappers (e.g., ci.me Video.js/IVS tech wrapper)
      while (container && container !== document.body && container !== document.documentElement) {
        const cs = window.getComputedStyle(container);
        const cRect = container.getBoundingClientRect();
        const isCollapsed =
          cs.display === 'contents' ||
          cRect.width < Math.max(cfg.MIN_COLLAPSE_PX, vRect.width * cfg.COLLAPSE_RATIO) ||
          cRect.height < Math.max(cfg.MIN_COLLAPSE_PX, vRect.height * cfg.COLLAPSE_RATIO);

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

      // Isolate stacking context when container holds no player controls
      // so the canvas never paints over sibling player UI layers.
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
      setTimeout(this._syncGeometry, C.RENDERER_CONFIG.FULLSCREEN_SYNC_DELAY_MS);
    }

    _updatePill() {
      if (!this.pill) return;
      const hasMulti = this.crops.length > 1;
      const focusButtons = hasMulti
        ? `<button type="button" class="clipview-cp-btn ${this.focusIndex === -1 ? 'is-active' : ''}" data-focus="-1">전체</button>` +
          this.crops
            .map(
              (_c, i) =>
                `<button type="button" class="clipview-cp-btn ${this.focusIndex === i ? 'is-active' : ''}" data-focus="${i}">#${i + 1}</button>`
            )
            .join('')
        : '';

      const showFit = this.crops.length === 1 || this.focusIndex >= 0;
      const fitLabel = this.fitMode === C.FIT_MODES.COVER ? '채움' : '맞춤';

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
            this.fitMode = this.fitMode === C.FIT_MODES.CONTAIN ? C.FIT_MODES.COVER : C.FIT_MODES.CONTAIN;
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

      const cfg = C.RENDERER_CONFIG;
      const vRect = this.video.getBoundingClientRect();
      const cRect = container.getBoundingClientRect();
      const useContainerBox =
        container !== document.body &&
        container !== document.documentElement &&
        cRect.width >= vRect.width * cfg.CONTAINER_FIT_RATIO &&
        cRect.height >= vRect.height * cfg.CONTAINER_FIT_RATIO &&
        cRect.height <= vRect.height * cfg.CONTAINER_MAX_HEIGHT_RATIO;

      const cssLeft = useContainerBox ? 0 : vRect.left - cRect.left;
      const cssTop = useContainerBox ? 0 : vRect.top - cRect.top;
      const cssW = useContainerBox ? cRect.width : vRect.width;
      const cssH = useContainerBox ? cRect.height : vRect.height;

      this.canvas.style.left = `${cssLeft}px`;
      this.canvas.style.top = `${cssTop}px`;
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;

      const dpr = Math.min(window.devicePixelRatio || 1, C.CANVAS_LIMITS.MAX_DPR);
      const targetW = Math.max(C.CANVAS_LIMITS.MIN_RENDER_DIM, Math.round(cssW * dpr));
      const targetH = Math.max(C.CANVAS_LIMITS.MIN_RENDER_DIM, Math.round(cssH * dpr));
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }

      if (this.pill) {
        const anchorRect = useContainerBox ? cRect : vRect;
        if (anchorRect.width < cfg.PILL_MIN_ANCHOR_PX || anchorRect.height < cfg.PILL_MIN_ANCHOR_PX) {
          this.pill.style.display = 'none';
        } else {
          this.pill.style.display = 'flex';
          const top = clamp(
            anchorRect.top + cfg.PILL_OFFSET_PX,
            cfg.PILL_EDGE_MARGIN_PX,
            window.innerHeight - cfg.PILL_BOTTOM_RESERVE_PX
          );
          const right = clamp(
            window.innerWidth - anchorRect.right + cfg.PILL_OFFSET_PX,
            cfg.PILL_EDGE_MARGIN_PX,
            window.innerWidth - cfg.PILL_RIGHT_RESERVE_PX
          );
          this.pill.style.top = `${top}px`;
          this.pill.style.right = `${right}px`;
        }
      }
    }

    _drawCurrentFrame() {
      if (!this.ctx || !this.canvas || !this.video) return;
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
      this._drawCurrentFrame();
      this._scheduleNextFrame();
    }
  }

  global.ClipViewRenderer = {
    InPlaceRenderer,
    drawCropsFrame
  };
})(window);
