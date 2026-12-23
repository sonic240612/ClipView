/**
 * Layer 4 — Shortcuts & General Settings View.
 * Depends on: ClipViewConstants, ClipViewUtils.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { formatShortcut } = global.ClipViewUtils;

  const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

  class SettingsView {
    constructor(callbacks) {
      this.callbacks = callbacks;
      this.recordingKeyField = null;
      this._bindEvents();
    }

    render(settings) {
      document.querySelectorAll('.shortcut-recorder').forEach((btn) => {
        const field = btn.dataset.key;
        btn.textContent = formatShortcut(settings[field]);
        btn.classList.toggle('is-recording', this.recordingKeyField === field);
      });
      document.getElementById('defaultFitModeSelect').value =
        settings.defaultFitMode || C.FIT_MODES.CONTAIN;
      document.getElementById('showControlPillCheck').checked = Boolean(settings.showControlPill);
      document.getElementById('autoLoadSitePresetCheck').checked =
        settings.autoLoadSitePreset !== false;
    }

    _bindEvents() {
      document.querySelectorAll('.shortcut-recorder').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.recordingKeyField = btn.dataset.key;
          btn.textContent = '키 조합을 누르세요... (ESC 취소)';
          btn.classList.add('is-recording');
        });
      });

      window.addEventListener('keydown', (e) => {
        if (!this.recordingKeyField) return;
        e.preventDefault();
        e.stopPropagation();

        if (e.key === 'Escape') {
          this.recordingKeyField = null;
          this.callbacks.onCancelRecording();
          return;
        }
        if (MODIFIER_KEYS.has(e.key)) return;

        const field = this.recordingKeyField;
        this.recordingKeyField = null;
        this.callbacks.onUpdateShortcut(field, {
          code: e.code,
          key: e.key,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey
        });
      }, true);

      document.querySelectorAll('[data-reset-key]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.recordingKeyField = null;
          this.callbacks.onResetShortcut(btn.dataset.resetKey);
        });
      });

      document.getElementById('btnChromeShortcuts').addEventListener('click', () => {
        chrome.tabs.create({ url: C.CHROME_SHORTCUTS_URL });
      });

      document.getElementById('defaultFitModeSelect').addEventListener('change', (e) => {
        this.callbacks.onUpdateSetting('defaultFitMode', e.target.value);
      });

      document.getElementById('showControlPillCheck').addEventListener('change', (e) => {
        this.callbacks.onUpdateSetting('showControlPill', e.target.checked);
      });

      document.getElementById('autoLoadSitePresetCheck').addEventListener('change', (e) => {
        this.callbacks.onUpdateSetting('autoLoadSitePreset', e.target.checked);
      });
    }
  }

  global.ClipViewSettingsView = {
    SettingsView
  };
})(window);
