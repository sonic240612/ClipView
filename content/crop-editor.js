(function (global) {
  'use strict';

  const Shared = global.ClipViewShared;

  function captureCropThumbnail(video, crop) {
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return null;

      const sx = crop.x * vw;
      const sy = crop.y * vh;
      const sw = Math.max(1, crop.w * vw);
      const sh = Math.max(1, crop.h * vh);

      const maxDim = 240;
      const scale = Math.min(1, maxDim / Math.max(sw, sh));
      const dw = Math.max(16, Math.round(sw * scale));
      const dh = Math.max(16, Math.round(sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
      return canvas.toDataURL('image/jpeg', 0.78);
    } catch {
      return null;
    }
  }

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
    const fit = style.objectFit || 'contain';
    const boxRatio = r.width / r.height;
    const videoRatio = vw / vh;

    if (fit === 'fill' || fit === 'cover' || Math.abs(boxRatio - videoRatio) < 0.01) {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }

    // default contain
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

  class CropEditor {
    constructor() {
      this.active = false;
      this.video = null;
      this.crops = [];
      this.selectedId = null;
      this.drawMode = false;
      this.aspectLock = 'free'; // 'free' | '16:9' | '9:16' | '4:3' | '1:1'

      this.root = null;
      this.stage = null;
      this.maskCanvas = null;
      this.boxesLayer = null;
      this.toolbar = null;
      this.toolbarCustomPos = null;
      this.toolbarDrag = null;
      this.dragState = null;
      this.rafId = null;

      this.onApply = null;
      this.onOpenPip = null;
      this.onOpenOptions = null;
      this.onReset = null;
      this.onCancel = null;

      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._syncLoop = this._syncLoop.bind(this);
    }

    open({ video, initialCrops = [], onApply, onOpenPip, onOpenOptions, onReset, onCancel }) {
      this.close(false);

      this.active = true;
      this.video = video;
      this.onApply = onApply;
      this.onOpenPip = onOpenPip;
      this.onOpenOptions = onOpenOptions;
      this.onReset = onReset;
      this.onCancel = onCancel;

      if (initialCrops && initialCrops.length > 0) {
        this.crops = initialCrops.map((c) => ({ ...c }));
        this.selectedId = this.crops[0].id;
        this.drawMode = false;
      } else {
        // Start with no boxes yet (or allow immediate drag-to-draw!)
        this.crops = [];
        this.selectedId = null;
        this.drawMode = true;
      }

      this._buildDOM();
      this._renderAll();
      this._syncLoop();

      window.addEventListener('pointermove', this._onPointerMove, true);
      window.addEventListener('pointerup', this._onPointerUp, true);
      window.addEventListener('keydown', this._onKeyDown, true);
    }

    close(notifyCancel = false) {
      if (!this.active) return;
      this.active = false;

      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      window.removeEventListener('pointermove', this._onPointerMove, true);
      window.removeEventListener('pointerup', this._onPointerUp, true);
      window.removeEventListener('keydown', this._onKeyDown, true);

      if (this.root) {
        this.root.remove();
        this.root = null;
      }
      this.stage = null;
      this.maskCanvas = null;
      this.boxesLayer = null;
      this.toolbar = null;
      this.toolbarCustomPos = null;
      this.toolbarDrag = null;
      this.dragState = null;

      if (notifyCancel && typeof this.onCancel === 'function') {
        this.onCancel();
      }
    }

    _buildDOM() {
      const root = document.createElement('div');
      root.className = 'clipview-editor-root';

      const stage = document.createElement('div');
      stage.className = 'clipview-editor-stage';

      const maskCanvas = document.createElement('canvas');
      maskCanvas.className = 'clipview-editor-mask';

      const boxesLayer = document.createElement('div');
      boxesLayer.className = 'clipview-editor-boxes';

      stage.addEventListener('pointerdown', (e) => this._onStagePointerDown(e));

      stage.appendChild(maskCanvas);
      stage.appendChild(boxesLayer);

      const toolbar = document.createElement('div');
      toolbar.className = 'clipview-editor-toolbar';
      toolbar.addEventListener('pointerdown', (e) => e.stopPropagation());

      root.appendChild(stage);
      root.appendChild(toolbar);
      document.documentElement.appendChild(root);

      this.root = root;
      this.stage = stage;
      this.maskCanvas = maskCanvas;
      this.boxesLayer = boxesLayer;
      this.toolbar = toolbar;
    }

    _syncLoop() {
      if (!this.active || !this.video || !this.stage) return;
      const rect = getVideoDisplayRect(this.video);

      this.stage.style.left = `${rect.left}px`;
      this.stage.style.top = `${rect.top}px`;
      this.stage.style.width = `${rect.width}px`;
      this.stage.style.height = `${rect.height}px`;

      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (this.maskCanvas.width !== w || this.maskCanvas.height !== h) {
        this.maskCanvas.width = w;
        this.maskCanvas.height = h;
      }
      this._drawMask();

      // Position toolbar without obscuring the video when space allows; otherwise dock neatly or use user-dragged pos
      if (this.toolbar) {
        const tbWidth = this.toolbar.offsetWidth || 500;
        const tbHeight = this.toolbar.offsetHeight || 80;
        let left, top;

        if (this.toolbarCustomPos) {
          left = Shared.clamp(this.toolbarCustomPos.left, 8, Math.max(8, window.innerWidth - tbWidth - 8));
          top = Shared.clamp(this.toolbarCustomPos.top, 8, Math.max(8, window.innerHeight - tbHeight - 8));
        } else {
          left = Shared.clamp(rect.left + (rect.width - tbWidth) / 2, 8, Math.max(8, window.innerWidth - tbWidth - 8));
          const belowTop = rect.top + rect.height + 10;
          const aboveTop = rect.top - tbHeight - 10;

          if (belowTop + tbHeight <= window.innerHeight - 6) {
            top = belowTop;
          } else if (aboveTop >= 6) {
            top = aboveTop;
          } else {
            // Player fills viewport vertically: place slim toolbar at top edge, away from bottom controls/subtitles
            top = 8;
          }
        }
        this.toolbar.style.left = `${left}px`;
        this.toolbar.style.top = `${top}px`;
      }

      this.rafId = requestAnimationFrame(this._syncLoop);
    }

    _drawMask() {
      if (!this.maskCanvas) return;
      const ctx = this.maskCanvas.getContext('2d');
      const w = this.maskCanvas.width;
      const h = this.maskCanvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = 'rgba(7, 9, 16, 0.58)';
      ctx.fillRect(0, 0, w, h);

      // Punch holes for crop boxes
      ctx.globalCompositeOperation = 'destination-out';
      for (const crop of this.crops) {
        const x = crop.x * w;
        const y = crop.y * h;
        const cw = crop.w * w;
        const ch = crop.h * h;
        ctx.beginPath();
        if (crop.shape === 'circle') {
          ctx.ellipse(x + cw / 2, y + ch / 2, cw / 2, ch / 2, 0, 0, Math.PI * 2);
        } else if (crop.shape === 'rounded' && ctx.roundRect) {
          ctx.roundRect(x, y, cw, ch, Math.min(20, cw * 0.12, ch * 0.12));
        } else {
          ctx.rect(x, y, cw, ch);
        }
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    _renderAll() {
      this._renderBoxes();
      this._renderToolbar();
      this._drawMask();
    }

    _renderBoxes() {
      if (!this.boxesLayer) return;
      this.boxesLayer.innerHTML = '';

      if (this.crops.length === 0) {
        const hint = document.createElement('div');
        hint.className = 'clipview-editor-empty-hint';
        hint.innerHTML = `
          <div class="clipview-empty-title">영상 위를 드래그해 크롭 영역을 지정하세요</div>
          <div class="clipview-empty-sub">원하는 부분을 드래그하면 사각형이 만들어집니다 · 여러 개 추가 가능</div>
        `;
        this.boxesLayer.appendChild(hint);
        return;
      }

      this.crops.forEach((crop, idx) => {
        const color = Shared.CROP_COLORS[idx % Shared.CROP_COLORS.length];
        const isSelected = crop.id === this.selectedId;

        const box = document.createElement('div');
        box.className = `clipview-crop-box${isSelected ? ' is-selected' : ''}${crop.shape === 'circle' ? ' is-circle' : crop.shape === 'rounded' ? ' is-rounded' : ''}`;
        box.style.left = `${crop.x * 100}%`;
        box.style.top = `${crop.y * 100}%`;
        box.style.width = `${crop.w * 100}%`;
        box.style.height = `${crop.h * 100}%`;
        box.style.borderColor = color;
        box.dataset.cropId = crop.id;

        const tag = document.createElement('div');
        const stageRect = this.stage ? this.stage.getBoundingClientRect() : null;
        const tagTopOnScreen = stageRect ? stageRect.top + crop.y * stageRect.height : crop.y * 500;
        const placeInside = tagTopOnScreen < 34 || crop.y < 0.06;
        tag.className = `clipview-crop-tag${placeInside ? ' is-inside' : ''}`;
        tag.style.background = color;
        const vw = this.video?.videoWidth || 1920;
        const vh = this.video?.videoHeight || 1080;
        const pxW = Math.round(crop.w * vw);
        const pxH = Math.round(crop.h * vh);
        tag.textContent = `#${idx + 1} ${crop.label || '영역'} (${pxW}×${pxH})`;
        box.appendChild(tag);

        if (isSelected) {
          const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
          for (const hName of handles) {
            const handle = document.createElement('div');
            handle.className = `clipview-handle handle-${hName}`;
            handle.style.borderColor = color;
            handle.dataset.handle = hName;
            handle.dataset.cropId = crop.id;
            box.appendChild(handle);
          }
        }

        this.boxesLayer.appendChild(box);
      });
    }

    _renderToolbar() {
      if (!this.toolbar) return;
      const selected = this.crops.find((c) => c.id === this.selectedId) || null;
      const vw = this.video?.videoWidth || 1920;
      const vh = this.video?.videoHeight || 1080;

      const pillsHtml = this.crops
        .map((c, idx) => {
          const color = Shared.CROP_COLORS[idx % Shared.CROP_COLORS.length];
          const active = c.id === this.selectedId ? 'is-active' : '';
          return `<button type="button" class="clipview-tb-pill ${active}" data-action="select-crop" data-id="${c.id}">
            <span class="clipview-tb-swatch" style="background:${color}"></span>
            <span>#${idx + 1} ${this._escapeHtml(c.label || `크롭 ${idx + 1}`)}</span>
          </button>`;
        })
        .join('');

      const selectedControlsHtml = selected
        ? `
          <div class="clipview-tb-row">
            <label class="clipview-tb-field">
              <span>이름</span>
              <input type="text" class="clipview-tb-input" data-field="label" value="${this._escapeHtml(selected.label || '')}" placeholder="예: 메인, 캠" maxlength="20" />
            </label>
            <label class="clipview-tb-field">
              <span>모양</span>
              <select class="clipview-tb-select" data-field="shape">
                <option value="rect" ${selected.shape === 'rect' ? 'selected' : ''}>직사각형</option>
                <option value="rounded" ${selected.shape === 'rounded' ? 'selected' : ''}>둥근 사각</option>
                <option value="circle" ${selected.shape === 'circle' ? 'selected' : ''}>원형/타원</option>
              </select>
            </label>
            <label class="clipview-tb-field">
              <span>비율</span>
              <select class="clipview-tb-select" data-field="aspect">
                <option value="free" ${this.aspectLock === 'free' ? 'selected' : ''}>자유</option>
                <option value="16:9" ${this.aspectLock === '16:9' ? 'selected' : ''}>16:9</option>
                <option value="9:16" ${this.aspectLock === '9:16' ? 'selected' : ''}>9:16</option>
                <option value="4:3" ${this.aspectLock === '4:3' ? 'selected' : ''}>4:3</option>
                <option value="1:1" ${this.aspectLock === '1:1' ? 'selected' : ''}>1:1</option>
              </select>
            </label>
            <span class="clipview-tb-dim">${Math.round(selected.w * vw)}×${Math.round(selected.h * vh)}px</span>
            <button type="button" class="clipview-tb-btn danger" data-action="delete-crop" title="선택 영역 삭제">삭제</button>
          </div>
        `
        : '';

      this.toolbar.innerHTML = `
        <div class="clipview-tb-row clipview-tb-top">
          <div class="clipview-tb-pills">
            <span class="clipview-tb-grip" title="드래그하여 도구 모음 이동">⋮⋮</span>
            ${pillsHtml}
            <button type="button" class="clipview-tb-btn ${this.drawMode ? 'is-toggled' : ''}" data-action="toggle-draw">
              + 새 영역 그리기
            </button>
          </div>
          <div class="clipview-tb-actions">
            <button type="button" class="clipview-tb-btn" data-action="options" title="PiP에서 크롭 창 위치/크기 배치하기">PiP 레이아웃 설정</button>
            <button type="button" class="clipview-tb-btn" data-action="reset">초기화</button>
            <button type="button" class="clipview-tb-btn" data-action="cancel">취소</button>
            <button type="button" class="clipview-tb-btn secondary" data-action="pip" ${this.crops.length === 0 ? 'disabled' : ''}>PiP 띄우기</button>
            <button type="button" class="clipview-tb-btn primary" data-action="apply" ${this.crops.length === 0 ? 'disabled' : ''}>적용하기</button>
          </div>
        </div>
        ${selectedControlsHtml}
      `;

      const grip = this.toolbar.querySelector('.clipview-tb-grip');
      if (grip) {
        grip.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const tbRect = this.toolbar.getBoundingClientRect();
          this.toolbarDrag = {
            startX: e.clientX,
            startY: e.clientY,
            origLeft: tbRect.left,
            origTop: tbRect.top
          };
        });
      }

      // Bind toolbar events
      this.toolbar.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          const action = btn.dataset.action;
          if (action === 'select-crop') {
            this.selectedId = btn.dataset.id;
            this.drawMode = false;
            this._renderAll();
          } else if (action === 'toggle-draw') {
            this.drawMode = !this.drawMode;
            this._renderToolbar();
          } else if (action === 'delete-crop') {
            this.crops = this.crops.filter((c) => c.id !== this.selectedId);
            this.selectedId = this.crops[0]?.id || null;
            this.drawMode = this.crops.length === 0;
            this._renderAll();
          } else if (action === 'apply') {
            this._finish('apply');
          } else if (action === 'pip') {
            this._finish('pip');
          } else if (action === 'options') {
            this._finish('options');
          } else if (action === 'reset') {
            const cb = this.onReset;
            this.close(false);
            if (typeof cb === 'function') cb();
          } else if (action === 'cancel') {
            this.close(true);
          }
        });
      });

      const labelInput = this.toolbar.querySelector('[data-field="label"]');
      if (labelInput && selected) {
        labelInput.addEventListener('input', () => {
          selected.label = labelInput.value;
          this._renderBoxes();
        });
      }

      const shapeSelect = this.toolbar.querySelector('[data-field="shape"]');
      if (shapeSelect && selected) {
        shapeSelect.addEventListener('change', () => {
          selected.shape = shapeSelect.value;
          this._renderBoxes();
          this._drawMask();
        });
      }

      const aspectSelect = this.toolbar.querySelector('[data-field="aspect"]');
      if (aspectSelect && selected) {
        aspectSelect.addEventListener('change', () => {
          this.aspectLock = aspectSelect.value;
          if (this.aspectLock !== 'free') {
            this._applyAspectToCrop(selected, this.aspectLock);
            this._renderAll();
          }
        });
      }
    }

    _getAspectNumeric(aspectStr) {
      if (!aspectStr || aspectStr === 'free') return null;
      const [a, b] = aspectStr.split(':').map(Number);
      if (!a || !b) return null;
      return a / b;
    }

    _applyAspectToCrop(crop, aspectStr) {
      const targetAr = this._getAspectNumeric(aspectStr);
      if (!targetAr || !this.video) return;
      const vw = this.video.videoWidth || 1920;
      const vh = this.video.videoHeight || 1080;
      const videoAr = vw / vh;
      // In normalized coords: (w * vw) / (h * vh) = targetAr => w / h = targetAr / videoAr
      const normRatio = targetAr / videoAr;
      const cx = crop.x + crop.w / 2;
      const cy = crop.y + crop.h / 2;
      let newW = crop.w;
      let newH = newW / normRatio;
      if (newH > 1) {
        newH = 0.9;
        newW = newH * normRatio;
      }
      if (newW > 1) {
        newW = 0.9;
        newH = newW / normRatio;
      }
      crop.w = Shared.clamp(newW, 0.05, 1);
      crop.h = Shared.clamp(newH, 0.05, 1);
      crop.x = Shared.clamp(cx - crop.w / 2, 0, 1 - crop.w);
      crop.y = Shared.clamp(cy - crop.h / 2, 0, 1 - crop.h);
    }

    _onStagePointerDown(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const stageRect = this.stage.getBoundingClientRect();
      if (stageRect.width < 1 || stageRect.height < 1) return;

      const nx = Shared.clamp((e.clientX - stageRect.left) / stageRect.width, 0, 1);
      const ny = Shared.clamp((e.clientY - stageRect.top) / stageRect.height, 0, 1);

      const handleEl = e.target.closest('[data-handle]');
      if (handleEl && !this.drawMode) {
        const crop = this.crops.find((c) => c.id === handleEl.dataset.cropId);
        if (crop) {
          this.selectedId = crop.id;
          this.dragState = {
            mode: 'resize',
            handle: handleEl.dataset.handle,
            cropId: crop.id,
            startX: nx,
            startY: ny,
            orig: { ...crop }
          };
          this.toolbar?.classList.add('is-dragging');
          return;
        }
      }

      const boxEl = e.target.closest('[data-crop-id]');
      if (boxEl && !this.drawMode) {
        const crop = this.crops.find((c) => c.id === boxEl.dataset.cropId);
        if (crop) {
          this.selectedId = crop.id;
          this._renderAll();
          this.dragState = {
            mode: 'move',
            cropId: crop.id,
            startX: nx,
            startY: ny,
            orig: { ...crop }
          };
          this.toolbar?.classList.add('is-dragging');
          return;
        }
      }

      // Start drawing a brand new crop rectangle
      const newId = Shared.generateId('crop');
      const idx = this.crops.length + 1;
      const newCrop = {
        id: newId,
        label: idx === 1 ? '메인' : `영역 ${idx}`,
        x: nx,
        y: ny,
        w: 0.01,
        h: 0.01,
        shape: 'rect'
      };
      this.crops.push(newCrop);
      this.selectedId = newId;
      this.drawMode = false;
      this.dragState = {
        mode: 'draw',
        cropId: newId,
        anchorX: nx,
        anchorY: ny
      };
      this.toolbar?.classList.add('is-dragging');
      this._renderAll();
    }

    _onPointerMove(e) {
      if (this.toolbarDrag) {
        this.toolbarCustomPos = {
          left: this.toolbarDrag.origLeft + (e.clientX - this.toolbarDrag.startX),
          top: this.toolbarDrag.origTop + (e.clientY - this.toolbarDrag.startY)
        };
        return;
      }
      if (!this.dragState || !this.stage) return;
      this.toolbar?.classList.add('is-dragging');
      const stageRect = this.stage.getBoundingClientRect();
      if (stageRect.width < 1 || stageRect.height < 1) return;

      const nx = Shared.clamp((e.clientX - stageRect.left) / stageRect.width, 0, 1);
      const ny = Shared.clamp((e.clientY - stageRect.top) / stageRect.height, 0, 1);
      const crop = this.crops.find((c) => c.id === this.dragState.cropId);
      if (!crop) return;

      const minSize = 0.03;

      if (this.dragState.mode === 'draw') {
        const ax = this.dragState.anchorX;
        const ay = this.dragState.anchorY;
        let x1 = Math.min(ax, nx);
        let y1 = Math.min(ay, ny);
        let w = Math.max(minSize, Math.abs(nx - ax));
        let h = Math.max(minSize, Math.abs(ny - ay));

        const targetAr = this._getAspectNumeric(this.aspectLock);
        if (targetAr && this.video) {
          const vw = this.video.videoWidth || 1920;
          const vh = this.video.videoHeight || 1080;
          const normRatio = targetAr / (vw / vh);
          h = w / normRatio;
          if (y1 + h > 1) {
            h = 1 - y1;
            w = h * normRatio;
          }
        }
        crop.x = Shared.clamp(x1, 0, 1 - w);
        crop.y = Shared.clamp(y1, 0, 1 - h);
        crop.w = Shared.clamp(w, minSize, 1);
        crop.h = Shared.clamp(h, minSize, 1);
      } else if (this.dragState.mode === 'move') {
        const dx = nx - this.dragState.startX;
        const dy = ny - this.dragState.startY;
        crop.x = Shared.clamp(this.dragState.orig.x + dx, 0, 1 - this.dragState.orig.w);
        crop.y = Shared.clamp(this.dragState.orig.y + dy, 0, 1 - this.dragState.orig.h);
      } else if (this.dragState.mode === 'resize') {
        const o = this.dragState.orig;
        const handle = this.dragState.handle;
        let left = o.x;
        let top = o.y;
        let right = o.x + o.w;
        let bottom = o.y + o.h;

        if (handle.includes('w')) left = Math.min(nx, right - minSize);
        if (handle.includes('e')) right = Math.max(nx, left + minSize);
        if (handle.includes('n')) top = Math.min(ny, bottom - minSize);
        if (handle.includes('s')) bottom = Math.max(ny, top + minSize);

        let w = right - left;
        let h = bottom - top;

        const targetAr = this._getAspectNumeric(this.aspectLock);
        if (targetAr && this.video) {
          const vw = this.video.videoWidth || 1920;
          const vh = this.video.videoHeight || 1080;
          const normRatio = targetAr / (vw / vh);
          if (handle === 'n' || handle === 's') {
            w = h * normRatio;
          } else {
            h = w / normRatio;
          }
          if (handle.includes('w')) left = right - w;
          if (handle.includes('n')) top = bottom - h;
        }

        crop.x = Shared.clamp(left, 0, 1 - minSize);
        crop.y = Shared.clamp(top, 0, 1 - minSize);
        crop.w = Shared.clamp(w, minSize, 1 - crop.x);
        crop.h = Shared.clamp(h, minSize, 1 - crop.y);
      }

      this._renderBoxes();
      this._drawMask();
      const dimEl = this.toolbar?.querySelector('.clipview-tb-dim');
      if (dimEl) {
        const vw = this.video?.videoWidth || 1920;
        const vh = this.video?.videoHeight || 1080;
        dimEl.textContent = `${Math.round(crop.w * vw)}×${Math.round(crop.h * vh)}px`;
      }
    }

    _onPointerUp() {
      if (this.toolbarDrag) {
        this.toolbarDrag = null;
        return;
      }
      if (!this.dragState) return;
      this.toolbar?.classList.remove('is-dragging');
      if (this.dragState.mode === 'draw') {
        const crop = this.crops.find((c) => c.id === this.dragState.cropId);
        // If accidental tiny click (< 3%), give a helpful 40% default box centered around click
        if (crop && crop.w <= 0.035 && crop.h <= 0.035) {
          crop.w = 0.45;
          crop.h = 0.45;
          crop.x = Shared.clamp(crop.x - 0.225, 0, 1 - crop.w);
          crop.y = Shared.clamp(crop.y - 0.225, 0, 1 - crop.h);
        }
      }
      this.dragState = null;
      this._renderAll();
    }

    _onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close(true);
      } else if (e.key === 'Enter' && !Shared.isEditableTarget(e.target)) {
        if (this.crops.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          this._finish('apply');
        }
      }
    }

    _finish(mode) {
      if (this.crops.length === 0 && mode !== 'options') return;
      const prepared = this.crops.map((c) => ({
        ...c,
        thumbnailDataUrl: captureCropThumbnail(this.video, c)
      }));
      const callbacks = {
        apply: this.onApply,
        pip: this.onOpenPip,
        options: this.onOpenOptions
      };
      this.close(false);
      if (typeof callbacks[mode] === 'function') {
        callbacks[mode](prepared);
      }
    }

    _escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }
  }

  global.ClipViewEditor = {
    CropEditor,
    captureCropThumbnail,
    getVideoDisplayRect
  };
})(window);
