/**
 * Layer 3 — Content Script Controller & Orchestrator.
 * Coordinates picker, editor, renderer, PiP manager, and WebRTC sender
 * via clean callbacks and isolated state copies.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewLayout,
 *             ClipViewPicker, ClipViewEditor, ClipViewRenderer, ClipViewPip, ClipViewRtcSender.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const {
    cloneSettings,
    cloneData,
    matchesShortcut,
    isEditableTarget,
    getSitePresetKey,
    safeRuntimeSendMessage
  } = global.ClipViewUtils;
  const { syncPipLayoutWithCrops } = global.ClipViewLayout;
  const { VideoPicker, collectVideos, isVisibleVideo } = global.ClipViewPicker;
  const { CropEditor } = global.ClipViewEditor;
  const { InPlaceRenderer } = global.ClipViewRenderer;
  const { PipManager } = global.ClipViewPip;
  const { RtcStreamSender } = global.ClipViewRtcSender;

  const MSG = C.MESSAGE_TYPES;

  class ClipViewController {
    constructor() {
      this.settings = cloneSettings(C.DEFAULT_SETTINGS);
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

      // Dependency inversion: RtcStreamSender depends on injected abstractions
      this.rtcSender = new RtcStreamSender({
        getVideo: () => this.activeVideo || collectVideos().find(isVisibleVideo) || null,
        getSourceId: () => this.sourceId,
        sendToViewer: (payload) => safeRuntimeSendMessage({ type: MSG.RTC_TO_VIEWER, payload })
      });

      this._init();
    }

    async _init() {
      window.addEventListener('keydown', (e) => this._onKeyDown(e), true);
      window.addEventListener('beforeunload', () => this._cleanupOnUnload());

      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        return this._handleMessage(msg, sendResponse);
      });

      chrome.storage.onChanged.addListener((changes, area) => this._handleStorageChange(changes, area));

      await this._loadSettings();
      await this._ensureTabIdentity();
      if (this.sourceId) {
        // Clear any stale session left over from before this page loaded/refreshed
        safeRuntimeSendMessage({ type: MSG.REMOVE_TAB_SESSION, sourceId: this.sourceId });
      }
    }

    async _ensureTabIdentity() {
      if (this.sourceId) return this.sourceId;
      try {
        const res = await chrome.runtime.sendMessage({ type: MSG.GET_TAB_INFO });
        this.tabId = res?.tabId ?? null;
        this.frameId = res?.frameId ?? 0;
        if (this.tabId !== null) {
          this.sourceId = `${this.tabId}_${this.frameId}`;
        }
      } catch {}
      return this.sourceId;
    }

    _handleStorageChange(changes, area) {
      if (area === 'sync' && changes[C.STORAGE_KEYS.SETTINGS]?.newValue) {
        this.settings = cloneSettings(C.DEFAULT_SETTINGS, changes[C.STORAGE_KEYS.SETTINGS].newValue);
        if (this.renderer.active) {
          this.renderer.update({
            fitMode: this.settings.defaultFitMode,
            showControlPill: this.settings.showControlPill
          });
        }
      }
      if (area !== 'local') return;

      const nextSessions = changes[C.STORAGE_KEYS.TAB_SESSIONS]?.newValue;
      if (nextSessions && this.sourceId && this.activeVideo) {
        const mySess = nextSessions[this.sourceId];
        if (mySess && Array.isArray(mySess.crops)) {
          this.crops = cloneData(mySess.crops);
          this.renderer.update({ crops: this.crops });
          this.pip.update({ crops: this.crops });
        }
      }

      const nextStudio = changes[C.STORAGE_KEYS.STUDIO_LAYOUT]?.newValue;
      if (nextStudio && this.activeVideo && this.crops.length > 0) {
        const myCropIds = new Set(this.crops.map((c) => c.id));
        const items = nextStudio.items || [];
        const myItems = items.filter((it) => myCropIds.has(it.cropId));
        if (myItems.length > 0 && myItems.length === items.length) {
          this.pipLayout = cloneData(nextStudio);
          this.renderer.update({ pipLayout: this.pipLayout });
          this.pip.update({ pipLayout: this.pipLayout });
        }
      }
    }

    _cleanupOnUnload() {
      this.rtcSender.closeAll();
      if (this.sourceId) {
        safeRuntimeSendMessage({ type: MSG.REMOVE_TAB_SESSION, sourceId: this.sourceId });
      }
    }

    async _loadSettings() {
      try {
        const data = await chrome.storage.sync.get([C.STORAGE_KEYS.SETTINGS]);
        if (data[C.STORAGE_KEYS.SETTINGS]) {
          this.settings = cloneSettings(C.DEFAULT_SETTINGS, data[C.STORAGE_KEYS.SETTINGS]);
        }
      } catch {}
    }

    _onKeyDown(e) {
      if (this.picker.active || this.editor.active) return;
      if (isEditableTarget(e.target)) return;

      if (matchesShortcut(e, this.settings.pickerShortcut)) {
        e.preventDefault();
        e.stopPropagation();
        this.startPicker();
      } else if (matchesShortcut(e, this.settings.pipShortcut)) {
        if (this.activeVideo && this.crops.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          this.togglePip();
        }
      } else if (matchesShortcut(e, this.settings.resetShortcut)) {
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
          safeRuntimeSendMessage({ type: MSG.BROADCAST_CANCEL_PICKER });
          this._onVideoPicked(video);
        },
        onCancel: () => {
          safeRuntimeSendMessage({ type: MSG.BROADCAST_CANCEL_PICKER });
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
        const presetKey = getSitePresetKey(window.location.href);
        try {
          const data = await chrome.storage.local.get([C.STORAGE_KEYS.SITE_PRESETS]);
          const preset = data[C.STORAGE_KEYS.SITE_PRESETS]?.[presetKey];
          if (preset && Array.isArray(preset.crops) && preset.crops.length > 0) {
            initialCrops = cloneData(preset.crops);
            this.pipLayout = preset.pipLayout ? cloneData(preset.pipLayout) : null;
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
          safeRuntimeSendMessage({ type: MSG.OPEN_OPTIONS });
        },
        onReset: () => this.resetAll(),
        onCancel: () => {
          if (hadActiveCropRender && this.activeVideo && this.crops.length > 0) {
            this._startInPlace();
          }
        }
      });
    }

    async _commitCrops(preparedCrops) {
      this.crops = preparedCrops.map((c) => ({
        ...cloneData(c),
        sourceId: this.sourceId
      }));
      const vw = this.activeVideo?.videoWidth || C.VIDEO_DEFAULTS.WIDTH;
      const vh = this.activeVideo?.videoHeight || C.VIDEO_DEFAULTS.HEIGHT;
      this.pipLayout = syncPipLayoutWithCrops(this.crops, vw, vh, this.pipLayout);
      await this._saveActiveSession();
    }

    async _saveActiveSession() {
      if (!this.activeVideo) return;
      await this._ensureTabIdentity();
      const session = {
        sourceId: this.sourceId || `local_${Date.now()}`,
        tabId: this.tabId,
        frameId: this.frameId,
        url: window.location.href,
        origin: window.location.origin,
        title: document.title || window.location.hostname,
        videoWidth: this.activeVideo.videoWidth || C.VIDEO_DEFAULTS.WIDTH,
        videoHeight: this.activeVideo.videoHeight || C.VIDEO_DEFAULTS.HEIGHT,
        updatedAt: Date.now(),
        crops: cloneData(this.crops)
      };
      await safeRuntimeSendMessage({ type: MSG.UPSERT_TAB_SESSION, session });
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
        onOpenOptions: () => safeRuntimeSendMessage({ type: MSG.OPEN_OPTIONS }),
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
          this.pipLayout = cloneData(newLayout);
          this.renderer.update({ pipLayout: this.pipLayout });
          await this._saveActiveSession();
        },
        onOpenOptions: () => safeRuntimeSendMessage({ type: MSG.OPEN_OPTIONS }),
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
      this.rtcSender.closeAll();
      this.crops = [];
      this.pipLayout = null;
      this.activeVideo = null;
      if (this.sourceId) {
        safeRuntimeSendMessage({ type: MSG.REMOVE_TAB_SESSION, sourceId: this.sourceId });
      }
    }

    _handleVideoControl(command) {
      if (command === C.VIDEO_COMMANDS.TOGGLE_PLAY) {
        if (this.activeVideo.paused) {
          this.activeVideo.play().catch(() => {});
        } else {
          this.activeVideo.pause();
        }
      } else if (command === C.VIDEO_COMMANDS.TOGGLE_MUTE) {
        this.activeVideo.muted = !this.activeVideo.muted;
      }
      return {
        ok: true,
        paused: this.activeVideo.paused,
        muted: this.activeVideo.muted
      };
    }

    _handleMessage(msg, sendResponse) {
      if (!msg || !msg.type) return false;

      const isActiveFrame = Boolean(this.activeVideo || this.renderer.active);
      const isTopFrame = window.top === window.self;

      switch (msg.type) {
        case MSG.PING:
          if (!isTopFrame && !isActiveFrame) return false;
          sendResponse({ ok: true });
          return false;

        case MSG.RTC_FROM_VIEWER:
          this.rtcSender.handleSignal(msg.payload)
            .then(() => sendResponse({ ok: true }))
            .catch((err) => sendResponse({ ok: false, error: String(err) }));
          return true;

        case MSG.CONTROL_VIDEO:
          if (!isActiveFrame || !this.activeVideo) return false;
          sendResponse(this._handleVideoControl(msg.command));
          return false;

        case MSG.ACTIVATE_PICKER:
          this.startPicker();
          sendResponse({ ok: true });
          return false;

        case MSG.CANCEL_PICKER:
          this.picker.stop(false);
          sendResponse({ ok: true });
          return false;

        case MSG.EDIT_CROPS:
          if (!isActiveFrame && !isTopFrame) return false;
          if (this.activeVideo) {
            this.openEditor(this.crops);
            sendResponse({ ok: true });
          } else {
            this.startPicker();
            sendResponse({ ok: true, startedPicker: true });
          }
          return false;

        case MSG.TOGGLE_PIP:
          if (!isActiveFrame) return false;
          this.togglePip().then((opened) => {
            sendResponse({ ok: opened, pipOpen: opened, needsGesture: !opened });
          });
          return true;

        case MSG.TOGGLE_FIT_MODE: {
          if (!isActiveFrame) return false;
          const nextMode =
            this.renderer.fitMode === C.FIT_MODES.CONTAIN ? C.FIT_MODES.COVER : C.FIT_MODES.CONTAIN;
          this.renderer.update({ fitMode: nextMode });
          sendResponse({ ok: true, fitMode: nextMode });
          return false;
        }

        case MSG.SET_FOCUS_INDEX:
          if (!isActiveFrame) return false;
          this.renderer.update({ focusIndex: Number(msg.focusIndex) });
          sendResponse({ ok: true, focusIndex: this.renderer.focusIndex });
          return false;

        case MSG.RESET_CROP:
          if (!isActiveFrame && !isTopFrame) return false;
          this.resetAll();
          sendResponse({ ok: true });
          return false;

        case MSG.APPLY_PRESET: {
          const { preset } = msg;
          if (preset && Array.isArray(preset.crops)) {
            if (!this.activeVideo) {
              const videos = collectVideos().filter(isVisibleVideo);
              if (videos.length > 0) this.activeVideo = videos[0];
            }
            if (this.activeVideo) {
              this.crops = cloneData(preset.crops);
              this.pipLayout = preset.pipLayout ? cloneData(preset.pipLayout) : null;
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

        case MSG.GET_STATE: {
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
            crops: cloneData(this.crops),
            pipLayout: this.pipLayout ? cloneData(this.pipLayout) : null,
            url: window.location.href,
            title: document.title
          };
          if (isActiveFrame) {
            sendResponse(payload);
            return false;
          }
          setTimeout(() => sendResponse(payload), C.RTC_CONFIG.GET_STATE_TOP_DELAY_MS);
          return true;
        }

        default:
          return false;
      }
    }
  }

  if (!global.__clipViewController) {
    global.__clipViewController = new ClipViewController();
  }
})(window);
