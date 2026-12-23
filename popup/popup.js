/**
 * Layer 4 — Extension Action Popup Controller.
 * Depends on: ClipViewConstants, ClipViewUtils.
 */
(async function () {
  'use strict';

  const C = window.ClipViewConstants;
  const {
    cloneSettings,
    escapeHtml,
    formatShortcut,
    getSitePresetKey
  } = window.ClipViewUtils;

  const MSG = C.MESSAGE_TYPES;
  const KEYS = C.STORAGE_KEYS;

  const pickerBadge = document.getElementById('pickerShortcutBadge');
  const activeSection = document.getElementById('activeSection');
  const cropCountBadge = document.getElementById('cropCountBadge');
  const cropList = document.getElementById('cropList');
  const presetSection = document.getElementById('presetSection');
  const multiTabHint = document.getElementById('multiTabHint');
  const btnTogglePip = document.getElementById('btnTogglePip');
  const btnToggleFit = document.getElementById('btnToggleFit');
  const btnSavePreset = document.getElementById('btnSavePreset');

  let activeTab = null;
  let currentState = null;

  const syncData = await chrome.storage.sync.get([KEYS.SETTINGS]);
  const settings = cloneSettings(C.DEFAULT_SETTINGS, syncData[KEYS.SETTINGS]);
  pickerBadge.textContent = formatShortcut(settings.pickerShortcut);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  async function sendToTab(payload) {
    if (!activeTab || !activeTab.id) return null;
    try {
      return await chrome.tabs.sendMessage(activeTab.id, payload);
    } catch {
      return null;
    }
  }

  async function injectAndSendToTab(payload) {
    if (!activeTab || !activeTab.id) return null;
    try {
      const res = await chrome.runtime.sendMessage({
        type: MSG.INJECT_AND_SEND,
        tabId: activeTab.id,
        payload
      });
      return res?.ok ? res.response : null;
    } catch {
      return null;
    }
  }

  function renderActiveSection(state) {
    activeSection.classList.remove('hidden');
    cropCountBadge.textContent = `${state.cropsCount}개`;
    btnTogglePip.textContent = state.pipOpen ? 'PiP 창 닫기' : 'PiP 창 띄우기';
    btnToggleFit.textContent =
      state.fitMode === C.FIT_MODES.COVER ? '비율: 꽉 채우기' : '비율: 전체 맞춤';
    btnToggleFit.disabled = state.cropsCount > 1 && state.focusIndex === -1;

    cropList.innerHTML = '';
    if (state.cropsCount > 1) {
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = `crop-chip ${state.focusIndex === -1 ? 'is-active' : ''}`;
      allBtn.textContent = '전체 배치';
      allBtn.addEventListener('click', async () => {
        await sendToTab({ type: MSG.SET_FOCUS_INDEX, focusIndex: -1 });
        await refreshState();
      });
      cropList.appendChild(allBtn);
    }

    (state.crops || []).forEach((crop, idx) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      const isActive = state.cropsCount === 1 || state.focusIndex === idx;
      chip.className = `crop-chip ${isActive ? 'is-active' : ''}`;
      const color = C.CROP_COLORS[idx % C.CROP_COLORS.length];
      chip.innerHTML = `<span class="crop-dot" style="background:${color}"></span><span>#${idx + 1} ${escapeHtml(crop.label || '영역')}</span>`;
      if (state.cropsCount > 1) {
        chip.addEventListener('click', async () => {
          await sendToTab({ type: MSG.SET_FOCUS_INDEX, focusIndex: idx });
          await refreshState();
        });
      }
      cropList.appendChild(chip);
    });
  }

  async function refreshState() {
    if (!activeTab) return;
    const state = await sendToTab({ type: MSG.GET_STATE });
    currentState = state;

    if (state && state.ok && (state.isCropping || state.cropsCount > 0)) {
      renderActiveSection(state);
    } else {
      activeSection.classList.add('hidden');
    }

    const localData = await chrome.storage.local.get([KEYS.SITE_PRESETS, KEYS.TAB_SESSIONS]);
    const tabSessions = localData[KEYS.TAB_SESSIONS] || {};
    const activeTabCount = Object.keys(tabSessions).length;
    if (activeTabCount >= 2) {
      multiTabHint.classList.remove('hidden');
      multiTabHint.textContent = `현재 ${activeTabCount}개 탭에서 영상 크롭 중 · 스튜디오에서 합쳐서 PiP로 보기 가능`;
    } else {
      multiTabHint.classList.add('hidden');
    }

    if (activeTab.url) {
      const key = getSitePresetKey(activeTab.url);
      const preset = localData[KEYS.SITE_PRESETS]?.[key];
      if (preset && (!state || !state.isCropping)) {
        presetSection.classList.remove('hidden');
      } else {
        presetSection.classList.add('hidden');
      }
    }
  }

  document.getElementById('btnStartPicker').addEventListener('click', async () => {
    const res = await injectAndSendToTab({ type: MSG.ACTIVATE_PICKER });
    if (res && res.ok) {
      window.close();
    } else {
      alert('이 페이지(브라우저 내부 설정 페이지 등)에서는 영상 선택을 실행할 수 없습니다.');
    }
  });

  document.getElementById('btnEditCrops').addEventListener('click', async () => {
    await sendToTab({ type: MSG.EDIT_CROPS });
    window.close();
  });

  btnToggleFit.addEventListener('click', async () => {
    await sendToTab({ type: MSG.TOGGLE_FIT_MODE });
    await refreshState();
  });

  btnTogglePip.addEventListener('click', async () => {
    await sendToTab({ type: MSG.TOGGLE_PIP });
    await refreshState();
  });

  document.getElementById('btnResetCrop').addEventListener('click', async () => {
    await sendToTab({ type: MSG.RESET_CROP });
    await refreshState();
  });

  btnSavePreset.addEventListener('click', async () => {
    if (!activeTab?.url || !currentState?.crops?.length) return;
    const key = getSitePresetKey(activeTab.url);
    const localData = await chrome.storage.local.get([KEYS.SITE_PRESETS]);
    const sitePresets = localData[KEYS.SITE_PRESETS] || {};
    sitePresets[key] = {
      key,
      title: activeTab.title || key,
      url: activeTab.url,
      crops: currentState.crops,
      pipLayout: currentState.pipLayout,
      savedAt: Date.now()
    };
    await chrome.storage.local.set({ [KEYS.SITE_PRESETS]: sitePresets });
    btnSavePreset.textContent = '저장 완료 ✓';
    setTimeout(() => {
      btnSavePreset.textContent = '이 사이트에 저장';
    }, C.UI_CONFIG.SAVED_FEEDBACK_MS);
  });

  document.getElementById('btnApplyPreset').addEventListener('click', async () => {
    if (!activeTab?.url) return;
    const key = getSitePresetKey(activeTab.url);
    const localData = await chrome.storage.local.get([KEYS.SITE_PRESETS]);
    const preset = localData[KEYS.SITE_PRESETS]?.[key];
    if (preset) {
      await injectAndSendToTab({ type: MSG.APPLY_PRESET, preset });
      window.close();
    }
  });

  const openOptions = () => chrome.runtime.openOptionsPage();
  document.getElementById('btnOpenOptions').addEventListener('click', openOptions);
  document.getElementById('btnStudio').addEventListener('click', openOptions);

  await refreshState();
})();
