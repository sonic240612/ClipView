/**
 * Layer 3 — Interactive Crop Overlay Editor UI.
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewGeometry, ClipViewCompositor, ClipViewCropMath.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp, generateId, escapeHtml, isEditableTarget, cloneData } = global.ClipViewUtils;
  const { traceShapePath } = global.ClipViewGeometry;
  const { captureCropThumbnail } = global.ClipViewCompositor;
  const CropMath = global.ClipViewCropMath;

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
        this.crops = cloneData(initialCrops);
        this.selectedId = this.crops[0].id;
        this.drawMode = false;
      } else {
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

    _getVideoDimensions() {
      return {
        vw: this.video?.videoWidth || C.VIDEO_DEFAULTS.WIDTH,
        vh: this.video?.videoHeight || C.VIDEO_DEFAULTS.HEIGHT
      };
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
      const rect = CropMath.getVideoDisplayRect(this.video);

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

      if (this.toolbar) {
        const pos = CropMath.computeToolbarPosition({
          videoRect: rect,
          toolbarWidth: this.toolbar.offsetWidth || C.EDITOR_CONFIG.TOOLBAR_FALLBACK_WIDTH,
          toolbarHeight: this.toolbar.offsetHeight || C.EDITOR_CONFIG.TOOLBAR_FALLBACK_HEIGHT,
          customPos: this.toolbarCustomPos,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        });
        this.toolbar.style.left = `${pos.left}px`;
        this.toolbar.style.top = `${pos.top}px`;
      }

      this.rafId = requestAnimationFrame(this._syncLoop);
    }

    _drawMask() {
      if (!this.maskCanvas) return;
      const ctx = this.maskCanvas.getContext('2d');
      const w = this.maskCanvas.width;
      const h = this.maskCanvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = C.COLORS.EDITOR_MASK;
      ctx.fillRect(0, 0, w, h);

      // Punch holes for crop boxes using shared shape tracer
      ctx.globalCompositeOperation = 'destination-out';
      for (const crop of this.crops) {
        const x = crop.x * w;
        const y = crop.y * h;
        const cw = crop.w * w;
        const ch = crop.h * h;
        const radius = Math.min(
          C.BORDER_RADIUS.EDITOR_MASK_MAX,
          cw * C.BORDER_RADIUS.EDITOR_MASK_RATIO,
          ch * C.BORDER_RADIUS.EDITOR_MASK_RATIO
        );
        traceShapePath(ctx, x, y, cw, ch, crop.shape || C.CROP_SHAPES.RECT, radius);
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

      const { vw, vh } = this._getVideoDimensions();
      const stageRect = this.stage ? this.stage.getBoundingClientRect() : null;

      this.crops.forEach((crop, idx) => {
        const color = C.CROP_COLORS[idx % C.CROP_COLORS.length];
        const isSelected = crop.id === this.selectedId;

        const box = document.createElement('div');
        box.className = `clipview-crop-box${isSelected ? ' is-selected' : ''}${crop.shape === C.CROP_SHAPES.CIRCLE ? ' is-circle' : crop.shape === C.CROP_SHAPES.ROUNDED ? ' is-rounded' : ''}`;
        box.style.left = `${crop.x * 100}%`;
        box.style.top = `${crop.y * 100}%`;
        box.style.width = `${crop.w * 100}%`;
        box.style.height = `${crop.h * 100}%`;
        box.style.borderColor = color;
        box.dataset.cropId = crop.id;

        const tag = document.createElement('div');
        const tagTopOnScreen = stageRect
          ? stageRect.top + crop.y * stageRect.height
          : crop.y * C.EDITOR_CONFIG.TAG_FALLBACK_HEIGHT_PX;
        const placeInside =
          tagTopOnScreen < C.EDITOR_CONFIG.TAG_FLIP_TOP_PX ||
          crop.y < C.EDITOR_CONFIG.TAG_FLIP_TOP_NORM;
        tag.className = `clipview-crop-tag${placeInside ? ' is-inside' : ''}`;
        tag.style.background = color;
        tag.textContent = `#${idx + 1} ${crop.label || '영역'} (${Math.round(crop.w * vw)}×${Math.round(crop.h * vh)})`;
        box.appendChild(tag);

        if (isSelected) {
          for (const hName of C.RESIZE_HANDLES) {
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

    _buildToolbarHtml(selected) {
      const { vw, vh } = this._getVideoDimensions();
      const pillsHtml = this.crops
        .map((c, idx) => {
          const color = C.CROP_COLORS[idx % C.CROP_COLORS.length];
          const active = c.id === this.selectedId ? 'is-active' : '';
          return `<button type="button" class="clipview-tb-pill ${active}" data-action="select-crop" data-id="${c.id}">
            <span class="clipview-tb-swatch" style="background:${color}"></span>
            <span>#${idx + 1} ${escapeHtml(c.label || `크롭 ${idx + 1}`)}</span>
          </button>`;
        })
        .join('');

      const selectedControlsHtml = selected
        ? `
          <div class="clipview-tb-row">
            <label class="clipview-tb-field">
              <span>이름</span>
              <input type="text" class="clipview-tb-input" data-field="label" value="${escapeHtml(selected.label || '')}" placeholder="예: 메인, 캠" maxlength="20" />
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

      return `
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
    }

    _renderToolbar() {
      if (!this.toolbar) return;
      const selected = this.crops.find((c) => c.id === this.selectedId) || null;
      this.toolbar.innerHTML = this._buildToolbarHtml(selected);
      this._bindToolbarEvents(selected);
    }

    _bindToolbarEvents(selected) {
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

      this.toolbar.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', () => this._handleToolbarAction(btn.dataset.action, btn.dataset.id));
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
            const { vw, vh } = this._getVideoDimensions();
            const nextRect = CropMath.computeAspectLockedCropRect(selected, this.aspectLock, vw, vh);
            if (nextRect) {
              Object.assign(selected, nextRect);
              this._renderAll();
            }
          }
        });
      }
    }

    _handleToolbarAction(action, id) {
      if (action === 'select-crop') {
        this.selectedId = id;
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
    }

    _toNormalizedStagePoint(clientX, clientY) {
      const stageRect = this.stage.getBoundingClientRect();
      if (stageRect.width < 1 || stageRect.height < 1) return null;
      return {
        nx: clamp((clientX - stageRect.left) / stageRect.width, 0, 1),
        ny: clamp((clientY - stageRect.top) / stageRect.height, 0, 1)
      };
    }

    _onStagePointerDown(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const pt = this._toNormalizedStagePoint(e.clientX, e.clientY);
      if (!pt) return;
      const { nx, ny } = pt;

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

      const newId = generateId('crop');
      const idx = this.crops.length + 1;
      const initSize = C.LAYOUT_CONFIG.NEW_CROP_INITIAL_SIZE;
      this.crops.push({
        id: newId,
        label: idx === 1 ? '메인' : `영역 ${idx}`,
        x: nx,
        y: ny,
        w: initSize,
        h: initSize,
        shape: C.CROP_SHAPES.RECT
      });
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

      const pt = this._toNormalizedStagePoint(e.clientX, e.clientY);
      if (!pt) return;
      const { nx, ny } = pt;
      const crop = this.crops.find((c) => c.id === this.dragState.cropId);
      if (!crop) return;

      const { vw, vh } = this._getVideoDimensions();
      if (this.dragState.mode === 'draw') {
        Object.assign(crop, CropMath.computeDrawnCropRect({
          anchorX: this.dragState.anchorX,
          anchorY: this.dragState.anchorY,
          nx,
          ny,
          aspectStr: this.aspectLock,
          videoWidth: vw,
          videoHeight: vh
        }));
      } else if (this.dragState.mode === 'move') {
        Object.assign(crop, CropMath.computeMovedCropRect(
          this.dragState.orig,
          nx - this.dragState.startX,
          ny - this.dragState.startY
        ));
      } else if (this.dragState.mode === 'resize') {
        Object.assign(crop, CropMath.computeResizedCropRect({
          orig: this.dragState.orig,
          handle: this.dragState.handle,
          nx,
          ny,
          aspectStr: this.aspectLock,
          videoWidth: vw,
          videoHeight: vh
        }));
      }

      this._renderBoxes();
      this._drawMask();
      const dimEl = this.toolbar?.querySelector('.clipview-tb-dim');
      if (dimEl) {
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
        const cfg = C.LAYOUT_CONFIG;
        if (crop && crop.w <= cfg.CROP_TAP_THRESHOLD && crop.h <= cfg.CROP_TAP_THRESHOLD) {
          crop.w = cfg.CROP_DEFAULT_BOX_SIZE;
          crop.h = cfg.CROP_DEFAULT_BOX_SIZE;
          crop.x = clamp(crop.x - cfg.CROP_DEFAULT_BOX_HALF, 0, 1 - crop.w);
          crop.y = clamp(crop.y - cfg.CROP_DEFAULT_BOX_HALF, 0, 1 - crop.h);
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
      } else if (e.key === 'Enter' && !isEditableTarget(e.target)) {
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
  }

  global.ClipViewEditor = {
    CropEditor,
    captureCropThumbnail,
    getVideoDisplayRect: CropMath.getVideoDisplayRect
  };
})(window);
