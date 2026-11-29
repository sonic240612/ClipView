(async function () {
  'use strict';

  const Shared = window.ClipViewShared;

  let settings = { ...Shared.DEFAULT_SETTINGS };
  let tabSessions = {}; // sourceId -> session
  let studioLayout = null;
  let selectedCropId = null;
  let recordingKeyField = null;
  let dragState = null;

  // Unified Multi-Tab PiP state
  let unifiedPip = {
    active: false,
    pipWindow: null,
    canvas: null,
    ctx: null,
    rafId: null,
    isEditingInPip: false,
    dragState: null,
    streams: new Map() // sourceId -> { streamSessionId, pc, videoEl, mediaStream }
  };

  const saveStatus = document.getElementById('saveStatus');
  const pipAspectPreset = document.getElementById('pipAspectPreset');
  const canvasWidthInput = document.getElementById('canvasWidthInput');
  const canvasHeightInput = document.getElementById('canvasHeightInput');
  const bgColorInput = document.getElementById('bgColorInput');
  const snapGridCheck = document.getElementById('snapGridCheck');
  const sourceInfo = document.getElementById('sourceInfo');
  const cropItemsList = document.getElementById('cropItemsList');
  const stageWrapper = document.getElementById('stageWrapper');
  const pipStage = document.getElementById('pipStage');
  const pipTilesLayer = document.getElementById('pipTilesLayer');
  const presetsList = document.getElementById('presetsList');
  const btnOpenPipFromStudio = document.getElementById('btnOpenPipFromStudio');

  function flashSaved(msg = '자동 저장됨') {
    saveStatus.textContent = msg;
    saveStatus.style.opacity = '1';
  }

  function getOrderedEntries() {
    return Shared.flattenTabSessions(tabSessions);
  }

  // Tab switching
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('is-active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('is-active'));
      btn.classList.add('is-active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('is-active');
      if (btn.dataset.tab === 'studio') {
        requestAnimationFrame(() => renderStage());
      } else if (btn.dataset.tab === 'presets') {
        renderPresetsList();
      }
    });
  });

  async function loadAll() {
    const syncData = await chrome.storage.sync.get(['settings']);
    settings = { ...Shared.DEFAULT_SETTINGS, ...(syncData.settings || {}) };

    const localData = await chrome.storage.local.get(['tabSessions', 'studioLayout']);
    tabSessions = { ...(localData.tabSessions || {}) };
    await chrome.storage.local.remove('activeSession');

    // Prune any stale tabSessions whose tab was closed or refreshed with no active crops
    let pruned = false;
    for (const [sid, sess] of Object.entries(tabSessions)) {
      if (typeof sess.tabId !== 'number') continue;
      let alive = false;
      try {
        const state = await chrome.tabs.sendMessage(
          sess.tabId,
          { type: 'GET_STATE' },
          { frameId: sess.frameId || 0 }
        );
        if (state && state.ok && (state.isCropping || state.cropsCount > 0)) {
          alive = true;
        }
      } catch {
        alive = false;
      }
      if (!alive) {
        delete tabSessions[sid];
        pruned = true;
      }
    }

    const entries = getOrderedEntries();
    studioLayout = Shared.syncLayoutWithEntries(entries, localData.studioLayout || null);
    if (pruned) {
      await chrome.storage.local.set({ tabSessions, studioLayout });
    }

    if (entries.length > 0) {
      if (!selectedCropId || !entries.some((e) => e.crop.id === selectedCropId)) {
        selectedCropId = entries[0].crop.id;
      }
    } else {
      selectedCropId = null;
    }

    renderShortcutSettings();
    renderStudio();
    renderPresetsList();
  }

  async function saveLayout() {
    if (!studioLayout) return;
    await chrome.storage.local.set({ studioLayout });
    flashSaved('레이아웃 저장 & 실시간 반영됨');
  }

  async function saveTabSessionsAndLayout() {
    await chrome.storage.local.set({ tabSessions, studioLayout });
    flashSaved('레이아웃 저장 & 실시간 반영됨');
  }

  async function saveSettings() {
    await chrome.storage.sync.set({ settings });
    flashSaved('설정 저장됨');
  }

  // ==================== Studio Rendering ====================
  function renderStudio() {
    const entries = getOrderedEntries();
    const sessionCount = Object.keys(tabSessions).length;

    if (entries.length === 0) {
      sourceInfo.innerHTML =
        '아직 크롭한 영상이 없습니다. 여러 탭에서 단축키(<b>' +
        Shared.formatShortcut(settings.pickerShortcut) +
        '</b>)로 영상을 크롭하면 이곳에 자동으로 모여 함께 배치할 수 있습니다.';
      cropItemsList.innerHTML = `
        <div class="empty-state">
          <p>크롭된 창이 없습니다.</p>
          <button id="btnLoadDemo" class="btn-sm" style="margin-top:10px;">멀티탭 합방 배치 체험하기</button>
        </div>
      `;
      document.getElementById('btnLoadDemo')?.addEventListener('click', loadDemoSessions);
      pipTilesLayer.innerHTML = '';
      sizeStageBox(800, 450, '#0b0d14');
      return;
    }

    const layout = studioLayout;
    sourceInfo.textContent = `연결된 탭 ${sessionCount}개 · 크롭 창 ${entries.length}개`;
    canvasWidthInput.value = layout.canvasWidth || 800;
    canvasHeightInput.value = layout.canvasHeight || 450;
    bgColorInput.value = layout.bgColor || '#0b0d14';
    snapGridCheck.checked = layout.snapGrid !== false;

    const presetVal = `${layout.canvasWidth}x${layout.canvasHeight}`;
    const hasOption = Array.from(pipAspectPreset.options).some((o) => o.value === presetVal);
    pipAspectPreset.value = hasOption ? presetVal : 'custom';

    renderSidebarList(entries);
    renderStage(entries);
  }

  async function loadDemoSessions() {
    const c1 = { id: Shared.generateId('crop'), label: '게임 메인', x: 0.04, y: 0.08, w: 0.65, h: 0.82, shape: 'rect', sourceId: 'demo_1' };
    const c2 = { id: Shared.generateId('crop'), label: '스트리머 A 캠', x: 0.72, y: 0.08, w: 0.24, h: 0.36, shape: 'rounded', sourceId: 'demo_1' };
    const c3 = { id: Shared.generateId('crop'), label: '스트리머 B (다른 탭)', x: 0.15, y: 0.12, w: 0.60, h: 0.75, shape: 'rounded', sourceId: 'demo_2' };

    tabSessions = {
      demo_1: {
        sourceId: 'demo_1',
        tabId: null,
        url: 'demo://tab1',
        title: '탭 1 · 치지직 방송 A',
        videoWidth: 1920,
        videoHeight: 1080,
        createdAt: Date.now(),
        crops: [c1, c2]
      },
      demo_2: {
        sourceId: 'demo_2',
        tabId: null,
        url: 'demo://tab2',
        title: '탭 2 · 유튜브 방송 B',
        videoWidth: 1920,
        videoHeight: 1080,
        createdAt: Date.now() + 1,
        crops: [c3]
      }
    };
    const entries = getOrderedEntries();
    studioLayout = Shared.buildAutoLayoutFromEntries(entries, null, 'auto');
    selectedCropId = c1.id;
    await saveTabSessionsAndLayout();
    renderStudio();
  }

  function renderSidebarList(entries) {
    cropItemsList.innerHTML = '';
    const layout = studioLayout;

    // Group entries by sourceId while keeping global index for consistent colors
    const groups = new Map();
    entries.forEach((entry, globalIdx) => {
      if (!groups.has(entry.sourceId)) {
        groups.set(entry.sourceId, { session: entry.session, items: [] });
      }
      groups.get(entry.sourceId).items.push({ ...entry, globalIdx });
    });

    let tabOrder = 0;
    for (const [sourceId, group] of groups.entries()) {
      tabOrder += 1;
      const sess = group.session;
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

      groupHead.querySelector('[data-tab-remove]')?.addEventListener('click', async () => {
        delete tabSessions[sourceId];
        studioLayout = Shared.syncLayoutWithEntries(getOrderedEntries(), studioLayout);
        await saveTabSessionsAndLayout();
        renderStudio();
      });

      cropItemsList.appendChild(groupHead);

      for (const entry of group.items) {
        const { crop, videoWidth, videoHeight, globalIdx } = entry;
        const item = layout.items.find((it) => it.cropId === crop.id);
        if (!item) continue;

        const color = Shared.CROP_COLORS[globalIdx % Shared.CROP_COLORS.length];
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
              <input type="range" data-prop="borderRadius" min="0" max="48" value="${item.borderRadius || 0}" />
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

        card.addEventListener('click', (e) => {
          if (e.target.closest('select, input, button, label')) return;
          if (selectedCropId === crop.id) return;
          selectedCropId = crop.id;
          renderSidebarList(entries);
          renderStage(entries);
        });

        card.querySelector('[data-prop="visible"]').addEventListener('change', (e) => {
          item.visible = e.target.checked;
          saveLayout();
          renderStage(entries);
        });

        card.querySelector('[data-prop="shape"]').addEventListener('change', (e) => {
          const nextShape = e.target.value;
          item.shape = nextShape;
          crop.shape = nextShape;
          if (nextShape === 'rect') {
            item.borderRadius = 0;
          } else if (nextShape === 'rounded' && (!item.borderRadius || item.borderRadius === 0)) {
            item.borderRadius = 14;
          }
          selectedCropId = crop.id;
          saveTabSessionsAndLayout();
          renderSidebarList(entries);
          renderStage(entries);
        });

        card.querySelector('[data-prop="lockAspect"]').addEventListener('change', (e) => {
          item.lockAspect = e.target.checked;
          if (item.lockAspect) {
            const ar = Shared.getCropAspectRatio(crop, videoWidth, videoHeight);
            item.h = Shared.clamp((item.w * layout.canvasWidth) / ar / layout.canvasHeight, 0.05, 1 - item.y);
          }
          saveLayout();
          renderStage(entries);
        });

        const radiusLabel = card.querySelector('[data-radius-label]');
        const shapeSelect = card.querySelector('[data-prop="shape"]');
        card.querySelector('[data-prop="borderRadius"]').addEventListener('input', (e) => {
          const val = Number(e.target.value);
          item.borderRadius = val;
          if (radiusLabel) radiusLabel.textContent = `둥글기 (${val}px)`;
          if (val === 0) {
            item.shape = 'rect';
            crop.shape = 'rect';
            if (shapeSelect) shapeSelect.value = 'rect';
          } else if (item.shape === 'rect') {
            item.shape = 'rounded';
            crop.shape = 'rounded';
            if (shapeSelect) shapeSelect.value = 'rounded';
          }
          renderStage(entries);
        });
        card.querySelector('[data-prop="borderRadius"]').addEventListener('change', () => {
          saveTabSessionsAndLayout();
          renderSidebarList(entries);
        });

        card.querySelector('[data-z="up"]').addEventListener('click', (e) => {
          e.stopPropagation();
          item.zIndex = (item.zIndex || 1) + 1;
          saveLayout();
          renderSidebarList(entries);
          renderStage(entries);
        });

        card.querySelector('[data-z="down"]').addEventListener('click', (e) => {
          e.stopPropagation();
          item.zIndex = Math.max(0, (item.zIndex || 1) - 1);
          saveLayout();
          renderSidebarList(entries);
          renderStage(entries);
        });

        cropItemsList.appendChild(card);
      }
    }
  }

  function sizeStageBox(canvasW, canvasH, bgColor) {
    const wrapW = Math.max(240, stageWrapper.clientWidth - 24);
    const wrapH = Math.max(200, stageWrapper.clientHeight - 24);
    const ar = canvasW / canvasH;
    let w = wrapW;
    let h = w / ar;
    if (h > wrapH) {
      h = wrapH;
      w = h * ar;
    }
    pipStage.style.width = `${Math.round(w)}px`;
    pipStage.style.height = `${Math.round(h)}px`;
    pipStage.style.background = bgColor || '#0b0d14';
    return { stageW: Math.round(w), stageH: Math.round(h) };
  }

  function renderStage(entries) {
    if (!studioLayout) return;
    if (!Array.isArray(entries)) entries = getOrderedEntries();
    const layout = studioLayout;
    const { stageW } = sizeStageBox(layout.canvasWidth, layout.canvasHeight, layout.bgColor);

    pipTilesLayer.innerHTML = '';
    const entryMap = new Map(entries.map((e, idx) => [e.crop.id, { ...e, idx }]));
    const sorted = [...layout.items]
      .filter((it) => it.visible !== false && entryMap.has(it.cropId))
      .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

    for (const item of sorted) {
      const { crop, idx } = entryMap.get(item.cropId);
      const color = Shared.CROP_COLORS[idx % Shared.CROP_COLORS.length];
      const isSelected = crop.id === selectedCropId;

      const tile = document.createElement('div');
      tile.className = `pip-tile ${isSelected ? 'is-selected' : ''}`;
      tile.dataset.cropId = crop.id;
      tile.style.left = `${item.x * 100}%`;
      tile.style.top = `${item.y * 100}%`;
      tile.style.width = `${item.w * 100}%`;
      tile.style.height = `${item.h * 100}%`;
      tile.style.zIndex = String(item.zIndex || 1);

      const shape = item.shape || crop.shape || 'rect';
      const scaleFactor = stageW / (layout.canvasWidth || 800);
      if (shape === 'circle') {
        tile.style.borderRadius = '50%';
      } else if (shape === 'rounded') {
        tile.style.borderRadius = `${Math.round((item.borderRadius || 14) * scaleFactor)}px`;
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
        for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
          const handle = document.createElement('div');
          handle.className = `tile-handle h-${h}`;
          handle.dataset.handle = h;
          handle.dataset.cropId = crop.id;
          tile.appendChild(handle);
        }
      }

      pipTilesLayer.appendChild(tile);
    }
  }

  // Stage pointer drag/resize
  pipTilesLayer.addEventListener('pointerdown', (e) => {
    if (!studioLayout) return;
    const handleEl = e.target.closest('[data-handle]');
    const tileEl = e.target.closest('.pip-tile');
    if (!handleEl && !tileEl) return;

    const cropId = handleEl ? handleEl.dataset.cropId : tileEl.dataset.cropId;
    const item = studioLayout.items.find((it) => it.cropId === cropId);
    if (!item) return;

    e.preventDefault();
    selectedCropId = cropId;
    dragState = {
      mode: handleEl ? 'resize' : 'move',
      handle: handleEl?.dataset.handle || null,
      cropId,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...item }
    };
    const entries = getOrderedEntries();
    renderSidebarList(entries);
    renderStage(entries);
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragState || !studioLayout) return;
    const rect = pipStage.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;

    const entries = getOrderedEntries();
    const entry = entries.find((en) => en.crop.id === dragState.cropId);
    const item = studioLayout.items.find((it) => it.cropId === dragState.cropId);
    if (!item || !entry) return;

    const dx = (e.clientX - dragState.startX) / rect.width;
    const dy = (e.clientY - dragState.startY) / rect.height;
    const snap = studioLayout.snapGrid !== false;
    const snapVal = (v, targets) => {
      if (!snap) return v;
      for (const t of targets) {
        if (Math.abs(v - t) < 0.015) return t;
      }
      return v;
    };

    const minSize = 0.06;

    if (dragState.mode === 'move') {
      let nx = Shared.clamp(dragState.orig.x + dx, 0, 1 - item.w);
      let ny = Shared.clamp(dragState.orig.y + dy, 0, 1 - item.h);
      nx = snapVal(nx, [0, 0.5 - item.w / 2, 1 - item.w]);
      ny = snapVal(ny, [0, 0.5 - item.h / 2, 1 - item.h]);
      item.x = nx;
      item.y = ny;
    } else {
      const o = dragState.orig;
      const h = dragState.handle;
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;

      if (h.includes('w')) left = Shared.clamp(o.x + dx, 0, right - minSize);
      if (h.includes('e')) right = Shared.clamp(o.x + o.w + dx, left + minSize, 1);
      if (h.includes('n')) top = Shared.clamp(o.y + dy, 0, bottom - minSize);
      if (h.includes('s')) bottom = Shared.clamp(o.y + o.h + dy, top + minSize, 1);

      let newW = right - left;
      let newH = bottom - top;

      if (item.lockAspect) {
        const ar = Shared.getCropAspectRatio(
          entry.crop,
          entry.videoWidth || 1920,
          entry.videoHeight || 1080
        );
        const canvasAr = (studioLayout.canvasWidth || 800) / (studioLayout.canvasHeight || 450);
        const normRatio = ar / canvasAr;
        if (h === 'n' || h === 's') {
          newW = newH * normRatio;
        } else {
          newH = newW / normRatio;
        }
        if (h.includes('w')) left = right - newW;
        if (h.includes('n')) top = bottom - newH;
      }

      item.x = Shared.clamp(left, 0, 1 - minSize);
      item.y = Shared.clamp(top, 0, 1 - minSize);
      item.w = Shared.clamp(newW, minSize, 1 - item.x);
      item.h = Shared.clamp(newH, minSize, 1 - item.y);
    }

    renderStage(entries);
  });

  window.addEventListener('pointerup', () => {
    if (!dragState) return;
    dragState = null;
    saveLayout();
  });

  window.addEventListener('resize', () => {
    if (document.getElementById('tab-studio').classList.contains('is-active')) {
      renderStage();
    }
  });

  // Toolbar controls
  pipAspectPreset.addEventListener('change', () => {
    if (!studioLayout) return;
    if (pipAspectPreset.value === 'custom') return;
    const [w, h] = pipAspectPreset.value.split('x').map(Number);
    studioLayout.canvasWidth = w;
    studioLayout.canvasHeight = h;
    studioLayout = Shared.syncLayoutWithEntries(getOrderedEntries(), studioLayout);
    saveLayout();
    renderStudio();
  });

  const onCanvasDimInput = () => {
    if (!studioLayout) return;
    studioLayout.canvasWidth = Shared.clamp(Number(canvasWidthInput.value) || 800, 200, 2560);
    studioLayout.canvasHeight = Shared.clamp(Number(canvasHeightInput.value) || 450, 200, 2560);
    saveLayout();
    renderStudio();
  };
  canvasWidthInput.addEventListener('change', onCanvasDimInput);
  canvasHeightInput.addEventListener('change', onCanvasDimInput);

  bgColorInput.addEventListener('input', () => {
    if (!studioLayout) return;
    studioLayout.bgColor = bgColorInput.value;
    renderStage();
  });
  bgColorInput.addEventListener('change', saveLayout);

  snapGridCheck.addEventListener('change', () => {
    if (!studioLayout) return;
    studioLayout.snapGrid = snapGridCheck.checked;
    saveLayout();
  });

  document.querySelectorAll('[data-auto]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entries = getOrderedEntries();
      if (entries.length === 0) return;
      studioLayout = Shared.buildAutoLayoutFromEntries(entries, studioLayout, btn.dataset.auto);
      saveLayout();
      renderStudio();
    });
  });

  document.getElementById('btnReloadSession').addEventListener('click', loadAll);

  // ==================== Unified Multi-Tab Document PiP ====================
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

  async function connectRtcSource(sess) {
    if (typeof sess.tabId !== 'number') return;
    const streamSessionId = Shared.generateId('rtc');
    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.addTransceiver('video', { direction: 'recvonly' });

    const videoEl = unifiedPip.pipWindow.document.createElement('video');
    videoEl.muted = true;
    videoEl.autoplay = true;
    videoEl.playsInline = true;
    videoEl.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
    unifiedPip.pipWindow.document.body.appendChild(videoEl);

    const streamRecord = { streamSessionId, pc, videoEl, mediaStream: null, session: sess };
    unifiedPip.streams.set(sess.sourceId, streamRecord);

    pc.ontrack = (ev) => {
      const ms = ev.streams[0] || new MediaStream([ev.track]);
      streamRecord.mediaStream = ms;
      videoEl.srcObject = ms;
      videoEl.play().catch(() => {});
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        chrome.runtime.sendMessage({
          type: 'RTC_TO_SOURCE',
          targetTabId: sess.tabId,
          targetFrameId: sess.frameId || 0,
          payload: {
            kind: 'ice',
            streamSessionId,
            candidate: ev.candidate.toJSON()
          }
        }).catch(() => {});
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    await chrome.runtime.sendMessage({
      type: 'RTC_TO_SOURCE',
      targetTabId: sess.tabId,
      targetFrameId: sess.frameId || 0,
      payload: {
        kind: 'offer',
        streamSessionId,
        sdp: pc.localDescription.toJSON()
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'RTC_FROM_SOURCE' || !unifiedPip.active) return false;
    const payload = msg.payload;
    if (!payload) return false;

    for (const rec of unifiedPip.streams.values()) {
      if (rec.streamSessionId !== payload.streamSessionId) continue;
      if (payload.kind === 'answer' && payload.sdp) {
        rec.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).catch(() => {});
      } else if (payload.kind === 'ice' && payload.candidate) {
        rec.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      }
    }
    return false;
  });

  function closeUnifiedPip() {
    if (!unifiedPip.active && !unifiedPip.pipWindow) return;
    unifiedPip.active = false;
    unifiedPip.isEditingInPip = false;
    unifiedPip.dragState = null;

    if (unifiedPip.rafId && unifiedPip.pipWindow && !unifiedPip.pipWindow.closed) {
      unifiedPip.pipWindow.cancelAnimationFrame(unifiedPip.rafId);
    }
    unifiedPip.rafId = null;

    for (const rec of unifiedPip.streams.values()) {
      if (typeof rec.session?.tabId === 'number') {
        chrome.runtime.sendMessage({
          type: 'RTC_TO_SOURCE',
          targetTabId: rec.session.tabId,
          targetFrameId: rec.session.frameId || 0,
          payload: { kind: 'close', streamSessionId: rec.streamSessionId }
        }).catch(() => {});
      }
      try {
        rec.pc.close();
      } catch {}
      if (rec.videoEl) {
        rec.videoEl.srcObject = null;
        rec.videoEl.remove();
      }
    }
    unifiedPip.streams.clear();

    if (unifiedPip.pipWindow && !unifiedPip.pipWindow.closed) {
      try {
        unifiedPip.pipWindow.close();
      } catch {}
    }
    unifiedPip.pipWindow = null;
    unifiedPip.canvas = null;
    unifiedPip.ctx = null;
    btnOpenPipFromStudio.textContent = '통합 PiP 창 띄우기';
  }

  async function openUnifiedPip() {
    const entries = getOrderedEntries();
    if (entries.length === 0) {
      alert('먼저 유튜브/치지직/트위치 등에서 영상을 크롭해 주세요.');
      return;
    }

    const liveSessions = Object.values(tabSessions).filter((s) => typeof s.tabId === 'number');
    if (liveSessions.length === 0) {
      alert('샘플 배치는 미리보기 전용입니다. 실제 탭에서 영상을 크롭한 뒤 통합 PiP를 띄워주세요.');
      return;
    }

    if (!window.documentPictureInPicture) {
      alert('현재 브라우저가 Document Picture-in-Picture를 지원하지 않습니다.');
      return;
    }

    closeUnifiedPip();

    const baseW = studioLayout.canvasWidth || 800;
    const baseH = studioLayout.canvasHeight || 450;
    const ar = baseW / baseH;
    const targetW = Math.round(Shared.clamp(baseW * 0.7, 340, 760));
    const targetH = Math.round(Shared.clamp(targetW / ar, 220, 700));

    const pipWin = await window.documentPictureInPicture.requestWindow({
      width: targetW,
      height: targetH
    });

    unifiedPip.active = true;
    unifiedPip.pipWindow = pipWin;
    btnOpenPipFromStudio.textContent = '통합 PiP 닫기';

    const doc = pipWin.document;
    doc.title = 'ClipView 통합 멀티 PiP';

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
        position: absolute; border: 2px dashed #818cf8; background: rgba(99,102,241,0.14); cursor: move;
      }
      .pip-edit-label {
        position: absolute; top: 4px; left: 4px; background: rgba(15,18,28,0.85);
        color: #fff; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; pointer-events: none;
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

    const editBtn = doc.createElement('button');
    editBtn.className = 'pip-btn';
    editBtn.textContent = '배치 이동';
    hud.appendChild(editBtn);

    liveSessions.forEach((sess, idx) => {
      const muteBtn = doc.createElement('button');
      muteBtn.className = 'pip-btn';
      muteBtn.textContent = `탭${idx + 1} 소리`;
      muteBtn.title = sess.title || sess.url;
      muteBtn.addEventListener('click', () => {
        chrome.tabs.sendMessage(
          sess.tabId,
          { type: 'CONTROL_VIDEO', command: 'toggleMute' },
          { frameId: sess.frameId || 0 }
        ).then((res) => {
          if (res?.ok) {
            muteBtn.textContent = res.muted ? `탭${idx + 1} 음소거됨` : `탭${idx + 1} 소리`;
          }
        }).catch(() => {});
      });
      hud.appendChild(muteBtn);
    });

    const editOverlay = doc.createElement('div');
    editOverlay.className = 'pip-edit-layer';

    doc.body.appendChild(stage);
    doc.body.appendChild(hud);
    doc.body.appendChild(editOverlay);

    unifiedPip.canvas = canvas;
    unifiedPip.ctx = canvas.getContext('2d', { alpha: false });

    const resizeCanvas = () => {
      if (!unifiedPip.pipWindow) return;
      const dpr = Math.min(unifiedPip.pipWindow.devicePixelRatio || 1, 2);
      canvas.width = Math.max(16, Math.round(unifiedPip.pipWindow.innerWidth * dpr));
      canvas.height = Math.max(16, Math.round(unifiedPip.pipWindow.innerHeight * dpr));
    };
    resizeCanvas();
    pipWin.addEventListener('resize', resizeCanvas);
    pipWin.addEventListener('pagehide', closeUnifiedPip);

    const getStageRect = () => {
      const winW = pipWin.innerWidth || 1;
      const winH = pipWin.innerHeight || 1;
      const layoutAr = (studioLayout.canvasWidth || 800) / (studioLayout.canvasHeight || 450);
      const winAr = winW / winH;
      let sw = winW, sh = winH, sx = 0, sy = 0;
      if (layoutAr > winAr) {
        sh = winW / layoutAr;
        sy = (winH - sh) / 2;
      } else {
        sw = winH * layoutAr;
        sx = (winW - sw) / 2;
      }
      return { sx, sy, sw, sh };
    };

    const renderPipEditBoxes = () => {
      editOverlay.innerHTML = '';
      const { sx, sy, sw, sh } = getStageRect();
      const entryMap = new Map(getOrderedEntries().map((e, i) => [e.crop.id, { ...e, i }]));
      for (const item of studioLayout.items || []) {
        const entry = entryMap.get(item.cropId);
        if (!entry || item.visible === false) continue;
        const box = doc.createElement('div');
        box.className = 'pip-edit-box';
        box.dataset.cropId = item.cropId;
        box.style.left = `${sx + item.x * sw}px`;
        box.style.top = `${sy + item.y * sh}px`;
        box.style.width = `${item.w * sw}px`;
        box.style.height = `${item.h * sh}px`;

        const label = doc.createElement('div');
        label.className = 'pip-edit-label';
        label.textContent = `#${entry.i + 1} ${entry.crop.label || ''}`;
        const handle = doc.createElement('div');
        handle.className = 'pip-edit-handle';
        handle.dataset.resizeId = item.cropId;
        box.appendChild(label);
        box.appendChild(handle);
        editOverlay.appendChild(box);
      }
    };

    editBtn.addEventListener('click', () => {
      unifiedPip.isEditingInPip = !unifiedPip.isEditingInPip;
      doc.body.classList.toggle('editing', unifiedPip.isEditingInPip);
      editBtn.classList.toggle('is-active', unifiedPip.isEditingInPip);
      if (unifiedPip.isEditingInPip) renderPipEditBoxes();
    });

    editOverlay.addEventListener('pointerdown', (e) => {
      const resizeEl = e.target.closest('[data-resize-id]');
      const boxEl = e.target.closest('[data-crop-id]');
      if (!resizeEl && !boxEl) return;
      const cropId = resizeEl ? resizeEl.dataset.resizeId : boxEl.dataset.cropId;
      const item = studioLayout.items.find((it) => it.cropId === cropId);
      if (!item) return;
      e.preventDefault();
      unifiedPip.dragState = {
        mode: resizeEl ? 'resize' : 'move',
        cropId,
        startX: e.clientX,
        startY: e.clientY,
        orig: { ...item }
      };
    });

    doc.addEventListener('pointermove', (e) => {
      if (!unifiedPip.dragState) return;
      const { sw, sh } = getStageRect();
      const dx = (e.clientX - unifiedPip.dragState.startX) / sw;
      const dy = (e.clientY - unifiedPip.dragState.startY) / sh;
      const item = studioLayout.items.find((it) => it.cropId === unifiedPip.dragState.cropId);
      const entry = getOrderedEntries().find((en) => en.crop.id === unifiedPip.dragState.cropId);
      if (!item || !entry) return;

      if (unifiedPip.dragState.mode === 'move') {
        item.x = Shared.clamp(unifiedPip.dragState.orig.x + dx, 0, 1 - item.w);
        item.y = Shared.clamp(unifiedPip.dragState.orig.y + dy, 0, 1 - item.h);
      } else {
        let newW = Shared.clamp(unifiedPip.dragState.orig.w + dx, 0.08, 1 - item.x);
        let newH = Shared.clamp(unifiedPip.dragState.orig.h + dy, 0.08, 1 - item.y);
        if (item.lockAspect) {
          const ar = Shared.getCropAspectRatio(entry.crop, entry.videoWidth, entry.videoHeight);
          const cw = studioLayout.canvasWidth || 800;
          const ch = studioLayout.canvasHeight || 450;
          newH = (newW * cw) / ar / ch;
          if (item.y + newH > 1) {
            newH = 1 - item.y;
            newW = (newH * ch * ar) / cw;
          }
        }
        item.w = newW;
        item.h = newH;
      }
      renderPipEditBoxes();
      renderStage();
    });

    doc.addEventListener('pointerup', () => {
      if (!unifiedPip.dragState) return;
      unifiedPip.dragState = null;
      saveLayout();
    });

    // Connect WebRTC streams for all live tabs
    for (const sess of liveSessions) {
      connectRtcSource(sess).catch((err) => console.warn('[ClipView] RTC connect failed:', err));
    }

    const renderLoop = () => {
      if (!unifiedPip.active || !unifiedPip.pipWindow || unifiedPip.pipWindow.closed) return;
      const ctx = unifiedPip.ctx;
      const cw = canvas.width;
      const ch = canvas.height;
      const layout = studioLayout;

      ctx.fillStyle = layout.bgColor || '#0b0d14';
      ctx.fillRect(0, 0, cw, ch);

      const layoutW = layout.canvasWidth || 800;
      const layoutH = layout.canvasHeight || 450;
      const layoutAr = layoutW / layoutH;
      const dstAr = cw / ch;

      let stageW = cw, stageH = ch, stageX = 0, stageY = 0;
      if (layoutAr > dstAr) {
        stageH = cw / layoutAr;
        stageY = (ch - stageH) / 2;
      } else {
        stageW = ch * layoutAr;
        stageX = (cw - stageW) / 2;
      }

      const entryMap = new Map(getOrderedEntries().map((e) => [e.crop.id, e]));
      const sorted = [...(layout.items || [])]
        .filter((it) => it.visible !== false && entryMap.has(it.cropId))
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      for (const item of sorted) {
        const entry = entryMap.get(item.cropId);
        const rec = unifiedPip.streams.get(entry.sourceId);
        const v = rec?.videoEl;
        if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) continue;

        const sx = entry.crop.x * v.videoWidth;
        const sy = entry.crop.y * v.videoHeight;
        const sw = Math.max(1, entry.crop.w * v.videoWidth);
        const sh = Math.max(1, entry.crop.h * v.videoHeight);

        const dx = stageX + item.x * stageW;
        const dy = stageY + item.y * stageH;
        const dw = Math.max(2, item.w * stageW);
        const dh = Math.max(2, item.h * stageH);

        const shape = item.shape || entry.crop.shape || 'rect';
        const radiusPx = (item.borderRadius || 14) * (stageW / layoutW);

        ctx.save();
        applyShapeClip(ctx, dx, dy, dw, dh, shape, radiusPx);
        try {
          ctx.drawImage(v, sx, sy, sw, sh, dx, dy, dw, dh);
        } catch {}
        ctx.restore();
      }

      unifiedPip.rafId = pipWin.requestAnimationFrame(renderLoop);
    };
    unifiedPip.rafId = pipWin.requestAnimationFrame(renderLoop);
  }

  btnOpenPipFromStudio.addEventListener('click', () => {
    if (unifiedPip.active) {
      closeUnifiedPip();
    } else {
      openUnifiedPip();
    }
  });

  document.getElementById('btnSaveCurrentPreset').addEventListener('click', async () => {
    const entries = getOrderedEntries();
    if (entries.length === 0) return;

    const firstSess = entries[0].session;
    const isMultiTab = Object.keys(tabSessions).length > 1;
    const key = isMultiTab
      ? `multitab_${Date.now().toString(36)}`
      : Shared.getSitePresetKey(firstSess.url);
    const title = isMultiTab
      ? `멀티탭 배치 (${Object.keys(tabSessions).length}개 탭 · ${entries.length}개 창)`
      : firstSess.title || key;

    const localData = await chrome.storage.local.get(['sitePresets']);
    const sitePresets = localData.sitePresets || {};
    sitePresets[key] = {
      key,
      title,
      url: firstSess.url,
      isMultiTab,
      crops: entries.map((e) => e.crop),
      pipLayout: studioLayout,
      savedAt: Date.now()
    };
    await chrome.storage.local.set({ sitePresets });
    flashSaved('프리셋으로 저장됨 ✓');
    renderPresetsList();
  });

  // ==================== Shortcut & General Settings ====================
  function renderShortcutSettings() {
    document.querySelectorAll('.shortcut-recorder').forEach((btn) => {
      const field = btn.dataset.key;
      btn.textContent = Shared.formatShortcut(settings[field]);
      btn.classList.toggle('is-recording', recordingKeyField === field);
    });
    document.getElementById('defaultFitModeSelect').value = settings.defaultFitMode || 'contain';
    document.getElementById('showControlPillCheck').checked = Boolean(settings.showControlPill);
    document.getElementById('autoLoadSitePresetCheck').checked = settings.autoLoadSitePreset !== false;
  }

  document.querySelectorAll('.shortcut-recorder').forEach((btn) => {
    btn.addEventListener('click', () => {
      recordingKeyField = btn.dataset.key;
      btn.textContent = '키 조합을 누르세요... (ESC 취소)';
      btn.classList.add('is-recording');
    });
  });

  window.addEventListener('keydown', (e) => {
    if (!recordingKeyField) return;
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') {
      recordingKeyField = null;
      renderShortcutSettings();
      return;
    }

    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
      return;
    }

    settings[recordingKeyField] = {
      code: e.code,
      key: e.key,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey
    };
    recordingKeyField = null;
    saveSettings();
    renderShortcutSettings();
  }, true);

  document.querySelectorAll('[data-reset-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.resetKey;
      settings[field] = { ...Shared.DEFAULT_SETTINGS[field] };
      recordingKeyField = null;
      saveSettings();
      renderShortcutSettings();
    });
  });

  document.getElementById('btnChromeShortcuts').addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  document.getElementById('defaultFitModeSelect').addEventListener('change', (e) => {
    settings.defaultFitMode = e.target.value;
    saveSettings();
  });

  document.getElementById('showControlPillCheck').addEventListener('change', (e) => {
    settings.showControlPill = e.target.checked;
    saveSettings();
  });

  document.getElementById('autoLoadSitePresetCheck').addEventListener('change', (e) => {
    settings.autoLoadSitePreset = e.target.checked;
    saveSettings();
  });

  // ==================== Saved Presets ====================
  async function renderPresetsList() {
    const localData = await chrome.storage.local.get(['sitePresets']);
    const sitePresets = localData.sitePresets || {};
    const entries = Object.values(sitePresets).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

    if (entries.length === 0) {
      presetsList.innerHTML = '<div class="empty-state">저장된 사이트 프리셋이 없습니다. 팝업이나 스튜디오에서 현재 크롭을 저장해 보세요.</div>';
      return;
    }

    presetsList.innerHTML = '';
    for (const p of entries) {
      const row = document.createElement('div');
      row.className = 'preset-row';
      row.innerHTML = `
        <div class="preset-meta">
          <strong>${escapeHtml(p.title || p.key)}</strong>
          <span>${escapeHtml(p.key)} · 크롭 ${(p.crops || []).length}개</span>
        </div>
        <div class="preset-actions">
          <button class="btn-xs" data-load>스튜디오로 불러오기</button>
          <button class="btn-xs danger" data-del>삭제</button>
        </div>
      `;

      row.querySelector('[data-load]').addEventListener('click', async () => {
        const sid = `preset_${p.key}`;
        tabSessions[sid] = {
          sourceId: sid,
          tabId: null,
          url: p.url || p.key,
          title: p.title || p.key,
          videoWidth: 1920,
          videoHeight: 1080,
          createdAt: Date.now(),
          crops: p.crops
        };
        studioLayout = Shared.syncLayoutWithEntries(getOrderedEntries(), p.pipLayout || studioLayout);
        selectedCropId = p.crops[0]?.id || null;
        await saveTabSessionsAndLayout();
        document.querySelector('[data-tab="studio"]').click();
        renderStudio();
      });

      row.querySelector('[data-del]').addEventListener('click', async () => {
        delete sitePresets[p.key];
        await chrome.storage.local.set({ sitePresets });
        renderPresetsList();
      });

      presetsList.appendChild(row);
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && !dragState && !unifiedPip.dragState) {
      let updated = false;
      if (changes.tabSessions?.newValue) {
        tabSessions = changes.tabSessions.newValue;
        updated = true;
      }
      if (changes.studioLayout?.newValue) {
        studioLayout = changes.studioLayout.newValue;
        updated = true;
      }
      if (updated) {
        studioLayout = Shared.syncLayoutWithEntries(getOrderedEntries(), studioLayout);
        renderStudio();
      }
    }
  });

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  await loadAll();
})();
