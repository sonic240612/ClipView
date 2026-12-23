/**
 * Layer 4 — Options Page Entrypoint Coordinator.
 * Wires StudioStore, UnifiedPipController, StudioView, SettingsView, and PresetsView.
 */
(async function () {
  'use strict';

  const { StudioStore } = window.ClipViewStudioStore;
  const { UnifiedPipController } = window.ClipViewUnifiedPip;
  const { StudioView } = window.ClipViewStudioView;
  const { SettingsView } = window.ClipViewSettingsView;
  const { PresetsView } = window.ClipViewPresetsView;
  const { createDemoSessions } = window.ClipViewDemoData;

  const saveStatus = document.getElementById('saveStatus');
  const store = new StudioStore();

  function flashSaved(msg = '자동 저장됨') {
    saveStatus.textContent = msg;
    saveStatus.style.opacity = '1';
  }
  store.setStatusHandler(flashSaved);

  function renderStudioFull() {
    studioView.render({
      entries: store.getEntries(),
      sessionCount: store.getSessionCount(),
      layout: store.getLayout(),
      selectedCropId: store.getSelectedCropId(),
      pickerShortcut: store.getSettings().pickerShortcut
    });
  }

  function renderStageOnly() {
    studioView.renderStage(
      store.getEntries(),
      store.getLayout(),
      store.getSelectedCropId()
    );
  }

  async function renderPresets() {
    presetsView.render(await store.loadPresets());
  }

  async function reloadAll() {
    await store.loadAll();
    settingsView.render(store.getSettings());
    renderStudioFull();
    await renderPresets();
  }

  const unifiedPip = new UnifiedPipController({
    getLayout: () => store.getLayout(),
    getEntries: () => store.getEntries(),
    getLiveSessions: () => store.getLiveSessions(),
    onItemDragMove: (cropId, patch) => {
      store.updateItem(cropId, patch);
      renderStageOnly();
    },
    onItemDragEnd: () => store.saveLayout(),
    onStateChange: (active) => studioView.setPipButtonActive(active)
  });

  const studioView = new StudioView({
    getLayout: () => store.getLayout(),
    getEntries: () => store.getEntries(),
    onSelectCrop: (cropId) => {
      store.setSelectedCropId(cropId);
      renderStudioFull();
    },
    onLoadDemo: async () => {
      const { tabSessions, firstCropId } = createDemoSessions();
      await store.loadDemoData(tabSessions, firstCropId);
      renderStudioFull();
    },
    onRemoveSession: async (sourceId) => {
      await store.removeSession(sourceId);
      renderStudioFull();
    },
    onUpdateItem: (cropId, patch, opts = {}) => {
      store.updateItem(cropId, patch);
      if (opts.saveLayout) store.saveLayout();
      if (opts.rerenderAll) renderStudioFull();
      else if (opts.rerenderStage) renderStageOnly();
    },
    onUpdateShape: (sourceId, cropId, nextShape, itemPatch) => {
      store.updateItem(cropId, itemPatch);
      store.updateCrop(sourceId, cropId, { shape: nextShape });
      store.setSelectedCropId(cropId);
      store.saveSessionsAndLayout();
      renderStudioFull();
    },
    onRadiusPreview: (sourceId, cropId, borderRadius, shape) => {
      store.updateItem(cropId, { borderRadius, shape });
      store.updateCrop(sourceId, cropId, { shape });
      renderStageOnly();
    },
    onRadiusCommit: () => {
      store.saveSessionsAndLayout();
      renderStudioFull();
    },
    onDragCommit: () => store.saveLayout(),
    onStageResize: () => renderStageOnly(),
    onCanvasAspectPreset: (w, h) => {
      store.updateLayoutMeta({ canvasWidth: w, canvasHeight: h });
      store.resyncLayout();
      store.saveLayout();
      renderStudioFull();
    },
    onCanvasMetaChange: (patch, rerenderFull, saveNow = false) => {
      store.updateLayoutMeta(patch);
      if (saveNow) store.saveLayout();
      if (rerenderFull) {
        store.saveLayout();
        renderStudioFull();
      } else {
        renderStageOnly();
      }
    },
    onSaveLayout: () => store.saveLayout(),
    onAutoLayout: (presetMode) => {
      if (!store.applyAutoLayout(presetMode)) return;
      store.saveLayout();
      renderStudioFull();
    },
    onReload: reloadAll,
    onToggleUnifiedPip: () => unifiedPip.toggle(),
    onSavePreset: async () => {
      const saved = await store.saveCurrentAsPreset();
      if (saved) await renderPresets();
    }
  });

  const settingsView = new SettingsView({
    onCancelRecording: () => settingsView.render(store.getSettings()),
    onUpdateShortcut: async (field, spec) => {
      await store.updateShortcut(field, spec);
      settingsView.render(store.getSettings());
    },
    onResetShortcut: async (field) => {
      await store.resetShortcut(field);
      settingsView.render(store.getSettings());
    },
    onUpdateSetting: async (field, value) => {
      await store.updateSetting(field, value);
    }
  });

  const presetsView = new PresetsView({
    onLoadPreset: async (preset) => {
      await store.applyPresetToStudio(preset);
      document.querySelector('[data-tab="studio"]').click();
      renderStudioFull();
    },
    onDeletePreset: async (key) => {
      await store.deletePreset(key);
      await renderPresets();
    }
  });

  // Tab switching
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('is-active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('is-active'));
      btn.classList.add('is-active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('is-active');
      if (btn.dataset.tab === 'studio') {
        requestAnimationFrame(() => renderStageOnly());
      } else if (btn.dataset.tab === 'presets') {
        renderPresets();
      }
    });
  });

  // Cross-tab storage sync
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && !studioView.isDragging() && !unifiedPip.isDragging()) {
      if (store.applyStorageChanges(changes)) {
        renderStudioFull();
      }
    }
  });

  await reloadAll();
})();
