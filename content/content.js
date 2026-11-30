(function (global) {
  'use strict';

  const Shared = global.ClipViewShared;
  const { VideoPicker } = global.ClipViewPicker;
  const { CropEditor } = global.ClipViewEditor;
  const { InPlaceRenderer } = global.ClipViewRenderer;
  const { PipManager } = global.ClipViewPip;

  class ClipViewController {
    constructor() {
      this.settings = { ...Shared.DEFAULT_SETTINGS };
      this.picker = new VideoPicker();
      this.editor = new CropEditor();
      this.renderer = new InPlaceRenderer();
      this.pip = new PipManager();

      this.activeVideo = null;
      this.crops = [];
      this.pipLayout = null;
      this.tabId = null;
      this.frameId = 0;
      this.sourceId = null;

      // WebRTC peers for Multi-Tab Unified PiP streaming
      this.rtcPeers = new Map(); // streamSessionId -> { pc, fallbackTimer, fallbackCanvas, stream }

      this._init();
    }

    async _init() {
      window.addEventListener('keydown', (e) => this._onKeyDown(e), true);
      window.addEventListener('beforeunload', () => this._cleanupOnUnload());

      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        return this._handleMessage(msg, sendResponse);
      });

      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.settings?.newValue) {
          this.settings = { ...Shared.DEFAULT_SETTINGS, ...changes.settings.newValue };
          if (this.renderer.active) {
            this.renderer.update({
              fitMode: this.settings.defaultFitMode,
              showControlPill: this.settings.showControlPill
            });
          }
        }
        if (area === 'local') {
          if (changes.tabSessions?.newValue && this.sourceId && this.activeVideo) {
            const mySess = changes.tabSessions.newValue[this.sourceId];
            if (mySess && Array.isArray(mySess.crops)) {
              this.crops = mySess.crops;
              this.renderer.update({ crops: this.crops });
              this.pip.update({ crops: this.crops });
            }
          }
          if (changes.studioLayout?.newValue && this.activeVideo && this.crops.length > 0) {
            const studio = changes.studioLayout.newValue;
            const myCropIds = new Set(this.crops.map((c) => c.id));
            const myItems = (studio.items || []).filter((it) => myCropIds.has(it.cropId));
            // If studio only holds this tab's crops (or user adjusted single-tab items), sync layout
            if (myItems.length > 0 && myItems.length === (studio.items || []).length) {
              this.pipLayout = studio;
              this.renderer.update({ pipLayout: this.pipLayout });
              this.pip.update({ pipLayout: this.pipLayout });
            }
          }
        }
      });

      await this._loadSettings();

      try {
        const res = await chrome.runtime.sendMessage({ type: 'GET_TAB_INFO' });
        this.tabId = res?.tabId ?? null;
        this.frameId = res?.frameId ?? 0;
        if (this.tabId !== null) {
          this.sourceId = `${this.tabId}_${this.frameId}`;
          // Clear any stale session left over from before this page loaded/refreshed
          this._safeSendMessage({ type: 'REMOVE_TAB_SESSION', sourceId: this.sourceId });
        }
      } catch {}
    }

    _safeSendMessage(msg) {
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.id) return Promise.resolve(null);
        return chrome.runtime.sendMessage(msg).catch(() => null);
      } catch {
        return Promise.resolve(null);
      }
    }

    _cleanupOnUnload() {
      this._closeAllRtcPeers();
      if (this.sourceId) {
        this._safeSendMessage({ type: 'REMOVE_TAB_SESSION', sourceId: this.sourceId });
      }
    }

    async _loadSettings() {
      try {
        const data = await chrome.storage.sync.get(['settings']);
        if (data.settings) {
          this.settings = { ...Shared.DEFAULT_SETTINGS, ...data.settings };
        }
      } catch {}
    }

    _onKeyDown(e) {
      if (this.picker.active || this.editor.active) return;
      if (Shared.isEditableTarget(e.target)) return;

      if (Shared.matchesShortcut(e, this.settings.pickerShortcut)) {
        e.preventDefault();
        e.stopPropagation();
        this.startPicker();
      } else if (Shared.matchesShortcut(e, this.settings.pipShortcut)) {
        if (this.activeVideo && this.crops.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          this.togglePip();
        }
      } else if (Shared.matchesShortcut(e, this.settings.resetShortcut)) {
        if (this.renderer.active || this.pip.isOpen()) {
          e.preventDefault();
          e.stopPropagation();
          this.resetAll();
        }
      }
    }

    startPicker() {
      if (this.editor.active) {
        this.editor.close(false);
      }
      this.picker.start({
        onSelect: (video) => {
          this._safeSendMessage({ type: 'BROADCAST_CANCEL_PICKER' });
          this._onVideoPicked(video);
        },
        onCancel: () => {
          this._safeSendMessage({ type: 'BROADCAST_CANCEL_PICKER' });
        }
      });
    }

    async _onVideoPicked(video) {
      const isSameVideo = this.activeVideo === video;
      if (this.renderer.active) {
        this.renderer.stop();
      }
      if (!isSameVideo) {
        this.crops = [];
        this.pipLayout = null;
      }
      this.activeVideo = video;

      let initialCrops = isSameVideo && this.crops.length > 0 ? this.crops : [];
      if (initialCrops.length === 0 && this.settings.autoLoadSitePreset) {
        const presetKey = Shared.getSitePresetKey(window.location.href);
        try {
          const data = await chrome.storage.local.get(['sitePresets']);
          const preset = data.sitePresets?.[presetKey];
          if (preset && Array.isArray(preset.crops) && preset.crops.length > 0) {
            initialCrops = preset.crops;
            this.pipLayout = preset.pipLayout || null;
          }
        } catch {}
      }

      this.openEditor(initialCrops);
    }

    openEditor(initialCrops = this.crops) {
      if (!this.activeVideo) return;
      const hadActiveCropRender = this.renderer.active || (this.crops && this.crops.length > 0);
      if (this.renderer.active) {
        this.renderer.stop();
      }
      this.editor.open({
        video: this.activeVideo,
        initialCrops,
        onApply: async (preparedCrops) => {
          await this._commitCrops(preparedCrops);
          this._startInPlace();
        },
        onOpenPip: async (preparedCrops) => {
          await this._commitCrops(preparedCrops);
          this._startInPlace();
          await this.openPip();
        },
        onOpenOptions: async (preparedCrops) => {
          if (preparedCrops && preparedCrops.length > 0) {
            await this._commitCrops(preparedCrops);
            this._startInPlace();
          }
          this._safeSendMessage({ type: 'OPEN_OPTIONS' });
        },
        onReset: () => {
          this.resetAll();
        },
        onCancel: () => {
          if (hadActiveCropRender && this.activeVideo && this.crops.length > 0) {
            this._startInPlace();
          }
        }
      });
    }

    async _commitCrops(preparedCrops) {
      this.crops = preparedCrops.map((c) => ({
        ...c,
        sourceId: this.sourceId
      }));
      const vw = this.activeVideo?.videoWidth || 1920;
      const vh = this.activeVideo?.videoHeight || 1080;
      this.pipLayout = Shared.syncPipLayoutWithCrops(this.crops, vw, vh, this.pipLayout);
      await this._saveActiveSession();
    }

    async _saveActiveSession() {
      if (!this.activeVideo) return;
      if (!this.sourceId) {
        try {
          const res = await chrome.runtime.sendMessage({ type: 'GET_TAB_INFO' });
          this.tabId = res?.tabId ?? null;
          this.frameId = res?.frameId ?? 0;
          if (this.tabId !== null) this.sourceId = `${this.tabId}_${this.frameId}`;
        } catch {}
      }
      const session = {
        sourceId: this.sourceId || `local_${Date.now()}`,
        tabId: this.tabId,
        frameId: this.frameId,
        url: window.location.href,
        origin: window.location.origin,
        title: document.title || window.location.hostname,
        videoWidth: this.activeVideo.videoWidth || 1920,
        videoHeight: this.activeVideo.videoHeight || 1080,
        updatedAt: Date.now(),
        crops: this.crops
      };
      await this._safeSendMessage({ type: 'UPSERT_TAB_SESSION', session });
    }

    _startInPlace() {
      if (!this.activeVideo || this.crops.length === 0) return;
      this.renderer.start({
        video: this.activeVideo,
        crops: this.crops,
        pipLayout: this.pipLayout,
        fitMode: this.settings.defaultFitMode,
        showControlPill: this.settings.showControlPill,
        onEdit: () => this.openEditor(this.crops),
        onTogglePip: () => this.togglePip(),
        onOpenOptions: () => this._safeSendMessage({ type: 'OPEN_OPTIONS' }),
        onReset: () => this.resetAll()
      });
    }

    async openPip() {
      if (!this.activeVideo || this.crops.length === 0) return false;
      return this.pip.open({
        sourceVideo: this.activeVideo,
        crops: this.crops,
        pipLayout: this.pipLayout,
        onLayoutChange: async (newLayout) => {
          this.pipLayout = newLayout;
          this.renderer.update({ pipLayout: newLayout });
          await this._saveActiveSession();
        },
        onOpenOptions: () => {
          this._safeSendMessage({ type: 'OPEN_OPTIONS' });
        },
        onClose: () => {}
      });
    }

    async togglePip() {
      if (this.pip.isOpen()) {
        this.pip.close(false);
        return false;
      }
      return this.openPip();
    }

    resetAll() {
      this.picker.stop(false);
      this.editor.close(false);
      this.renderer.stop();
      this.pip.close(false);
      this._closeAllRtcPeers();
      this.crops = [];
      this.pipLayout = null;
      this.activeVideo = null;
      if (this.sourceId) {
        this._safeSendMessage({ type: 'REMOVE_TAB_SESSION', sourceId: this.sourceId });
      }
    }

    // ==================== WebRTC Sender for Cross-Tab Unified PiP ====================
    _getVideoStreamForRtc(video) {
      try {
        const capFn = video.captureStream || video.mozCaptureStream;
        if (typeof capFn === 'function') {
          const stream = capFn.call(video);
          if (stream && stream.getVideoTracks().length > 0) {
            return { stream, fallbackTimer: null, fallbackCanvas: null };
          }
        }
      } catch {}

      // Fallback: draw video to an offscreen canvas and captureStream
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const scale = Math.min(1, 1280 / Math.max(vw, vh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(16, Math.round(vw * scale));
      canvas.height = Math.max(16, Math.round(vh * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      const draw = () => {
        if (video.readyState >= 2) {
          try {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          } catch {}
        }
      };
      draw();
      const timer = setInterval(draw, 33);
      const stream = canvas.captureStream(30);
      return { stream, fallbackTimer: timer, fallbackCanvas: canvas };
    }

    async _handleRtcFromViewer(payload) {
      if (!payload || !payload.streamSessionId) return;
      const { kind, streamSessionId } = payload;

      if (kind === 'close') {
        this._closeRtcPeer(streamSessionId);
        return;
      }

      if (kind === 'offer') {
        this._closeRtcPeer(streamSessionId);
        const video =
          this.activeVideo ||
          global.ClipViewPicker.collectVideos().find(global.ClipViewPicker.isVisibleVideo);
        if (!video) return;

        const { stream, fallbackTimer, fallbackCanvas } = this._getVideoStreamForRtc(video);
        const pc = new RTCPeerConnection({ iceServers: [] });
        const entry = { pc, fallbackTimer, fallbackCanvas, stream };
        this.rtcPeers.set(streamSessionId, entry);

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          if ('contentHint' in videoTrack) {
            videoTrack.contentHint = 'motion';
          }
          const sender = pc.addTrack(videoTrack, stream);
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            params.encodings[0].maxBitrate = 4500000;
            params.degradationPreference = 'maintain-resolution';
            await sender.setParameters(params);
          } catch {}
        }

        pc.onicecandidate = (e) => {
          if (e.candidate) {
            this._safeSendMessage({
              type: 'RTC_TO_VIEWER',
              payload: {
                kind: 'ice',
                streamSessionId,
                sourceId: this.sourceId,
                candidate: e.candidate.toJSON()
              }
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            this._closeRtcPeer(streamSessionId);
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        this._safeSendMessage({
          type: 'RTC_TO_VIEWER',
          payload: {
            kind: 'answer',
            streamSessionId,
            sourceId: this.sourceId,
            sdp: pc.localDescription.toJSON()
          }
        });
      } else if (kind === 'ice') {
        const entry = this.rtcPeers.get(streamSessionId);
        if (entry && payload.candidate) {
          try {
            await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {}
        }
      }
    }

    _closeRtcPeer(streamSessionId) {
      const entry = this.rtcPeers.get(streamSessionId);
      if (!entry) return;
      if (entry.fallbackTimer) clearInterval(entry.fallbackTimer);
      if (entry.stream) {
        entry.stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
      }
      try {
        entry.pc.close();
      } catch {}
      this.rtcPeers.delete(streamSessionId);
    }

    _closeAllRtcPeers() {
      for (const sid of Array.from(this.rtcPeers.keys())) {
        this._closeRtcPeer(sid);
      }
    }

    _handleMessage(msg, sendResponse) {
      if (!msg || !msg.type) {
        return false;
      }

      const isActiveFrame = Boolean(this.activeVideo || this.renderer.active);
      const isTopFrame = window.top === window.self;

      if (msg.type === 'PING_CLIPVIEW') {
        if (!isTopFrame && !isActiveFrame) return false;
        sendResponse({ ok: true });
        return false;
      }

      if (msg.type === 'RTC_FROM_VIEWER') {
        this._handleRtcFromViewer(msg.payload)
          .then(() => sendResponse({ ok: true }))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;
      }

      if (msg.type === 'CONTROL_VIDEO') {
        if (!isActiveFrame || !this.activeVideo) return false;
        if (msg.command === 'togglePlay') {
          if (this.activeVideo.paused) {
            this.activeVideo.play().catch(() => {});
          } else {
            this.activeVideo.pause();
          }
        } else if (msg.command === 'toggleMute') {
          this.activeVideo.muted = !this.activeVideo.muted;
        }
        sendResponse({
          ok: true,
          paused: this.activeVideo.paused,
          muted: this.activeVideo.muted
        });
        return false;
      }

      if (msg.type === 'ACTIVATE_PICKER') {
        this.startPicker();
        sendResponse({ ok: true });
        return false;
      }
      if (msg.type === 'CANCEL_PICKER') {
        this.picker.stop(false);
        sendResponse({ ok: true });
        return false;
      }
      if (msg.type === 'EDIT_CROPS') {
        if (!isActiveFrame && !isTopFrame) return false;
        if (this.activeVideo) {
          this.openEditor(this.crops);
          sendResponse({ ok: true });
        } else {
          this.startPicker();
          sendResponse({ ok: true, startedPicker: true });
        }
        return false;
      }
      if (msg.type === 'TOGGLE_PIP') {
        if (!isActiveFrame) return false;
        this.togglePip().then((opened) => {
          sendResponse({ ok: opened, pipOpen: opened, needsGesture: !opened });
        });
        return true;
      }
      if (msg.type === 'TOGGLE_FIT_MODE') {
        if (!isActiveFrame) return false;
        const nextMode = this.renderer.fitMode === 'contain' ? 'cover' : 'contain';
        this.renderer.update({ fitMode: nextMode });
        sendResponse({ ok: true, fitMode: nextMode });
        return false;
      }
      if (msg.type === 'SET_FOCUS_INDEX') {
        if (!isActiveFrame) return false;
        this.renderer.update({ focusIndex: Number(msg.focusIndex) });
        sendResponse({ ok: true, focusIndex: this.renderer.focusIndex });
        return false;
      }
      if (msg.type === 'RESET_CROP') {
        if (!isActiveFrame && !isTopFrame) return false;
        this.resetAll();
        sendResponse({ ok: true });
        return false;
      }
      if (msg.type === 'APPLY_PRESET') {
        const { preset } = msg;
        if (preset && Array.isArray(preset.crops)) {
          if (!this.activeVideo) {
            const videos = global.ClipViewPicker.collectVideos().filter(global.ClipViewPicker.isVisibleVideo);
            if (videos.length > 0) {
              this.activeVideo = videos[0];
            }
          }
          if (this.activeVideo) {
            this.crops = preset.crops;
            this.pipLayout = preset.pipLayout || null;
            this._commitCrops(this.crops).then(() => {
              this._startInPlace();
              sendResponse({ ok: true });
            });
            return true;
          }
        }
        if (!isTopFrame) return false;
        sendResponse({ ok: false });
        return false;
      }
      if (msg.type === 'GET_STATE') {
        if (!isActiveFrame && !isTopFrame) return false;
        const payload = {
          ok: true,
          sourceId: this.sourceId,
          hasVideo: Boolean(this.activeVideo),
          isCropping: this.renderer.active,
          pipOpen: this.pip.isOpen(),
          fitMode: this.renderer.fitMode,
          focusIndex: this.renderer.focusIndex,
          cropsCount: this.crops.length,
          crops: this.crops,
          pipLayout: this.pipLayout,
          url: window.location.href,
          title: document.title
        };
        if (isActiveFrame) {
          sendResponse(payload);
          return false;
        }
        setTimeout(() => sendResponse(payload), 40);
        return true;
      }
      return false;
    }
  }

  if (!global.__clipViewController) {
    global.__clipViewController = new ClipViewController();
  }
})(window);
