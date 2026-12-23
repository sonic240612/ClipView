/**
 * Layer 3 — Video Discovery & Interactive Picker Overlay.
 * Depends on: ClipViewConstants.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;

  function collectVideos(root = document, result = []) {
    const videos = root.querySelectorAll('video');
    for (const v of videos) {
      if (v.dataset && v.dataset.clipviewInternal === 'true') continue;
      result.push(v);
    }
    const allEls = root.querySelectorAll('*');
    for (const el of allEls) {
      if (el.shadowRoot) {
        collectVideos(el.shadowRoot, result);
      }
    }
    return result;
  }

  function isVisibleVideo(video) {
    const rect = video.getBoundingClientRect();
    const minPx = C.PICKER_CONFIG.MIN_VIDEO_PX;
    if (rect.width < minPx || rect.height < minPx) return false;
    const style = window.getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (!video.classList.contains('clipview-source-hidden')) {
      if (parseFloat(style.opacity) === 0) return false;
      let p = video.parentElement;
      for (let i = 0; i < C.PICKER_CONFIG.MAX_OPACITY_ANCESTORS && p; i++) {
        if (parseFloat(window.getComputedStyle(p).opacity) === 0) return false;
        p = p.parentElement;
      }
    }
    if (rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) {
      return false;
    }
    return true;
  }

  function findVideoAtPoint(clientX, clientY) {
    const videos = collectVideos().filter(isVisibleVideo);
    const matches = [];
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        matches.push({ video: v, rect: r, area: r.width * r.height });
      }
    }
    if (matches.length === 0) return null;
    // Prefer playing video, then smallest containing area
    matches.sort((a, b) => {
      const aPlaying = !a.video.paused && !a.video.ended ? 0 : 1;
      const bPlaying = !b.video.paused && !b.video.ended ? 0 : 1;
      if (aPlaying !== bPlaying) return aPlaying - bPlaying;
      return a.area - b.area;
    });
    return matches[0].video;
  }

  class VideoPicker {
    constructor() {
      this.active = false;
      this.overlay = null;
      this.highlight = null;
      this.badge = null;
      this.hoveredVideo = null;
      this.onSelect = null;
      this.onCancel = null;

      this._onMouseMove = this._onMouseMove.bind(this);
      this._onClick = this._onClick.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onContextMenu = this._onContextMenu.bind(this);
      this._onScrollOrResize = this._onScrollOrResize.bind(this);
    }

    start({ onSelect, onCancel }) {
      if (this.active) this.stop(false);

      this.active = true;
      this.onSelect = onSelect;
      this.onCancel = onCancel;
      this.hoveredVideo = null;

      const overlay = document.createElement('div');
      overlay.className = 'clipview-picker-overlay';

      const hud = document.createElement('div');
      hud.className = 'clipview-picker-hud';
      const videoCount = collectVideos().filter(isVisibleVideo).length;
      hud.innerHTML = `
        <span class="clipview-dot"></span>
        <span>크롭할 영상을 클릭하세요</span>
        <span class="clipview-hud-sub">감지된 영상 ${videoCount}개 · ESC 또는 우클릭 취소</span>
      `;

      const highlight = document.createElement('div');
      highlight.className = 'clipview-picker-highlight';
      highlight.style.display = 'none';

      const badge = document.createElement('div');
      badge.className = 'clipview-picker-badge';
      highlight.appendChild(badge);

      overlay.appendChild(hud);
      overlay.appendChild(highlight);
      document.documentElement.appendChild(overlay);

      this.overlay = overlay;
      this.highlight = highlight;
      this.badge = badge;

      overlay.addEventListener('mousemove', this._onMouseMove, true);
      overlay.addEventListener('click', this._onClick, true);
      overlay.addEventListener('contextmenu', this._onContextMenu, true);
      window.addEventListener('keydown', this._onKeyDown, true);
      window.addEventListener('scroll', this._onScrollOrResize, true);
      window.addEventListener('resize', this._onScrollOrResize, true);
    }

    stop(notifyCancel = false) {
      if (!this.active) return;
      this.active = false;

      if (this.overlay) {
        this.overlay.removeEventListener('mousemove', this._onMouseMove, true);
        this.overlay.removeEventListener('click', this._onClick, true);
        this.overlay.removeEventListener('contextmenu', this._onContextMenu, true);
        this.overlay.remove();
      }
      window.removeEventListener('keydown', this._onKeyDown, true);
      window.removeEventListener('scroll', this._onScrollOrResize, true);
      window.removeEventListener('resize', this._onScrollOrResize, true);

      this.overlay = null;
      this.highlight = null;
      this.badge = null;
      this.hoveredVideo = null;

      if (notifyCancel && typeof this.onCancel === 'function') {
        this.onCancel();
      }
    }

    _updateHighlight(video) {
      if (!this.highlight) return;
      if (!video) {
        this.highlight.style.display = 'none';
        return;
      }
      const r = video.getBoundingClientRect();
      this.highlight.style.display = 'block';
      this.highlight.style.left = `${r.left}px`;
      this.highlight.style.top = `${r.top}px`;
      this.highlight.style.width = `${r.width}px`;
      this.highlight.style.height = `${r.height}px`;

      const vw = video.videoWidth || Math.round(r.width);
      const vh = video.videoHeight || Math.round(r.height);
      const status = !video.paused && !video.ended ? '재생 중' : '일시정지';
      this.badge.textContent = `${vw}×${vh} · ${status} · 클릭하여 크롭`;
    }

    _onMouseMove(e) {
      const v = findVideoAtPoint(e.clientX, e.clientY);
      this.hoveredVideo = v;
      this._updateHighlight(v);
    }

    _onScrollOrResize() {
      if (this.hoveredVideo) {
        this._updateHighlight(this.hoveredVideo);
      }
    }

    _onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      const v = findVideoAtPoint(e.clientX, e.clientY);
      if (!v) return;
      const selectCb = this.onSelect;
      this.stop(false);
      if (typeof selectCb === 'function') {
        selectCb(v);
      }
    }

    _onContextMenu(e) {
      e.preventDefault();
      e.stopPropagation();
      this.stop(true);
    }

    _onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.stop(true);
      }
    }
  }

  global.ClipViewPicker = {
    VideoPicker,
    collectVideos,
    isVisibleVideo
  };
})(window);
