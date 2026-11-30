(async function () {
  'use strict';

  const Shared = window.ClipViewShared;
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

  const syncData = await chrome.storage.sync.get(['settings']);
  const settings = { ...Shared.DEFAULT_SETTINGS, ...(syncData.settings || {}) };
  pickerBadge.textContent = Shared.formatShortcut(settings.pickerShortcut);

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
        type: 'INJECT_AND_SEND',
        tabId: activeTab.id,
        payload
      });
      return res?.ok ? res.response : null;
    } catch {
      return null;
    }
  }

  async function refreshState() {
    if (!activeTab) return;
    const state = await sendToTab({ type: 'GET_STATE' });
    currentState = state;

    if (state && state.ok && (state.isCropping || state.cropsCount > 0)) {
      activeSection.classList.remove('hidden');
      cropCountBadge.textContent = `${state.cropsCount}개`;
      btnTogglePip.textContent = state.pipOpen ? 'PiP 창 닫기' : 'PiP 창 띄우기';
      btnToggleFit.textContent = state.fitMode === 'cover' ? '비율: 꽉 채우기' : '비율: 전체 맞춤';
      btnToggleFit.disabled = state.cropsCount > 1 && state.focusIndex === -1;

      cropList.innerHTML = '';
      if (state.cropsCount > 1) {
        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = `crop-chip ${state.focusIndex === -1 ? 'is-active' : ''}`;
        allBtn.textContent = '전체 배치';
        allBtn.addEventListener('click', async () => {
          await sendToTab({ type: 'SET_FOCUS_INDEX', focusIndex: -1 });
          await refreshState();
        });
        cropList.appendChild(allBtn);
      }

      (state.crops || []).forEach((crop, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isActive = state.cropsCount === 1 || state.focusIndex === idx;
        chip.className = `crop-chip ${isActive ? 'is-active' : ''}`;
        const color = Shared.CROP_COLORS[idx % Shared.CROP_COLORS.length];
        chip.innerHTML = `<span class="crop-dot" style="background:${color}"></span><span>#${idx + 1} ${escapeHtml(crop.label || '영역')}</span>`;
        if (state.cropsCount > 1) {
          chip.addEventListener('click', async () => {
            await sendToTab({ type: 'SET_FOCUS_INDEX', focusIndex: idx });
            await refreshState();
          });
        }
        cropList.appendChild(chip);
      });
    } else {
      activeSection.classList.add('hidden');
    }

    const localData = await chrome.storage.local.get(['sitePresets', 'tabSessions']);
    const tabSessions = localData.tabSessions || {};
    const activeTabCount = Object.keys(tabSessions).length;
    if (activeTabCount >= 2) {
      multiTabHint.classList.remove('hidden');
      multiTabHint.textContent = `현재 ${activeTabCount}개 탭에서 영상 크롭 중 · 스튜디오에서 합쳐서 PiP로 보기 가능`;
    } else {
      multiTabHint.classList.add('hidden');
    }

    if (activeTab.url) {
      const key = Shared.getSitePresetKey(activeTab.url);
      const preset = localData.sitePresets?.[key];
      if (preset && (!state || !state.isCropping)) {
        presetSection.classList.remove('hidden');
      } else {
        presetSection.classList.add('hidden');
      }
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  document.getElementById('btnStartPicker').addEventListener('click', async () => {
    const res = await injectAndSendToTab({ type: 'ACTIVATE_PICKER' });
    if (res && res.ok) {
      window.close();
    } else {
      alert('이 페이지(브라우저 내부 설정 페이지 등)에서는 영상 선택을 실행할 수 없습니다.');
    }
  });

  document.getElementById('btnEditCrops').addEventListener('click', async () => {
    await sendToTab({ type: 'EDIT_CROPS' });
    window.close();
  });

  btnToggleFit.addEventListener('click', async () => {
    await sendToTab({ type: 'TOGGLE_FIT_MODE' });
    await refreshState();
  });

  btnTogglePip.addEventListener('click', async () => {
    await sendToTab({ type: 'TOGGLE_PIP' });
    await refreshState();
  });

  document.getElementById('btnResetCrop').addEventListener('click', async () => {
    await sendToTab({ type: 'RESET_CROP' });
    await refreshState();
  });

  btnSavePreset.addEventListener('click', async () => {
    if (!activeTab?.url || !currentState?.crops?.length) return;
    const key = Shared.getSitePresetKey(activeTab.url);
    const localData = await chrome.storage.local.get(['sitePresets']);
    const sitePresets = localData.sitePresets || {};
    sitePresets[key] = {
      key,
      title: activeTab.title || key,
      url: activeTab.url,
      crops: currentState.crops,
      pipLayout: currentState.pipLayout,
      savedAt: Date.now()
    };
    await chrome.storage.local.set({ sitePresets });
    btnSavePreset.textContent = '저장 완료 ✓';
    setTimeout(() => {
      btnSavePreset.textContent = '이 사이트에 저장';
    }, 1500);
  });

  document.getElementById('btnApplyPreset').addEventListener('click', async () => {
    if (!activeTab?.url) return;
    const key = Shared.getSitePresetKey(activeTab.url);
    const localData = await chrome.storage.local.get(['sitePresets']);
    const preset = localData.sitePresets?.[key];
    if (preset) {
      await injectAndSendToTab({ type: 'APPLY_PRESET', preset });
      window.close();
    }
  });

  const openOptions = () => chrome.runtime.openOptionsPage();
  document.getElementById('btnOpenOptions').addEventListener('click', openOptions);
  document.getElementById('btnStudio').addEventListener('click', openOptions);

  await refreshState();
})();
