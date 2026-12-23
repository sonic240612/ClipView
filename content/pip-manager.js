/**
 * Layer 3 — Single-Tab Picture-in-Picture Manager.
 * Uses shared DocumentPipShell for Document PiP window lifecycle/UI,
 * with a fallback canvas Video PiP mode.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewLayout, ClipViewCompositor, ClipViewPipShell.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { cloneData, tryCaptureVideoStream } = global.ClipViewUtils;
  const { buildAutoPipLayout } = global.ClipViewLayout;
  const { drawCropsFrame } = global.ClipViewCompositor;
  const { DocumentPipShell, computePipWindowSize } = global.ClipViewPipShell;

  class PipManager {
    constructor() {
      this.active = false;
      this.mode = null; // 'document-pip' | 'video-pip'
      this.sourceVideo = null;
      this.crops = [];
      this.pipLayout = null;

      this.shell = new DocumentPipShell();
      this.mirrorVideo = null;
      this.mirrorStream = null;

      this.fallbackCanvas = null;
      this.fallbackCtx = null;
      this.fallbackVideo = null;
      this.fallbackStream = null;
      this.fallbackRafId = null;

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
      this.crops = cloneData(crops);
      this.pipLayout = pipLayout
        ? cloneData(pipLayout)
        : buildAutoPipLayout(
            this.crops,
            sourceVideo.videoWidth || C.VIDEO_DEFAULTS.WIDTH,
            sourceVideo.videoHeight || C.VIDEO_DEFAULTS.HEIGHT,
            null,
            C.LAYOUT_PRESETS.AUTO
          );
      this.onLayoutChange = onLayoutChange;
      this.onOpenOptions = onOpenOptions;
      this.onClose = onClose;

      if (window.documentPictureInPicture && window.top === window.self) {
        try {
          await this._openDocumentPip();
          return true;
        } catch (err) {
          console.warn('[ClipView] Document PiP failed, falling back to Canvas Video PiP:', err);
        }
      }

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
      if (crops) this.crops = cloneData(crops);
      if (pipLayout) {
        const prevW = this.pipLayout?.canvasWidth;
        const prevH = this.pipLayout?.canvasHeight;
        this.pipLayout = cloneData(pipLayout);
        if (this.mode === 'document-pip' && (prevW !== pipLayout.canvasWidth || prevH !== pipLayout.canvasHeight)) {
          this.shell.resizeCanvas();
        }
      }
      if (this.mode === 'document-pip' && this.shell.isEditing) {
        this.shell.renderEditBoxes();
      }
    }

    close(notify = true) {
      if (!this.active && !this.shell.isOpen() && !this.fallbackVideo) return;
      this.active = false;

      if (this.fallbackRafId) {
        cancelAnimationFrame(this.fallbackRafId);
        this.fallbackRafId = null;
      }

      this._cleanupMirror();
      this.shell.close(false);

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
      this.fallbackCanvas = null;
      this.fallbackCtx = null;

      this.mode = null;
      if (notify && typeof this.onClose === 'function') {
        this.onClose();
      }
    }

    _mountMirrorVideo(doc) {
      const stream = tryCaptureVideoStream(this.sourceVideo);
      if (!stream) return;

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

    _cleanupMirror() {
      if (this.mirrorStream) {
        this.mirrorStream.getTracks().forEach((t) => t.stop());
        this.mirrorStream = null;
      }
      if (this.mirrorVideo) {
        this.mirrorVideo.srcObject = null;
        this.mirrorVideo.remove();
        this.mirrorVideo = null;
      }
    }

    _buildEntries() {
      const videoWidth = this.sourceVideo?.videoWidth || C.VIDEO_DEFAULTS.WIDTH;
      const videoHeight = this.sourceVideo?.videoHeight || C.VIDEO_DEFAULTS.HEIGHT;
      return this.crops.map((crop) => ({ crop, videoWidth, videoHeight }));
    }

    _buildHudButtons() {
      return [
        {
          label: this.sourceVideo.paused ? '재생' : '일시정지',
          onClick: (btn) => {
            if (this.sourceVideo.paused) {
              this.sourceVideo.play().catch(() => {});
              btn.textContent = '일시정지';
            } else {
              this.sourceVideo.pause();
              btn.textContent = '재생';
            }
          }
        },
        {
          label: this.sourceVideo.muted ? '음소거 해제' : '음소거',
          onClick: (btn) => {
            this.sourceVideo.muted = !this.sourceVideo.muted;
            btn.textContent = this.sourceVideo.muted ? '음소거 해제' : '음소거';
          }
        },
        {
          label: '배치 이동',
          toggleEdit: true
        },
        {
          label: '상세 설정',
          onClick: () => {
            if (typeof this.onOpenOptions === 'function') this.onOpenOptions();
          }
        }
      ];
    }

    async _openDocumentPip() {
      const windowSize = computePipWindowSize(
        this.pipLayout.canvasWidth,
        this.pipLayout.canvasHeight,
        {
          scale: C.PIP_CONFIG.SINGLE_SCALE,
          minW: C.PIP_CONFIG.SINGLE_MIN_W,
          maxW: C.PIP_CONFIG.SINGLE_MAX_W,
          minH: C.PIP_CONFIG.SINGLE_MIN_H,
          maxH: C.PIP_CONFIG.SINGLE_MAX_H
        }
      );

      this.mode = 'document-pip';
      this.active = true;

      const pipWin = await this.shell.open({
        title: 'ClipView PiP',
        windowSize,
        hudButtons: this._buildHudButtons(),
        getLayout: () => this.pipLayout,
        getEntries: () => this._buildEntries(),
        onItemDragMove: (cropId, patch) => {
          const item = this.pipLayout?.items?.find((it) => it.cropId === cropId);
          if (item) Object.assign(item, patch);
        },
        onItemDragEnd: () => {
          if (typeof this.onLayoutChange === 'function') {
            this.onLayoutChange(cloneData(this.pipLayout));
          }
        },
        onRenderFrame: ({ ctx, width, height }) => {
          const frameSource =
            this.mirrorVideo && this.mirrorVideo.readyState >= C.VIDEO_DEFAULTS.MIN_READY_STATE
              ? this.mirrorVideo
              : this.sourceVideo;

          drawCropsFrame({
            ctx,
            canvasWidth: width,
            canvasHeight: height,
            sourceVideo: frameSource,
            crops: this.crops,
            pipLayout: this.pipLayout,
            focusIndex: -1,
            fitMode: C.FIT_MODES.CONTAIN
          });
        },
        onClose: () => this.close(true)
      });

      this._mountMirrorVideo(pipWin.document);
    }

    async _openFallbackVideoPip() {
      const canvasW = this.pipLayout.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth;
      const canvasH = this.pipLayout.canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight;

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d', { alpha: false });

      const stream = canvas.captureStream(C.PIP_CONFIG.FALLBACK_FPS);
      const v = document.createElement('video');
      v.dataset.clipviewInternal = 'true';
      v.muted = true;
      v.autoplay = true;
      v.playsInline = true;
      v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
      v.srcObject = stream;
      document.documentElement.appendChild(v);

      this.fallbackCanvas = canvas;
      this.fallbackCtx = ctx;
      this.fallbackStream = stream;
      this.fallbackVideo = v;
      this.mode = 'video-pip';
      this.active = true;

      const loop = () => {
        if (!this.active) return;
        drawCropsFrame({
          ctx: this.fallbackCtx,
          canvasWidth: this.fallbackCanvas.width,
          canvasHeight: this.fallbackCanvas.height,
          sourceVideo: this.sourceVideo,
          crops: this.crops,
          pipLayout: this.pipLayout,
          focusIndex: -1,
          fitMode: C.FIT_MODES.CONTAIN
        });
        this.fallbackRafId = requestAnimationFrame(loop);
      };
      this.fallbackRafId = requestAnimationFrame(loop);

      await v.play();
      v.addEventListener('leavepictureinpicture', () => this.close(true), { once: true });
      await v.requestPictureInPicture();
    }
  }

  global.ClipViewPip = {
    PipManager
  };
})(window);
