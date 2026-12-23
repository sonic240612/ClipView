/**
 * Layer 1 — Pure Utility Functions.
 * Depends only on: ClipViewConstants (optional fallback not required).
 */
(function (global) {
  'use strict';

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function generateId(prefix = 'crop') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatShortcut(sc) {
    if (!sc || !sc.code) return '미설정';
    const parts = [];
    if (sc.ctrlKey) parts.push('Ctrl');
    if (sc.altKey) parts.push('Alt');
    if (sc.shiftKey) parts.push('Shift');
    if (sc.metaKey) parts.push('Win/Cmd');

    let keyLabel = sc.key || sc.code;
    if (sc.code.startsWith('Key')) {
      keyLabel = sc.code.slice(3);
    } else if (sc.code.startsWith('Digit')) {
      keyLabel = sc.code.slice(5);
    } else if (sc.code === 'Space') {
      keyLabel = 'Space';
    } else if (keyLabel.length === 1) {
      keyLabel = keyLabel.toUpperCase();
    }
    parts.push(keyLabel);
    return parts.join('+');
  }

  function matchesShortcut(event, sc) {
    if (!sc || !sc.code) return false;
    return (
      event.code === sc.code &&
      Boolean(event.altKey) === Boolean(sc.altKey) &&
      Boolean(event.shiftKey) === Boolean(sc.shiftKey) &&
      Boolean(event.ctrlKey) === Boolean(sc.ctrlKey) &&
      Boolean(event.metaKey) === Boolean(sc.metaKey)
    );
  }

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (target.isContentEditable) return true;
    return false;
  }

  function parseAspectRatio(aspectStr) {
    if (!aspectStr || aspectStr === 'free') return null;
    const [a, b] = aspectStr.split(':').map(Number);
    if (!a || !b) return null;
    return a / b;
  }

  function getSitePresetKey(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.hostname.includes('youtube.com')) {
        const v = u.searchParams.get('v');
        if (v) return `${u.origin}/watch?v=${v}`;
        return `${u.origin}${u.pathname}`;
      }
      return `${u.origin}${u.pathname}`;
    } catch {
      return rawUrl || 'default';
    }
  }

  function cloneSettings(defaults, overrides) {
    const src = overrides || {};
    return {
      ...defaults,
      ...src,
      pickerShortcut: { ...defaults.pickerShortcut, ...(src.pickerShortcut || {}) },
      pipShortcut: { ...defaults.pipShortcut, ...(src.pipShortcut || {}) },
      resetShortcut: { ...defaults.resetShortcut, ...(src.resetShortcut || {}) }
    };
  }

  function cloneData(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(cloneData);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = cloneData(v);
    }
    return out;
  }

  /**
   * Attempts to capture a live video MediaStream from a <video> element.
   * Returns null if captureStream is unavailable, throws, or yields no video track.
   */
  function tryCaptureVideoStream(video) {
    if (!video) return null;
    try {
      const capFn = video.captureStream || video.mozCaptureStream;
      if (typeof capFn !== 'function') return null;
      const stream = capFn.call(video);
      if (stream && stream.getVideoTracks().length > 0) {
        return stream;
      }
    } catch {
      // Cross-origin or DRM-protected stream
    }
    return null;
  }

  function safeRuntimeSendMessage(msg) {
    try {
      if (!global.chrome || !global.chrome.runtime || !global.chrome.runtime.id) {
        return Promise.resolve(null);
      }
      return global.chrome.runtime.sendMessage(msg).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  global.ClipViewUtils = {
    clamp,
    generateId,
    escapeHtml,
    formatShortcut,
    matchesShortcut,
    isEditableTarget,
    parseAspectRatio,
    getSitePresetKey,
    cloneSettings,
    cloneData,
    tryCaptureVideoStream,
    safeRuntimeSendMessage
  };
})(typeof self !== 'undefined' ? self : window);
