/**
 * Background Service Worker (Manifest V3).
 * Handles on-demand content script injection, global commands, serialized session storage,
 * and cross-tab WebRTC signaling relay.
 */
importScripts(
  'shared/constants.js',
  'shared/utils.js',
  'shared/geometry.js',
  'shared/layout-engine.js'
);

const C = self.ClipViewConstants;
const { cloneSettings } = self.ClipViewUtils;
const {
  flattenTabSessions,
  syncLayoutWithEntries,
  upsertTabSession,
  removeTabSessionById,
  removeTabSessionsByTabId
} = self.ClipViewLayout;

const MSG = C.MESSAGE_TYPES;
const KEYS = C.STORAGE_KEYS;

let storageQueue = Promise.resolve();

function enqueueStorageTask(fn) {
  storageQueue = storageQueue.then(fn, fn);
  return storageQueue;
}

function getContentScriptBundle() {
  const cs = chrome.runtime.getManifest().content_scripts?.[0];
  return {
    css: cs?.css || [],
    js: cs?.js || []
  };
}

async function ensureInjected(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: MSG.PING });
    if (res && res.ok) return true;
  } catch {
    // Not injected yet
  }

  const bundle = getContentScriptBundle();
  if (bundle.css.length > 0) {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: bundle.css
    });
  }
  if (bundle.js.length > 0) {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: bundle.js
    });
  }
  return true;
}

async function commitTabSessions(tabSessions, existingLayout) {
  const entries = flattenTabSessions(tabSessions);
  const studioLayout = syncLayoutWithEntries(entries, existingLayout);
  await chrome.storage.local.set({
    [KEYS.TAB_SESSIONS]: tabSessions,
    [KEYS.STUDIO_LAYOUT]: studioLayout
  });
  await chrome.storage.local.remove(KEYS.LEGACY_ACTIVE_SESSION);
  return studioLayout;
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get([KEYS.SETTINGS]);
  const current = existing[KEYS.SETTINGS];
  if (!current) {
    await chrome.storage.sync.set({ [KEYS.SETTINGS]: cloneSettings(C.DEFAULT_SETTINGS) });
  } else if ((current.settingsVersion || 1) < C.SETTINGS_VERSION) {
    await chrome.storage.sync.set({
      [KEYS.SETTINGS]: {
        ...cloneSettings(C.DEFAULT_SETTINGS, current),
        showControlPill: false,
        settingsVersion: C.SETTINGS_VERSION
      }
    });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== C.COMMAND_IDS.ACTIVATE_PICKER) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await ensureInjected(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: MSG.ACTIVATE_PICKER });
  } catch {
    // Restricted pages (chrome://, Chrome Web Store, etc.)
  }
});

// Auto-remove closed tabs from tabSessions and studioLayout
chrome.tabs.onRemoved.addListener((tabId) => {
  enqueueStorageTask(async () => {
    const data = await chrome.storage.local.get([KEYS.TAB_SESSIONS, KEYS.STUDIO_LAYOUT]);
    const { tabSessions, changed } = removeTabSessionsByTabId(data[KEYS.TAB_SESSIONS], tabId);

    if (changed) {
      await commitTabSessions(tabSessions, data[KEYS.STUDIO_LAYOUT]);
    } else {
      await chrome.storage.local.remove(KEYS.LEGACY_ACTIVE_SESSION);
    }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  switch (message.type) {
    case MSG.INJECT_AND_SEND: {
      const { tabId, payload } = message;
      if (typeof tabId !== 'number') {
        sendResponse({ ok: false, error: 'Missing tabId' });
        return false;
      }
      ensureInjected(tabId)
        .then(() => chrome.tabs.sendMessage(tabId, payload))
        .then((res) => sendResponse({ ok: true, response: res }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case MSG.OPEN_OPTIONS:
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;

    case MSG.BROADCAST_CANCEL_PICKER:
      if (sender.tab && sender.tab.id) {
        chrome.tabs.sendMessage(sender.tab.id, {
          type: MSG.CANCEL_PICKER,
          exceptFrameId: sender.frameId
        }).catch(() => {});
        sendResponse({ ok: true });
      }
      return false;

    case MSG.GET_TAB_INFO:
    case MSG.GET_TAB_ID:
      sendResponse({
        tabId: sender.tab ? sender.tab.id : null,
        frameId: typeof sender.frameId === 'number' ? sender.frameId : 0
      });
      return false;

    case MSG.UPSERT_TAB_SESSION:
      enqueueStorageTask(async () => {
        const data = await chrome.storage.local.get([KEYS.TAB_SESSIONS, KEYS.STUDIO_LAYOUT]);
        const incoming = message.session;
        if (!incoming || !incoming.sourceId) {
          sendResponse({ ok: false });
          return;
        }
        const tabSessions = upsertTabSession(data[KEYS.TAB_SESSIONS], incoming);
        const studioLayout = await commitTabSessions(tabSessions, data[KEYS.STUDIO_LAYOUT]);
        sendResponse({ ok: true, studioLayout });
      });
      return true;

    case MSG.REMOVE_TAB_SESSION:
      enqueueStorageTask(async () => {
        const data = await chrome.storage.local.get([KEYS.TAB_SESSIONS, KEYS.STUDIO_LAYOUT]);
        const { tabSessions } = removeTabSessionById(data[KEYS.TAB_SESSIONS], message.sourceId);
        const studioLayout = await commitTabSessions(tabSessions, data[KEYS.STUDIO_LAYOUT]);
        sendResponse({ ok: true, studioLayout });
      });
      return true;

    // Relay WebRTC signaling between Extension Pages (Studio/Unified PiP) and Content Scripts
    case MSG.RTC_TO_SOURCE: {
      const { targetTabId, targetFrameId, payload } = message;
      if (typeof targetTabId !== 'number') {
        sendResponse({ ok: false, error: 'Missing targetTabId' });
        return false;
      }
      chrome.tabs.sendMessage(
        targetTabId,
        { type: MSG.RTC_FROM_VIEWER, payload },
        { frameId: targetFrameId || 0 }
      )
        .then((res) => sendResponse({ ok: true, response: res }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    case MSG.RTC_TO_VIEWER:
      chrome.runtime.sendMessage({
        type: MSG.RTC_FROM_SOURCE,
        sourceTabId: sender.tab?.id,
        sourceFrameId: sender.frameId || 0,
        payload: message.payload
      }).catch(() => {});
      sendResponse({ ok: true });
      return false;

    default:
      return false;
  }
});
