/**
 * Layer 4 — Studio Data Isolation & Persistence Store.
 * Encapsulates chrome.storage access, stale tab session pruning,
 * and returns cloned snapshots so UI views cannot corrupt internal state.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewLayout.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { cloneSettings, cloneData, getSitePresetKey } = global.ClipViewUtils;
  const {
    flattenTabSessions,
    buildAutoLayoutFromEntries,
    syncLayoutWithEntries
  } = global.ClipViewLayout;

  const KEYS = C.STORAGE_KEYS;
  const MSG = C.MESSAGE_TYPES;

  class StudioStore {
    constructor() {
      this._settings = cloneSettings(C.DEFAULT_SETTINGS);
      this._tabSessions = {};
      this._studioLayout = null;
      this._selectedCropId = null;
      this._onStatus = null;
    }

    setStatusHandler(fn) {
      this._onStatus = fn;
    }

    _notify(msg) {
      if (typeof this._onStatus === 'function') this._onStatus(msg);
    }

    getSettings() {
      return cloneSettings(C.DEFAULT_SETTINGS, this._settings);
    }

    getTabSessions() {
      return cloneData(this._tabSessions);
    }

    getLiveSessions() {
      return Object.values(this._tabSessions)
        .filter((s) => typeof s.tabId === 'number')
        .map(cloneData);
    }

    getSessionCount() {
      return Object.keys(this._tabSessions).length;
    }

    getEntries() {
      return flattenTabSessions(cloneData(this._tabSessions));
    }

    getLayout() {
      return this._studioLayout ? cloneData(this._studioLayout) : null;
    }

    getSelectedCropId() {
      return this._selectedCropId;
    }

    setSelectedCropId(cropId) {
      this._selectedCropId = cropId;
    }

    async loadAll() {
      const syncData = await chrome.storage.sync.get([KEYS.SETTINGS]);
      this._settings = cloneSettings(C.DEFAULT_SETTINGS, syncData[KEYS.SETTINGS]);

      const localData = await chrome.storage.local.get([KEYS.TAB_SESSIONS, KEYS.STUDIO_LAYOUT]);
      this._tabSessions = cloneData(localData[KEYS.TAB_SESSIONS] || {});
      await chrome.storage.local.remove(KEYS.LEGACY_ACTIVE_SESSION);

      const pruned = await this._pruneStaleSessions();
      const entries = flattenTabSessions(this._tabSessions);
      this._studioLayout = syncLayoutWithEntries(entries, localData[KEYS.STUDIO_LAYOUT] || null);

      if (pruned) {
        await chrome.storage.local.set({
          [KEYS.TAB_SESSIONS]: this._tabSessions,
          [KEYS.STUDIO_LAYOUT]: this._studioLayout
        });
      }

      this._ensureValidSelection(entries);
    }

    async _pruneStaleSessions() {
      let pruned = false;
      for (const [sid, sess] of Object.entries(this._tabSessions)) {
        if (typeof sess.tabId !== 'number') continue;
        let alive = false;
        try {
          const state = await chrome.tabs.sendMessage(
            sess.tabId,
            { type: MSG.GET_STATE },
            { frameId: sess.frameId || 0 }
          );
          if (state && state.ok && (state.isCropping || state.cropsCount > 0)) {
            alive = true;
          }
        } catch {
          alive = false;
        }
        if (!alive) {
          delete this._tabSessions[sid];
          pruned = true;
        }
      }
      return pruned;
    }

    _ensureValidSelection(entries) {
      if (entries.length > 0) {
        if (!this._selectedCropId || !entries.some((e) => e.crop.id === this._selectedCropId)) {
          this._selectedCropId = entries[0].crop.id;
        }
      } else {
        this._selectedCropId = null;
      }
    }

    async saveSettings(nextSettings) {
      this._settings = cloneSettings(C.DEFAULT_SETTINGS, nextSettings);
      await chrome.storage.sync.set({ [KEYS.SETTINGS]: this._settings });
      this._notify('설정 저장됨');
    }

    async updateShortcut(field, shortcutSpec) {
      this._settings[field] = { ...shortcutSpec };
      await chrome.storage.sync.set({ [KEYS.SETTINGS]: this._settings });
      this._notify('설정 저장됨');
    }

    async resetShortcut(field) {
      this._settings[field] = { ...C.DEFAULT_SETTINGS[field] };
      await chrome.storage.sync.set({ [KEYS.SETTINGS]: this._settings });
      this._notify('설정 저장됨');
    }

    async updateSetting(field, value) {
      this._settings[field] = value;
      await chrome.storage.sync.set({ [KEYS.SETTINGS]: this._settings });
      this._notify('설정 저장됨');
    }

    async saveLayout(layoutOverride = null) {
      if (layoutOverride) {
        this._studioLayout = cloneData(layoutOverride);
      }
      if (!this._studioLayout) return;
      await chrome.storage.local.set({ [KEYS.STUDIO_LAYOUT]: this._studioLayout });
      this._notify('레이아웃 저장 & 실시간 반영됨');
    }

    async saveSessionsAndLayout() {
      await chrome.storage.local.set({
        [KEYS.TAB_SESSIONS]: this._tabSessions,
        [KEYS.STUDIO_LAYOUT]: this._studioLayout
      });
      this._notify('레이아웃 저장 & 실시간 반영됨');
    }

    updateLayoutMeta(patch) {
      if (!this._studioLayout) return;
      Object.assign(this._studioLayout, patch);
    }

    resyncLayout() {
      this._studioLayout = syncLayoutWithEntries(flattenTabSessions(this._tabSessions), this._studioLayout);
    }

    applyAutoLayout(presetMode) {
      const entries = flattenTabSessions(this._tabSessions);
      if (entries.length === 0) return false;
      this._studioLayout = buildAutoLayoutFromEntries(entries, this._studioLayout, presetMode);
      return true;
    }

    updateItem(cropId, patch) {
      const item = this._studioLayout?.items?.find((it) => it.cropId === cropId);
      if (!item) return null;
      Object.assign(item, patch);
      return cloneData(item);
    }

    updateCrop(sourceId, cropId, patch) {
      const sess = this._tabSessions[sourceId];
      const crop = sess?.crops?.find((c) => c.id === cropId);
      if (!crop) return null;
      Object.assign(crop, patch);
      return cloneData(crop);
    }

    async removeSession(sourceId) {
      delete this._tabSessions[sourceId];
      this.resyncLayout();
      await this.saveSessionsAndLayout();
    }

    async loadDemoData(demoSessions, firstCropId) {
      this._tabSessions = cloneData(demoSessions);
      const entries = flattenTabSessions(this._tabSessions);
      this._studioLayout = buildAutoLayoutFromEntries(entries, null, C.LAYOUT_PRESETS.AUTO);
      this._selectedCropId = firstCropId;
      await this.saveSessionsAndLayout();
    }

    applyStorageChanges(changes) {
      let updated = false;
      if (changes[KEYS.TAB_SESSIONS]?.newValue) {
        this._tabSessions = cloneData(changes[KEYS.TAB_SESSIONS].newValue);
        updated = true;
      }
      if (changes[KEYS.STUDIO_LAYOUT]?.newValue) {
        this._studioLayout = cloneData(changes[KEYS.STUDIO_LAYOUT].newValue);
        updated = true;
      }
      if (updated) {
        this.resyncLayout();
      }
      return updated;
    }

    // ==================== Presets Repository ====================
    async loadPresets() {
      const localData = await chrome.storage.local.get([KEYS.SITE_PRESETS]);
      const sitePresets = localData[KEYS.SITE_PRESETS] || {};
      return Object.values(sitePresets)
        .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
        .map(cloneData);
    }

    async saveCurrentAsPreset() {
      const entries = flattenTabSessions(this._tabSessions);
      if (entries.length === 0) return false;

      const firstSess = entries[0].session;
      const sessionCount = Object.keys(this._tabSessions).length;
      const isMultiTab = sessionCount > 1;
      const key = isMultiTab
        ? `multitab_${Date.now().toString(36)}`
        : getSitePresetKey(firstSess.url);
      const title = isMultiTab
        ? `멀티탭 배치 (${sessionCount}개 탭 · ${entries.length}개 창)`
        : firstSess.title || key;

      const localData = await chrome.storage.local.get([KEYS.SITE_PRESETS]);
      const sitePresets = localData[KEYS.SITE_PRESETS] || {};
      sitePresets[key] = {
        key,
        title,
        url: firstSess.url,
        isMultiTab,
        crops: cloneData(entries.map((e) => e.crop)),
        pipLayout: cloneData(this._studioLayout),
        savedAt: Date.now()
      };
      await chrome.storage.local.set({ [KEYS.SITE_PRESETS]: sitePresets });
      this._notify('프리셋으로 저장됨 ✓');
      return true;
    }

    async applyPresetToStudio(preset) {
      const sid = `preset_${preset.key}`;
      this._tabSessions[sid] = {
        sourceId: sid,
        tabId: null,
        url: preset.url || preset.key,
        title: preset.title || preset.key,
        videoWidth: C.VIDEO_DEFAULTS.WIDTH,
        videoHeight: C.VIDEO_DEFAULTS.HEIGHT,
        createdAt: Date.now(),
        crops: cloneData(preset.crops)
      };
      this._studioLayout = syncLayoutWithEntries(
        flattenTabSessions(this._tabSessions),
        preset.pipLayout || this._studioLayout
      );
      this._selectedCropId = preset.crops[0]?.id || null;
      await this.saveSessionsAndLayout();
    }

    async deletePreset(key) {
      const localData = await chrome.storage.local.get([KEYS.SITE_PRESETS]);
      const sitePresets = localData[KEYS.SITE_PRESETS] || {};
      delete sitePresets[key];
      await chrome.storage.local.set({ [KEYS.SITE_PRESETS]: sitePresets });
    }
  }

  global.ClipViewStudioStore = {
    StudioStore
  };
})(window);
