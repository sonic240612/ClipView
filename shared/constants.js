/**
 * Layer 0 — Pure Data, Configuration, Enums & Typedefs.
 * Zero logic and zero module dependencies.
 */
(function (global) {
  'use strict';

  /**
   * @typedef {Object} ShortcutSpec
   * @property {string} code
   * @property {string} key
   * @property {boolean} altKey
   * @property {boolean} shiftKey
   * @property {boolean} ctrlKey
   * @property {boolean} metaKey
   */

  /**
   * @typedef {Object} ExtensionSettings
   * @property {number} settingsVersion
   * @property {ShortcutSpec} pickerShortcut
   * @property {ShortcutSpec} pipShortcut
   * @property {ShortcutSpec} resetShortcut
   * @property {'contain'|'cover'} defaultFitMode
   * @property {boolean} showControlPill
   * @property {boolean} autoLoadSitePreset
   */

  /**
   * @typedef {Object} Rect
   * @property {number} x
   * @property {number} y
   * @property {number} w
   * @property {number} h
   */

  /**
   * @typedef {Object} PixelBox
   * @property {number} x
   * @property {number} y
   * @property {number} w
   * @property {number} h
   */

  /**
   * @typedef {'rect'|'rounded'|'circle'} CropShape
   */

  /**
   * @typedef {Object} CropRegion
   * @property {string} id
   * @property {string} [label]
   * @property {number} x
   * @property {number} y
   * @property {number} w
   * @property {number} h
   * @property {CropShape} [shape]
   * @property {string|null} [sourceId]
   * @property {string|null} [thumbnailDataUrl]
   */

  /**
   * @typedef {Object} LayoutItem
   * @property {string} cropId
   * @property {string|null} sourceId
   * @property {number} x
   * @property {number} y
   * @property {number} w
   * @property {number} h
   * @property {number} zIndex
   * @property {boolean} lockAspect
   * @property {boolean} visible
   * @property {CropShape} shape
   * @property {number} borderRadius
   */

  /**
   * @typedef {Object} PipLayout
   * @property {number} canvasWidth
   * @property {number} canvasHeight
   * @property {string} bgColor
   * @property {boolean} snapGrid
   * @property {LayoutItem[]} items
   */

  /**
   * @typedef {Object} TabSession
   * @property {string} sourceId
   * @property {number|null} tabId
   * @property {number} [frameId]
   * @property {string} url
   * @property {string} [origin]
   * @property {string} title
   * @property {number} videoWidth
   * @property {number} videoHeight
   * @property {number} [createdAt]
   * @property {number} [updatedAt]
   * @property {CropRegion[]} crops
   */

  /**
   * @typedef {Object} CropEntry
   * @property {CropRegion} crop
   * @property {string|null} sourceId
   * @property {number|null} [tabId]
   * @property {number} [frameId]
   * @property {number} videoWidth
   * @property {number} videoHeight
   * @property {TabSession} [session]
   */

  /**
   * @typedef {Object} SitePreset
   * @property {string} key
   * @property {string} title
   * @property {string} url
   * @property {boolean} [isMultiTab]
   * @property {CropRegion[]} crops
   * @property {PipLayout|null} [pipLayout]
   * @property {number} savedAt
   */

  const SETTINGS_VERSION = 2;

  const CROP_COLORS = Object.freeze([
    '#6366f1', // indigo
    '#ec4899', // pink
    '#10b981', // emerald
    '#f59e0b', // amber
    '#06b6d4', // cyan
    '#8b5cf6', // violet
    '#ef4444', // red
    '#84cc16'  // lime
  ]);

  const RESIZE_HANDLES = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);

  const CROP_SHAPES = Object.freeze({
    RECT: 'rect',
    ROUNDED: 'rounded',
    CIRCLE: 'circle'
  });

  const FIT_MODES = Object.freeze({
    CONTAIN: 'contain',
    COVER: 'cover'
  });

  const LAYOUT_PRESETS = Object.freeze({
    AUTO: 'auto',
    HORIZONTAL: 'horizontal',
    VERTICAL: 'vertical',
    GRID: 'grid',
    PIP_CORNER: 'pip-corner'
  });

  const DEFAULT_SETTINGS = Object.freeze({
    settingsVersion: SETTINGS_VERSION,
    pickerShortcut: Object.freeze({
      code: 'KeyC',
      key: 'c',
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false
    }),
    pipShortcut: Object.freeze({
      code: 'KeyP',
      key: 'p',
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false
    }),
    resetShortcut: Object.freeze({
      code: 'KeyR',
      key: 'r',
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false
    }),
    defaultFitMode: FIT_MODES.CONTAIN,
    showControlPill: false,
    autoLoadSitePreset: true
  });

  const DEFAULT_PIP_CANVAS = Object.freeze({
    canvasWidth: 800,
    canvasHeight: 450,
    bgColor: '#0b0d14',
    snapGrid: true
  });

  const COLORS = Object.freeze({
    SINGLE_BG: '#070910',
    STAGE_BG: '#0b0d14',
    EDITOR_MASK: 'rgba(7, 9, 16, 0.58)'
  });

  const VIDEO_DEFAULTS = Object.freeze({
    WIDTH: 1920,
    HEIGHT: 1080,
    RTC_FALLBACK_WIDTH: 1280,
    RTC_FALLBACK_HEIGHT: 720,
    FALLBACK_CROP_FRACTION: 0.25,
    MIN_READY_STATE: 2
  });

  const CANVAS_LIMITS = Object.freeze({
    MIN_WIDTH: 200,
    MAX_WIDTH: 2560,
    MIN_HEIGHT: 200,
    MAX_HEIGHT: 2560,
    MIN_RENDER_DIM: 2,
    MIN_CANVAS_DIM: 16,
    MAX_DPR: 2
  });

  const BORDER_RADIUS = Object.freeze({
    RECT: 0,
    CORNER_SUB: 12,
    DEFAULT_ROUNDED: 14,
    SINGLE_ROUNDED: 16,
    EDITOR_MASK_MAX: 20,
    EDITOR_MASK_RATIO: 0.12,
    SINGLE_FOCUS_MAX: 28,
    SINGLE_FOCUS_RATIO: 0.06,
    SLIDER_MAX: 48
  });

  const LAYOUT_CONFIG = Object.freeze({
    MIN_ITEM_SIZE: 0.05,
    SYNC_MIN_ITEM_SIZE: 0.06,
    SYNC_MAX_ITEM_SIZE: 0.96,
    PIP_EDIT_MIN_SIZE: 0.08,
    STUDIO_MIN_SIZE: 0.06,
    CROP_MIN_SIZE: 0.03,
    CROP_TAP_THRESHOLD: 0.035,
    CROP_DEFAULT_BOX_SIZE: 0.45,
    CROP_DEFAULT_BOX_HALF: 0.225,
    NEW_CROP_INITIAL_SIZE: 0.01,
    SNAP_THRESHOLD: 0.015,
    DEFAULT_REF_SCALE: 0.4,
    MAX_AUTO_FIT_RATIO: 0.9,
    MIN_VISIBLE_PX: 80,
    MIN_FALLBACK_PX: 120,
    MIN_AVAIL_PX: 100,
    EDGE_MARGIN: 0.02,
    MAX_RIGHT_MARGIN: 0.98,
    FALLBACK_PLACE_MARGIN: 0.03,
    FALLBACK_CASCADE_STEP: 0.03,
    FALLBACK_CASCADE_MOD: 3,
    CORNER_SUB_WIDTH: 0.28,
    CORNER_SUB_HEIGHT: 0.28,
    CORNER_MARGIN: 0.03,
    CORNER_GAP: 0.02,
    HORIZONTAL_PAD_X_RATIO: 0.025,
    HORIZONTAL_PAD_Y_RATIO: 0.03,
    HORIZONTAL_GAP_RATIO: 0.02,
    VERTICAL_PAD_X_RATIO: 0.03,
    VERTICAL_PAD_Y_RATIO: 0.025,
    VERTICAL_GAP_RATIO: 0.02,
    GRID_GAP: 0.015,
    ASPECT_TOLERANCE: 0.01
  });

  const PICKER_CONFIG = Object.freeze({
    MIN_VIDEO_PX: 32,
    MAX_OPACITY_ANCESTORS: 3
  });

  const RENDERER_CONFIG = Object.freeze({
    MIN_COLLAPSE_PX: 10,
    COLLAPSE_RATIO: 0.5,
    CONTAINER_FIT_RATIO: 0.9,
    CONTAINER_MAX_HEIGHT_RATIO: 1.45,
    FULLSCREEN_SYNC_DELAY_MS: 60,
    PILL_MIN_ANCHOR_PX: 10,
    PILL_OFFSET_PX: 10,
    PILL_EDGE_MARGIN_PX: 8,
    PILL_BOTTOM_RESERVE_PX: 44,
    PILL_RIGHT_RESERVE_PX: 200
  });

  const EDITOR_CONFIG = Object.freeze({
    THUMBNAIL_MAX_DIM: 240,
    THUMBNAIL_MIN_DIM: 16,
    THUMBNAIL_QUALITY: 0.78,
    TAG_FLIP_TOP_PX: 34,
    TAG_FLIP_TOP_NORM: 0.06,
    TAG_FALLBACK_HEIGHT_PX: 500,
    TOOLBAR_FALLBACK_WIDTH: 500,
    TOOLBAR_FALLBACK_HEIGHT: 80,
    TOOLBAR_MARGIN_PX: 8,
    TOOLBAR_GAP_PX: 10,
    TOOLBAR_EDGE_PX: 6,
    DEFAULT_CROP_CLAMP_SCALE: 0.9
  });

  const PIP_CONFIG = Object.freeze({
    SINGLE_SCALE: 0.65,
    SINGLE_MIN_W: 320,
    SINGLE_MAX_W: 720,
    SINGLE_MIN_H: 200,
    SINGLE_MAX_H: 680,
    UNIFIED_SCALE: 0.7,
    UNIFIED_MIN_W: 340,
    UNIFIED_MAX_W: 760,
    UNIFIED_MIN_H: 220,
    UNIFIED_MAX_H: 700,
    FALLBACK_FPS: 60
  });

  const RTC_CONFIG = Object.freeze({
    MAX_DIMENSION: 1280,
    FALLBACK_INTERVAL_MS: 33,
    FALLBACK_FPS: 30,
    MAX_BITRATE_BPS: 4500000,
    GET_STATE_TOP_DELAY_MS: 40
  });

  const UI_CONFIG = Object.freeze({
    SAVED_FEEDBACK_MS: 1500,
    STAGE_PADDING_PX: 24,
    STAGE_MIN_WIDTH_PX: 240,
    STAGE_MIN_HEIGHT_PX: 200
  });

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'settings',
    TAB_SESSIONS: 'tabSessions',
    STUDIO_LAYOUT: 'studioLayout',
    SITE_PRESETS: 'sitePresets',
    LEGACY_ACTIVE_SESSION: 'activeSession'
  });

  const MESSAGE_TYPES = Object.freeze({
    PING: 'PING_CLIPVIEW',
    INJECT_AND_SEND: 'INJECT_AND_SEND',
    OPEN_OPTIONS: 'OPEN_OPTIONS',
    BROADCAST_CANCEL_PICKER: 'BROADCAST_CANCEL_PICKER',
    GET_TAB_INFO: 'GET_TAB_INFO',
    GET_TAB_ID: 'GET_TAB_ID',
    UPSERT_TAB_SESSION: 'UPSERT_TAB_SESSION',
    REMOVE_TAB_SESSION: 'REMOVE_TAB_SESSION',
    RTC_TO_SOURCE: 'RTC_TO_SOURCE',
    RTC_FROM_VIEWER: 'RTC_FROM_VIEWER',
    RTC_TO_VIEWER: 'RTC_TO_VIEWER',
    RTC_FROM_SOURCE: 'RTC_FROM_SOURCE',
    CONTROL_VIDEO: 'CONTROL_VIDEO',
    ACTIVATE_PICKER: 'ACTIVATE_PICKER',
    CANCEL_PICKER: 'CANCEL_PICKER',
    EDIT_CROPS: 'EDIT_CROPS',
    TOGGLE_PIP: 'TOGGLE_PIP',
    TOGGLE_FIT_MODE: 'TOGGLE_FIT_MODE',
    SET_FOCUS_INDEX: 'SET_FOCUS_INDEX',
    RESET_CROP: 'RESET_CROP',
    APPLY_PRESET: 'APPLY_PRESET',
    GET_STATE: 'GET_STATE'
  });

  const RTC_KINDS = Object.freeze({
    OFFER: 'offer',
    ANSWER: 'answer',
    ICE: 'ice',
    CLOSE: 'close'
  });

  const VIDEO_COMMANDS = Object.freeze({
    TOGGLE_PLAY: 'togglePlay',
    TOGGLE_MUTE: 'toggleMute'
  });

  const COMMAND_IDS = Object.freeze({
    ACTIVATE_PICKER: 'activate-picker'
  });

  const CHROME_SHORTCUTS_URL = 'chrome://extensions/shortcuts';

  global.ClipViewConstants = {
    SETTINGS_VERSION,
    CROP_COLORS,
    RESIZE_HANDLES,
    CROP_SHAPES,
    FIT_MODES,
    LAYOUT_PRESETS,
    DEFAULT_SETTINGS,
    DEFAULT_PIP_CANVAS,
    COLORS,
    VIDEO_DEFAULTS,
    CANVAS_LIMITS,
    BORDER_RADIUS,
    LAYOUT_CONFIG,
    PICKER_CONFIG,
    RENDERER_CONFIG,
    EDITOR_CONFIG,
    PIP_CONFIG,
    RTC_CONFIG,
    UI_CONFIG,
    STORAGE_KEYS,
    MESSAGE_TYPES,
    RTC_KINDS,
    VIDEO_COMMANDS,
    COMMAND_IDS,
    CHROME_SHORTCUTS_URL
  };
})(typeof self !== 'undefined' ? self : window);
