/**
 * Layer 4 — Studio Stage & Sidebar View.
 * Pure UI component: receives state via injected getters and emits intents via callbacks.
 * Zero direct chrome.storage calls.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewGeometry.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { clamp, escapeHtml, formatShortcut } = global.ClipViewUtils;
  const { computeContainedSize, getCropAspectRatio, snapValue, resizeRectFromHandle } = global.ClipViewGeometry;

  class StudioView {
    constructor(callbacks) {
      this.callbacks = callbacks;
      this.dragState = null;

      this.pipAspectPreset = document.getElementById('pipAspectPreset');
      this.canvasWidthInput = document.getElementById('canvasWidthInput');
      this.canvasHeightInput = document.getElementById('canvasHeightInput');
      this.bgColorInput = document.getElementById('bgColorInput');
      this.snapGridCheck = document.getElementById('snapGridCheck');
      this.sourceInfo = document.getElementById('sourceInfo');
      this.cropItemsList = document.getElementById('cropItemsList');
      this.stageWrapper = document.getElementById('stageWrapper');
      this.pipStage = document.getElementById('pipStage');
      this.pipTilesLayer = document.getElementById('pipTilesLayer');
      this.btnOpenPip = document.getElementById('btnOpenPipFromStudio');

      this._bindEvents();
    }

    isDragging() {
      return Boolean(this.dragState);
    }

    setPipButtonActive(active) {
      this.btnOpenPip.textContent = active ? '통합 PiP 닫기' : '통합 PiP 창 띄우기';
    }

    render({ entries, sessionCount, layout, selectedCropId, pickerShortcut }) {
      if (entries.length === 0) {
        this.sourceInfo.innerHTML =
          '아직 크롭한 영상이 없습니다. 여러 탭에서 단축키(<b>' +
          formatShortcut(pickerShortcut) +
          '</b>)로 영상을 크롭하면 이곳에 자동으로 모여 함께 배치할 수 있습니다.';
        this.cropItemsList.innerHTML = `
          <div class="empty-state">
            <p>크롭된 창이 없습니다.</p>
            <button id="btnLoadDemo" class="btn-sm" style="margin-top:10px;">멀티탭 합방 배치 체험하기</button>
          </div>
        `;
        document.getElementById('btnLoadDemo')?.addEventListener('click', () => {
          this.callbacks.onLoadDemo();
        });
        this.pipTilesLayer.innerHTML = '';
        this._sizeStageBox(
          C.DEFAULT_PIP_CANVAS.canvasWidth,
          C.DEFAULT_PIP_CANVAS.canvasHeight,
          C.DEFAULT_PIP_CANVAS.bgColor
        );
        return;
      }

      this.sourceInfo.textContent = `연결된 탭 ${sessionCount}개 · 크롭 창 ${entries.length}개`;
      this.canvasWidthInput.value = layout.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth;
      this.canvasHeightInput.value = layout.canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight;
      this.bgColorInput.value = layout.bgColor || C.DEFAULT_PIP_CANVAS.bgColor;
      this.snapGridCheck.checked = layout.snapGrid !== false;

      const presetVal = `${layout.canvasWidth}x${layout.canvasHeight}`;
      const hasOption = Array.from(this.pipAspectPreset.options).some((o) => o.value === presetVal);
      this.pipAspectPreset.value = hasOption ? presetVal : 'custom';

      this._renderSidebarList(entries, layout, selectedCropId);
      this.renderStage(entries, layout, selectedCropId);
    }

    renderStage(entries, layout, selectedCropId) {
      if (!layout) return;
      const { stageW } = this._sizeStageBox(layout.canvasWidth, layout.canvasHeight, layout.bgColor);

      this.pipTilesLayer.innerHTML = '';
      const entryMap = new Map(entries.map((e, idx) => [e.crop.id, { ...e, idx }]));
      const sorted = [...layout.items]
        .filter((it) => it.visible !== false && entryMap.has(it.cropId))
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

      for (const item of sorted) {
        const { crop, idx } = entryMap.get(item.cropId);
        const color = C.CROP_COLORS[idx % C.CROP_COLORS.length];
        const isSelected = crop.id === selectedCropId;

        const tile = document.createElement('div');
        tile.className = `pip-tile ${isSelected ? 'is-selected' : ''}`;
        tile.dataset.cropId = crop.id;
        tile.style.left = `${item.x * 100}%`;
        tile.style.top = `${item.y * 100}%`;
        tile.style.width = `${item.w * 100}%`;
        tile.style.height = `${item.h * 100}%`;
        tile.style.zIndex = String(item.zIndex || 1);

        const shape = item.shape || crop.shape || C.CROP_SHAPES.RECT;
        const scaleFactor = stageW / (layout.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth);
        if (shape === C.CROP_SHAPES.CIRCLE) {
          tile.style.borderRadius = '50%';
        } else if (shape === C.CROP_SHAPES.ROUNDED) {
          tile.style.borderRadius = `${Math.round((item.borderRadius || C.BORDER_RADIUS.DEFAULT_ROUNDED) * scaleFactor)}px`;
        } else {
          tile.style.borderRadius = '0px';
        }

        if (crop.thumbnailDataUrl) {
          const img = document.createElement('img');
          img.src = crop.thumbnailDataUrl;
          tile.appendChild(img);
        } else {
          const fb = document.createElement('div');
          fb.className = 'pip-tile-fallback';
          fb.textContent = `#${idx + 1} ${crop.label || '영역'}`;
          tile.appendChild(fb);
        }

        const badge = document.createElement('div');
        badge.className = 'pip-tile-badge';
        badge.style.background = color;
        badge.textContent = `#${idx + 1} ${crop.label || '영역'}`;
        tile.appendChild(badge);

        const dim = document.createElement('div');
        dim.className = 'pip-tile-dim';
        dim.textContent = `${Math.round(item.w * layout.canvasWidth)}×${Math.round(item.h * layout.canvasHeight)}`;
        tile.appendChild(dim);

        if (isSelected) {
          for (const h of C.RESIZE_HANDLES) {
            const handle = document.createElement('div');
            handle.className = `tile-handle h-${h}`;
            handle.dataset.handle = h;
            handle.dataset.cropId = crop.id;
            tile.appendChild(handle);
          }
        }

        this.pipTilesLayer.appendChild(tile);
      }
    }

    _sizeStageBox(canvasW, canvasH, bgColor) {
      const cfg = C.UI_CONFIG;
      const wrapW = Math.max(cfg.STAGE_MIN_WIDTH_PX, this.stageWrapper.clientWidth - cfg.STAGE_PADDING_PX);
      const wrapH = Math.max(cfg.STAGE_MIN_HEIGHT_PX, this.stageWrapper.clientHeight - cfg.STAGE_PADDING_PX);
      const { w, h } = computeContainedSize(canvasW, canvasH, wrapW, wrapH);
      this.pipStage.style.width = `${w}px`;
      this.pipStage.style.height = `${h}px`;
      this.pipStage.style.background = bgColor || C.COLORS.STAGE_BG;
      return { stageW: w, stageH: h };
    }

    _groupEntriesBySource(entries) {
      const groups = new Map();
      entries.forEach((entry, globalIdx) => {
        if (!groups.has(entry.sourceId)) {
          groups.set(entry.sourceId, { session: entry.session, items: [] });
        }
        groups.get(entry.sourceId).items.push({ ...entry, globalIdx });
      });
      return groups;
    }

    _renderSidebarList(entries, layout, selectedCropId) {
      this.cropItemsList.innerHTML = '';
      const groups = this._groupEntriesBySource(entries);
      let tabOrder = 0;

      for (const [sourceId, group] of groups.entries()) {
        tabOrder += 1;
        this.cropItemsList.appendChild(this._createGroupHeader(sourceId, group.session, tabOrder));

        for (const entry of group.items) {
          const item = layout.items.find((it) => it.cropId === entry.crop.id);
          if (!item) continue;
          this.cropItemsList.appendChild(
            this._createCropCard(entry, item, layout, selectedCropId)
          );
        }
      }
    }

    _createGroupHeader(sourceId, sess, tabOrder) {
      const groupHead = document.createElement('div');
      groupHead.className = 'source-group-head';
      groupHead.innerHTML = `
        <span class="source-group-title" title="${escapeHtml(sess.title || sess.url)}">
          [탭 ${tabOrder}] ${escapeHtml(sess.title || sess.url || '영상')}
        </span>
        <div class="source-group-btns">
          ${typeof sess.tabId === 'number' ? `<button class="btn-xs" data-tab-focus="${sess.tabId}" title="이 탭으로 이동">이동</button>` : ''}
          <button class="btn-xs danger" data-tab-remove="${escapeHtml(sourceId)}" title="스튜디오에서 제거">제외</button>
        </div>
      `;

      groupHead.querySelector('[data-tab-focus]')?.addEventListener('click', () => {
        chrome.tabs.update(sess.tabId, { active: true }).catch(() => {});
      });

      groupHead.querySelector('[data-tab-remove]')?.addEventListener('click', () => {
        this.callbacks.onRemoveSession(sourceId);
      });

      return groupHead;
    }

    _createCropCard(entry, item, layout, selectedCropId) {
      const { crop, sourceId, videoWidth, videoHeight, globalIdx } = entry;
      const color = C.CROP_COLORS[globalIdx % C.CROP_COLORS.length];
      const pxW = Math.round(crop.w * videoWidth);
      const pxH = Math.round(crop.h * videoHeight);

      const card = document.createElement('div');
      card.className = `crop-item-card ${crop.id === selectedCropId ? 'is-selected' : ''}`;

      const thumbHtml = crop.thumbnailDataUrl
        ? `<img src="${crop.thumbnailDataUrl}" class="crop-thumb" style="border-color:${color}" />`
        : `<div class="crop-thumb-placeholder" style="border-color:${color}">#${globalIdx + 1}</div>`;

      card.innerHTML = `
        <div class="crop-item-head">
          ${thumbHtml}
          <div class="crop-item-meta">
            <div class="crop-item-title">#${globalIdx + 1} ${escapeHtml(crop.label || '영역')}</div>
            <div class="crop-item-sub">원본 ${pxW}×${pxH}px · z:${item.zIndex || 1}</div>
          </div>
          <label class="check-field" title="PiP 표시 여부">
            <input type="checkbox" data-prop="visible" ${item.visible !== false ? 'checked' : ''} />
          </label>
        </div>
        <div class="crop-item-controls">
          <label>
            <span>모양</span>
            <select data-prop="shape" class="input-select" style="padding:3px 5px;font-size:11px;">
              <option value="rect" ${(item.shape || crop.shape) === 'rect' ? 'selected' : ''}>직사각형</option>
              <option value="rounded" ${(item.shape || crop.shape) === 'rounded' ? 'selected' : ''}>둥근 사각</option>
              <option value="circle" ${(item.shape || crop.shape) === 'circle' ? 'selected' : ''}>원형/타원</option>
            </select>
          </label>
          <label>
            <span>비율 고정</span>
            <input type="checkbox" data-prop="lockAspect" ${item.lockAspect ? 'checked' : ''} />
          </label>
          <label style="grid-column: span 2;">
            <span data-radius-label>둥글기 (${item.borderRadius || 0}px)</span>
            <input type="range" data-prop="borderRadius" min="0" max="${C.BORDER_RADIUS.SLIDER_MAX}" value="${item.borderRadius || 0}" />
          </label>
        </div>
        <div class="crop-item-z">
          <span style="font-size:11px;color:#94a3b8;">레이어 순서</span>
          <div style="display:flex;gap:4px;">
            <button class="btn-xs" data-z="down">뒤로</button>
            <button class="btn-xs" data-z="up">앞으로</button>
          </div>
        </div>
      `;

      this._bindCardEvents(card, { sourceId, crop, item, videoWidth, videoHeight, layout, selectedCropId });
      return card;
    }

    _bindCardEvents(card, { sourceId, crop, item, videoWidth, videoHeight, layout, selectedCropId }) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('select, input, button, label')) return;
        if (selectedCropId === crop.id) return;
        this.callbacks.onSelectCrop(crop.id);
      });

      card.querySelector('[data-prop="visible"]').addEventListener('change', (e) => {
        this.callbacks.onUpdateItem(crop.id, { visible: e.target.checked }, { saveLayout: true, rerenderStage: true });
      });

      card.querySelector('[data-prop="shape"]').addEventListener('change', (e) => {
        const nextShape = e.target.value;
        const itemPatch = { shape: nextShape };
        if (nextShape === C.CROP_SHAPES.RECT) {
          itemPatch.borderRadius = C.BORDER_RADIUS.RECT;
        } else if (nextShape === C.CROP_SHAPES.ROUNDED && (!item.borderRadius || item.borderRadius === 0)) {
          itemPatch.borderRadius = C.BORDER_RADIUS.DEFAULT_ROUNDED;
        }
        this.callbacks.onUpdateShape(sourceId, crop.id, nextShape, itemPatch);
      });

      card.querySelector('[data-prop="lockAspect"]').addEventListener('change', (e) => {
        const lockAspect = e.target.checked;
        const patch = { lockAspect };
        if (lockAspect) {
          const ar = getCropAspectRatio(crop, videoWidth, videoHeight);
          patch.h = clamp(
            (item.w * layout.canvasWidth) / ar / layout.canvasHeight,
            C.LAYOUT_CONFIG.MIN_ITEM_SIZE,
            1 - item.y
          );
        }
        this.callbacks.onUpdateItem(crop.id, patch, { saveLayout: true, rerenderStage: true });
      });

      const radiusLabel = card.querySelector('[data-radius-label]');
      const shapeSelect = card.querySelector('[data-prop="shape"]');
      const radiusInput = card.querySelector('[data-prop="borderRadius"]');

      radiusInput.addEventListener('input', (e) => {
        const val = Number(e.target.value);
        if (radiusLabel) radiusLabel.textContent = `둥글기 (${val}px)`;
        let nextShape = item.shape || crop.shape;
        if (val === 0) {
          nextShape = C.CROP_SHAPES.RECT;
          if (shapeSelect) shapeSelect.value = C.CROP_SHAPES.RECT;
        } else if (nextShape === C.CROP_SHAPES.RECT) {
          nextShape = C.CROP_SHAPES.ROUNDED;
          if (shapeSelect) shapeSelect.value = C.CROP_SHAPES.ROUNDED;
        }
        this.callbacks.onRadiusPreview(sourceId, crop.id, val, nextShape);
      });

      radiusInput.addEventListener('change', () => {
        this.callbacks.onRadiusCommit();
      });

      card.querySelector('[data-z="up"]').addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onUpdateItem(
          crop.id,
          { zIndex: (item.zIndex || 1) + 1 },
          { saveLayout: true, rerenderAll: true }
        );
      });

      card.querySelector('[data-z="down"]').addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onUpdateItem(
          crop.id,
          { zIndex: Math.max(0, (item.zIndex || 1) - 1) },
          { saveLayout: true, rerenderAll: true }
        );
      });
    }

    _bindEvents() {
      this.pipTilesLayer.addEventListener('pointerdown', (e) => {
        const layout = this.callbacks.getLayout();
        if (!layout) return;
        const handleEl = e.target.closest('[data-handle]');
        const tileEl = e.target.closest('.pip-tile');
        if (!handleEl && !tileEl) return;

        const cropId = handleEl ? handleEl.dataset.cropId : tileEl.dataset.cropId;
        const item = layout.items.find((it) => it.cropId === cropId);
        if (!item) return;

        e.preventDefault();
        this.dragState = {
          mode: handleEl ? 'resize' : 'move',
          handle: handleEl?.dataset.handle || null,
          cropId,
          startX: e.clientX,
          startY: e.clientY,
          orig: { ...item }
        };
        this.callbacks.onSelectCrop(cropId);
      });

      window.addEventListener('pointermove', (e) => {
        if (!this.dragState) return;
        const layout = this.callbacks.getLayout();
        if (!layout) return;

        const rect = this.pipStage.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return;

        const entries = this.callbacks.getEntries();
        const entry = entries.find((en) => en.crop.id === this.dragState.cropId);
        const item = layout.items.find((it) => it.cropId === this.dragState.cropId);
        if (!item || !entry) return;

        const dx = (e.clientX - this.dragState.startX) / rect.width;
        const dy = (e.clientY - this.dragState.startY) / rect.height;
        const minSize = C.LAYOUT_CONFIG.STUDIO_MIN_SIZE;

        let patch;
        if (this.dragState.mode === 'move') {
          let nx = clamp(this.dragState.orig.x + dx, 0, 1 - item.w);
          let ny = clamp(this.dragState.orig.y + dy, 0, 1 - item.h);
          if (layout.snapGrid !== false) {
            nx = snapValue(nx, [0, 0.5 - item.w / 2, 1 - item.w]);
            ny = snapValue(ny, [0, 0.5 - item.h / 2, 1 - item.h]);
          }
          patch = { x: nx, y: ny };
        } else {
          let normRatio = null;
          if (item.lockAspect) {
            const ar = getCropAspectRatio(
              entry.crop,
              entry.videoWidth || C.VIDEO_DEFAULTS.WIDTH,
              entry.videoHeight || C.VIDEO_DEFAULTS.HEIGHT
            );
            const canvasAr =
              (layout.canvasWidth || C.DEFAULT_PIP_CANVAS.canvasWidth) /
              (layout.canvasHeight || C.DEFAULT_PIP_CANVAS.canvasHeight);
            normRatio = ar / canvasAr;
          }
          patch = resizeRectFromHandle({
            orig: this.dragState.orig,
            handle: this.dragState.handle,
            dx,
            dy,
            minSize,
            normRatio
          });
        }

        this.callbacks.onUpdateItem(this.dragState.cropId, patch, { rerenderStage: true });
      });

      window.addEventListener('pointerup', () => {
        if (!this.dragState) return;
        this.dragState = null;
        this.callbacks.onDragCommit();
      });

      window.addEventListener('resize', () => {
        if (document.getElementById('tab-studio').classList.contains('is-active')) {
          this.callbacks.onStageResize();
        }
      });

      this.pipAspectPreset.addEventListener('change', () => {
        if (this.pipAspectPreset.value === 'custom') return;
        const [w, h] = this.pipAspectPreset.value.split('x').map(Number);
        this.callbacks.onCanvasAspectPreset(w, h);
      });

      const onCanvasDimInput = () => {
        const w = clamp(
          Number(this.canvasWidthInput.value) || C.DEFAULT_PIP_CANVAS.canvasWidth,
          C.CANVAS_LIMITS.MIN_WIDTH,
          C.CANVAS_LIMITS.MAX_WIDTH
        );
        const h = clamp(
          Number(this.canvasHeightInput.value) || C.DEFAULT_PIP_CANVAS.canvasHeight,
          C.CANVAS_LIMITS.MIN_HEIGHT,
          C.CANVAS_LIMITS.MAX_HEIGHT
        );
        this.callbacks.onCanvasMetaChange({ canvasWidth: w, canvasHeight: h }, true);
      };
      this.canvasWidthInput.addEventListener('change', onCanvasDimInput);
      this.canvasHeightInput.addEventListener('change', onCanvasDimInput);

      this.bgColorInput.addEventListener('input', () => {
        this.callbacks.onCanvasMetaChange({ bgColor: this.bgColorInput.value }, false);
      });
      this.bgColorInput.addEventListener('change', () => this.callbacks.onSaveLayout());

      this.snapGridCheck.addEventListener('change', () => {
        this.callbacks.onCanvasMetaChange({ snapGrid: this.snapGridCheck.checked }, false, true);
      });

      document.querySelectorAll('[data-auto]').forEach((btn) => {
        btn.addEventListener('click', () => this.callbacks.onAutoLayout(btn.dataset.auto));
      });

      document.getElementById('btnReloadSession').addEventListener('click', () => {
        this.callbacks.onReload();
      });

      this.btnOpenPip.addEventListener('click', () => {
        this.callbacks.onToggleUnifiedPip();
      });

      document.getElementById('btnSaveCurrentPreset').addEventListener('click', () => {
        this.callbacks.onSavePreset();
      });
    }
  }

  global.ClipViewStudioView = {
    StudioView
  };
})(window);
