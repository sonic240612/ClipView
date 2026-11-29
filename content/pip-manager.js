(function (global) {
  'use strict';

  const Shared = global.ClipViewShared;
  const Renderer = global.ClipViewRenderer;

  class PipManager {
    constructor() {
      this.active = false;
      this.mode = null; // 'document-pip' | 'video-pip'
      this.sourceVideo = null;
      this.crops = [];
      this.pipLayout = null;

      this.pipWindow = null;
      this.pipCanvas = null;
      this.pipCtx = null;
      this.mirrorVideo = null;
      this.mirrorStream = null;
      this.fallbackVideo = null;
      this.fallbackStream = null;
      this.rafId = null;

      this.editOverlay = null;
      this.isEditingInPip = false;
      this.dragState = null;

      this.onLayoutChange = null;
      this.onOpenOptions = null;
      this.onClose = null;
    }

    isOpen() {
      return this.active;
    }

    async open({ sourceVideo, crops, pipLayout, onLayoutChange, onOpenOptions, onClose }) {
      this.close(false);

      if (!sourceVideo || !crops || crops.length === 0) return false;

      this.sourceVideo = sourceVideo;
      this.crops = crops;
      this.pipLayout =
        pipLayout ||
        Shared.buildAutoPipLayout(
          crops,
          sourceVideo.videoWidth || 1920,
          sourceVideo.videoHeight || 1080,
          null,
          'auto'
        );
      this.onLayoutChange = onLayoutChange;
      this.onOpenOptions = onOpenOptions;
      this.onClose = onClose;

      // Prefer Document PiP in top-level context
      if (window.documentPictureInPicture && window.top === window.self) {
        try {
          await this._openDocumentPip();
          return true;
        } catch (err) {
          console.warn('[ClipView] Document PiP failed, falling back to Canvas Video PiP:', err);
        }
      }

      // Fallback to standard Video PiP from a composited canvas stream
      try {
        await this._openFallbackVideoPip();
        return true;
      } catch (err) {
        console.error('[ClipView] Video PiP fallback failed:', err);
        this.close(false);
        return false;
      }
    }

    update({ crops, pipLayout }) {
      if (!this.active) return;
      if (crops) this.crops = crops;
      if (pipLayout) {
        const prevW = this.pipLayout?.canvasWidth;
        const prevH = this.pipLayout?.canvasHeight;
        this.pipLayout = pipLayout;
        if (this.pipCanvas && (prevW !== pipLayout.canvasWidth || prevH !== pipLayout.canvasHeight)) {
          this._resizePipCanvas();
        }
      }
      if (this.isEditingInPip) {
        this._renderPipEditBoxes();
      }
    }

    close(notify = true) {
      if (!this.active && !this.pipWindow && !this.fallbackVideo) return;
      this.active = false;
      this.isEditingInPip = false;
      this.dragState = null;

      if (this.rafId) {
        if (this.pipWindow && !this.pipWindow.closed) {
          this.pipWindow.cancelAnimationFrame(this.rafId);
        } else {
          cancelAnimationFrame(this.rafId);
        }
        this.rafId = null;
      }

      if (this.mirrorStream) {
        this.mirrorStream.getTracks().forEach((t) => t.stop());
        this.mirrorStream = null;
      }
      if (this.mirrorVideo) {
        this.mirrorVideo.srcObject = null;
        this.mirrorVideo.remove();
        this.mirrorVideo = null;
      }

      if (this.pipWindow && !this.pipWindow.closed) {
        try {
          this.pipWindow.close();
        } catch {}
      }
      this.pipWindow = null;
      this.pipCanvas = null;
      this.pipCtx = null;
      this.editOverlay = null;

      if (this.fallbackStream) {
        this.fallbackStream.getTracks().forEach((t) => t.stop());
        this.fallbackStream = null;
      }
      if (this.fallbackVideo) {
        if (document.pictureInPictureElement === this.fallbackVideo) {
          document.exitPictureInPicture().catch(() => {});
        }
        this.fallbackVideo.srcObject = null;
        this.fallbackVideo.remove();
        this.fallbackVideo = null;
      }

      this.mode = null;
      if (notify && typeof this.onClose === 'function') {
        this.onClose();
      }
    }

    async _openDocumentPip() {
      const baseW = this.pipLayout.canvasWidth || 800;
      const baseH = this.pipLayout.canvasHeight || 450;
      const ar = baseW / baseH;
      const targetW = Math.round(Shared.clamp(baseW * 0.65, 320, 720));
      const targetH = Math.round(Shared.clamp(targetW / ar, 200, 680));

      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: targetW,
        height: targetH
      });

      this.pipWindow = pipWin;
      this.mode = 'document-pip';
      this.active = true;

      const doc = pipWin.document;
      doc.title = 'ClipView PiP';

      const style = doc.createElement('style');
      style.textContent = `
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body {
          width: 100%; height: 100%; overflow: hidden;
          background: #0b0d14; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          user-select: none;
        }
        .pip-stage { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
        canvas { width: 100%; height: 100%; display: block; object-fit: contain; }
        .pip-hud {
          position: fixed; top: 8px; left: 50%; transform: translateX(-50%);
          display: flex; align-items: center; gap: 6px; padding: 5px 8px;
          background: rgba(15, 18, 28, 0.86); border: 1px solid rgba(255,255,255,0.14);
          border-radius: 999px; backdrop-filter: blur(10px);
          opacity: 0; transition: opacity 0.16s ease; z-index: 30;
        }
        body:hover .pip-hud, body.editing .pip-hud { opacity: 1; }
        .pip-btn {
          border: none; background: rgba(255,255,255,0.1); color: #eef2ff;
          font-size: 11px; font-weight: 600; padding: 4px 9px; border-radius: 999px;
          cursor: pointer; white-space: nowrap;
        }
        .pip-btn:hover { background: rgba(255,255,255,0.2); }
        .pip-btn.is-active { background: #6366f1; color: #fff; }
        .pip-edit-layer {
          position: fixed; inset: 0; z-index: 20; display: none;
        }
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
      doc.head.appendChild(style);

      const stage = doc.createElement('div');
      stage.className = 'pip-stage';

      const canvas = doc.createElement('canvas');
      stage.appendChild(canvas);

      const hud = doc.createElement('div');
      hud.className = 'pip-hud';
      hud.innerHTML = `
        <button class="pip-btn" data-act="play">${this.sourceVideo.paused ? '재생' : '일시정지'}</button>
        <button class="pip-btn" data-act="mute">${this.sourceVideo.muted ? '음소거 해제' : '음소거'}</button>
        <button class="pip-btn" data-act="edit">배치 이동</button>
        <button class="pip-btn" data-act="options">상세 설정</button>
      `;

      const editOverlay = doc.createElement('div');
      editOverlay.className = 'pip-edit-layer';

      doc.body.appendChild(stage);
      doc.body.appendChild(hud);
      doc.body.appendChild(editOverlay);

      this.pipCanvas = canvas;
      this.pipCtx = canvas.getContext('2d', { alpha: false });
      this.editOverlay = editOverlay;

      // Try captureStream into a hidden muted <video> inside pipWin so background-tab throttling never freezes frames!
      try {
        const capFn = this.sourceVideo.captureStream || this.sourceVideo.mozCaptureStream;
        if (typeof capFn === 'function') {
          const stream = capFn.call(this.sourceVideo);
          if (stream && stream.getVideoTracks().length > 0) {
            const mv = doc.createElement('video');
            mv.dataset.clipviewInternal = 'true';
            mv.muted = true;
            mv.autoplay = true;
            mv.playsInline = true;
            mv.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
            mv.srcObject = stream;
            doc.body.appendChild(mv);
            mv.play().catch(() => {});
            this.mirrorVideo = mv;
            this.mirrorStream = stream;
          }
        }
      } catch {
        this.mirrorVideo = null;
      }

      this._resizePipCanvas();

      hud.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'play') {
          if (this.sourceVideo.paused) {
            this.sourceVideo.play().catch(() => {});
            btn.textContent = '일시정지';
          } else {
            this.sourceVideo.pause();
            btn.textContent = '재생';
          }
        } else if (act === 'mute') {
          this.sourceVideo.muted = !this.sourceVideo.muted;
          btn.textContent = this.sourceVideo.muted ? '음소거 해제' : '음소거';
        } else if (act === 'edit') {
          this.isEditingInPip = !this.isEditingInPip;
          doc.body.classList.toggle('editing', this.isEditingInPip);
          btn.classList.toggle('is-active', this.isEditingInPip);
          if (this.isEditingInPip) this._renderPipEditBoxes();
        } else if (act === 'options' && typeof this.onOpenOptions === 'function') {
          this.onOpenOptions();
        }
      });

      this._bindPipEditEvents(doc, editOverlay);

      pipWin.addEventListener('resize', () => this._resizePipCanvas());
      pipWin.addEventListener('pagehide', () => this.close(true));

      const loop = () => {
        if (!this.active || !this.pipWindow || this.pipWindow.closed) return;
        const frameSource =
          this.mirrorVideo && this.mirrorVideo.readyState >= 2 ? this.mirrorVideo : this.sourceVideo;

        Renderer.drawCropsFrame({
          ctx: this.pipCtx,
          canvasWidth: this.pipCanvas.width,
          canvasHeight: this.pipCanvas.height,
          sourceVideo: frameSource,
          crops: this.crops,
          pipLayout: this.pipLayout,
          focusIndex: -1,
          fitMode: 'contain'
        });
        this.rafId = this.pipWindow.requestAnimationFrame(loop);
      };
      this.rafId = pipWin.requestAnimationFrame(loop);
    }

    _resizePipCanvas() {
      if (!this.pipWindow || !this.pipCanvas) return;
      const dpr = Math.min(this.pipWindow.devicePixelRatio || 1, 2);
      const w = Math.max(16, Math.round(this.pipWindow.innerWidth * dpr));
      const h = Math.max(16, Math.round(this.pipWindow.innerHeight * dpr));
      this.pipCanvas.width = w;
      this.pipCanvas.height = h;
    }

    _getStageNormRect() {
      if (!this.pipWindow) return { x: 0, y: 0, w: 1, h: 1 };
      const winW = this.pipWindow.innerWidth || 1;
      const winH = this.pipWindow.innerHeight || 1;
      const layoutW = this.pipLayout.canvasWidth || 800;
      const layoutH = this.pipLayout.canvasHeight || 450;
      const layoutAr = layoutW / layoutH;
      const winAr = winW / winH;

      let stageW = winW, stageH = winH, stageX = 0, stageY = 0;
      if (layoutAr > winAr) {
        stageH = winW / layoutAr;
        stageY = (winH - stageH) / 2;
      } else {
        stageW = winH * layoutAr;
        stageX = (winW - stageW) / 2;
      }
      return { stageX, stageY, stageW, stageH };
    }

    _renderPipEditBoxes() {
      if (!this.editOverlay || !this.pipLayout) return;
      this.editOverlay.innerHTML = '';
      const { stageX, stageY, stageW, stageH } = this._getStageNormRect();
      const cropMap = new Map(this.crops.map((c, idx) => [c.id, { crop: c, idx }]));

      for (const item of this.pipLayout.items || []) {
        const entry = cropMap.get(item.cropId);
        if (!entry || item.visible === false) continue;
        const box = this.pipWindow.document.createElement('div');
        box.className = 'pip-edit-box';
        box.dataset.cropId = item.cropId;
        box.style.left = `${stageX + item.x * stageW}px`;
        box.style.top = `${stageY + item.y * stageH}px`;
        box.style.width = `${item.w * stageW}px`;
        box.style.height = `${item.h * stageH}px`;

        const label = this.pipWindow.document.createElement('div');
        label.className = 'pip-edit-label';
        label.textContent = `#${entry.idx + 1} ${entry.crop.label || ''}`;

        const handle = this.pipWindow.document.createElement('div');
        handle.className = 'pip-edit-handle';
        handle.dataset.resizeId = item.cropId;

        box.appendChild(label);
        box.appendChild(handle);
        this.editOverlay.appendChild(box);
      }
    }

    _bindPipEditEvents(doc, overlay) {
      overlay.addEventListener('pointerdown', (e) => {
        const resizeEl = e.target.closest('[data-resize-id]');
        const boxEl = e.target.closest('[data-crop-id]');
        if (!resizeEl && !boxEl) return;

        const cropId = resizeEl ? resizeEl.dataset.resizeId : boxEl.dataset.cropId;
        const item = this.pipLayout.items.find((it) => it.cropId === cropId);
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
        if (!this.dragState) return;
        const { stageW, stageH } = this._getStageNormRect();
        const dx = (e.clientX - this.dragState.startX) / stageW;
        const dy = (e.clientY - this.dragState.startY) / stageH;
        const item = this.pipLayout.items.find((it) => it.cropId === this.dragState.cropId);
        if (!item) return;

        if (this.dragState.mode === 'move') {
          item.x = Shared.clamp(this.dragState.orig.x + dx, 0, 1 - item.w);
          item.y = Shared.clamp(this.dragState.orig.y + dy, 0, 1 - item.h);
        } else {
          let newW = Shared.clamp(this.dragState.orig.w + dx, 0.08, 1 - item.x);
          let newH = Shared.clamp(this.dragState.orig.h + dy, 0.08, 1 - item.y);
          if (item.lockAspect) {
            const crop = this.crops.find((c) => c.id === item.cropId);
            const ar = Shared.getCropAspectRatio(
              crop,
              this.sourceVideo.videoWidth,
              this.sourceVideo.videoHeight
            );
            const canvasW = this.pipLayout.canvasWidth || 800;
            const canvasH = this.pipLayout.canvasHeight || 450;
            newH = (newW * canvasW) / ar / canvasH;
            if (item.y + newH > 1) {
              newH = 1 - item.y;
              newW = (newH * canvasH * ar) / canvasW;
            }
          }
          item.w = newW;
          item.h = newH;
        }
        this._renderPipEditBoxes();
      });

      doc.addEventListener('pointerup', () => {
        if (!this.dragState) return;
        this.dragState = null;
        if (typeof this.onLayoutChange === 'function') {
          this.onLayoutChange(this.pipLayout);
        }
      });
    }

    async _openFallbackVideoPip() {
      const canvasW = this.pipLayout.canvasWidth || 800;
      const canvasH = this.pipLayout.canvasHeight || 450;

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d', { alpha: false });

      const stream = canvas.captureStream(60);
      const v = document.createElement('video');
      v.dataset.clipviewInternal = 'true';
      v.muted = true;
      v.autoplay = true;
      v.playsInline = true;
      v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
      v.srcObject = stream;
      document.documentElement.appendChild(v);

      this.pipCanvas = canvas;
      this.pipCtx = ctx;
      this.fallbackStream = stream;
      this.fallbackVideo = v;
      this.mode = 'video-pip';
      this.active = true;

      const loop = () => {
        if (!this.active) return;
        Renderer.drawCropsFrame({
          ctx: this.pipCtx,
          canvasWidth: this.pipCanvas.width,
          canvasHeight: this.pipCanvas.height,
          sourceVideo: this.sourceVideo,
          crops: this.crops,
          pipLayout: this.pipLayout,
          focusIndex: -1,
          fitMode: 'contain'
        });
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);

      await v.play();
      v.addEventListener('leavepictureinpicture', () => this.close(true), { once: true });
      await v.requestPictureInPicture();
    }
  }

  global.ClipViewPip = {
    PipManager
  };
})(window);
