/**
 * Layer 4 — Saved Site Presets View.
 * Depends on: ClipViewUtils.
 */
(function (global) {
  'use strict';

  const { escapeHtml } = global.ClipViewUtils;

  class PresetsView {
    constructor(callbacks) {
      this.callbacks = callbacks;
      this.presetsList = document.getElementById('presetsList');
    }

    render(presets) {
      if (!presets || presets.length === 0) {
        this.presetsList.innerHTML =
          '<div class="empty-state">저장된 사이트 프리셋이 없습니다. 팝업이나 스튜디오에서 현재 크롭을 저장해 보세요.</div>';
        return;
      }

      this.presetsList.innerHTML = '';
      for (const p of presets) {
        const row = document.createElement('div');
        row.className = 'preset-row';
        row.innerHTML = `
          <div class="preset-meta">
            <strong>${escapeHtml(p.title || p.key)}</strong>
            <span>${escapeHtml(p.key)} · 크롭 ${(p.crops || []).length}개</span>
          </div>
          <div class="preset-actions">
            <button class="btn-xs" data-load>스튜디오로 불러오기</button>
            <button class="btn-xs danger" data-del>삭제</button>
          </div>
        `;

        row.querySelector('[data-load]').addEventListener('click', () => {
          this.callbacks.onLoadPreset(p);
        });

        row.querySelector('[data-del]').addEventListener('click', () => {
          this.callbacks.onDeletePreset(p.key);
        });

        this.presetsList.appendChild(row);
      }
    }
  }

  global.ClipViewPresetsView = {
    PresetsView
  };
})(window);
