importScripts('shared/constants.js');

let storageQueue = Promise.resolve();

function enqueueStorageTask(fn) {
  storageQueue = storageQueue.then(fn, fn);
  return storageQueue;
}

const CONTENT_CSS_FILES = ['content/content.css'];
const CONTENT_JS_FILES = [
  'shared/constants.js',
  'content/picker.js',
  'content/crop-editor.js',
  'content/renderer.js',
  'content/pip-manager.js',
  'content/content.js'
];

async function ensureInjected(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING_CLIPVIEW' });
    if (res && res.ok) return true;
  } catch {
    // Not injected yet
  }

  await chrome.scripting.insertCSS({
    target: { tabId, allFrames: true },
    files: CONTENT_CSS_FILES
  });
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: CONTENT_JS_FILES
  });
  return true;
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(['settings']);
  if (!existing.settings) {
    await chrome.storage.sync.set({ settings: ClipViewShared.DEFAULT_SETTINGS });
  } else if ((existing.settings.settingsVersion || 1) < 2) {
    await chrome.storage.sync.set({
      settings: {
        ...ClipViewShared.DEFAULT_SETTINGS,
        ...existing.settings,
        showControlPill: false,
        settingsVersion: 2
      }
    });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'activate-picker') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;
    try {
      await ensureInjected(tab.id);
      await chrome.tabs.sendMessage(tab.id, { type: 'ACTIVATE_PICKER' });
    } catch {
      // Restricted pages (chrome://, Chrome Web Store, etc.)
    }
  }
});

// Auto-remove closed tabs from tabSessions and studioLayout
chrome.tabs.onRemoved.addListener((tabId) => {
  enqueueStorageTask(async () => {
    const data = await chrome.storage.local.get(['tabSessions', 'studioLayout']);
    const tabSessions = data.tabSessions || {};
    let changed = false;

    for (const [sid, sess] of Object.entries(tabSessions)) {
      if (sess.tabId === tabId) {
        delete tabSessions[sid];
        changed = true;
      }
    }

    if (changed) {
      const entries = ClipViewShared.flattenTabSessions(tabSessions);
      const studioLayout = ClipViewShared.syncLayoutWithEntries(entries, data.studioLayout);
      await chrome.storage.local.set({ tabSessions, studioLayout });
    }
    await chrome.storage.local.remove('activeSession');
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'INJECT_AND_SEND') {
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

  if (message.type === 'OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'BROADCAST_CANCEL_PICKER' && sender.tab && sender.tab.id) {
    chrome.tabs.sendMessage(sender.tab.id, {
      type: 'CANCEL_PICKER',
      exceptFrameId: sender.frameId
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'GET_TAB_INFO' || message.type === 'GET_TAB_ID') {
    sendResponse({
      tabId: sender.tab ? sender.tab.id : null,
      frameId: typeof sender.frameId === 'number' ? sender.frameId : 0
    });
    return false;
  }

  if (message.type === 'UPSERT_TAB_SESSION') {
    enqueueStorageTask(async () => {
      const data = await chrome.storage.local.get(['tabSessions', 'studioLayout']);
      const tabSessions = data.tabSessions || {};
      const incoming = message.session;
      if (!incoming || !incoming.sourceId) {
        sendResponse({ ok: false });
        return;
      }

      const prev = tabSessions[incoming.sourceId];
      tabSessions[incoming.sourceId] = {
        ...incoming,
        createdAt: prev?.createdAt || incoming.updatedAt || Date.now()
      };

      const entries = ClipViewShared.flattenTabSessions(tabSessions);
      const studioLayout = ClipViewShared.syncLayoutWithEntries(entries, data.studioLayout);

      await chrome.storage.local.set({
        tabSessions,
        studioLayout
      });
      await chrome.storage.local.remove('activeSession');
      sendResponse({ ok: true, studioLayout });
    });
    return true;
  }

  if (message.type === 'REMOVE_TAB_SESSION') {
    enqueueStorageTask(async () => {
      const data = await chrome.storage.local.get(['tabSessions', 'studioLayout']);
      const tabSessions = data.tabSessions || {};
      if (message.sourceId && tabSessions[message.sourceId]) {
        delete tabSessions[message.sourceId];
      }
      const entries = ClipViewShared.flattenTabSessions(tabSessions);
      const studioLayout = ClipViewShared.syncLayoutWithEntries(entries, data.studioLayout);
      await chrome.storage.local.set({ tabSessions, studioLayout });
      await chrome.storage.local.remove('activeSession');
      sendResponse({ ok: true, studioLayout });
    });
    return true;
  }

  // Relay WebRTC signaling between Extension Pages (Studio/Unified PiP) and Content Scripts
  if (message.type === 'RTC_TO_SOURCE') {
    const { targetTabId, targetFrameId, payload } = message;
    if (typeof targetTabId !== 'number') {
      sendResponse({ ok: false, error: 'Missing targetTabId' });
      return false;
    }
    chrome.tabs.sendMessage(
      targetTabId,
      { type: 'RTC_FROM_VIEWER', payload },
      { frameId: targetFrameId || 0 }
    )
      .then((res) => sendResponse({ ok: true, response: res }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === 'RTC_TO_VIEWER') {
    chrome.runtime.sendMessage({
      type: 'RTC_FROM_SOURCE',
      sourceTabId: sender.tab?.id,
      sourceFrameId: sender.frameId || 0,
      payload: message.payload
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
