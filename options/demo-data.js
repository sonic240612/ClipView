/**
 * Layer 4 — Pure Demo Data for Multi-Tab Studio Preview.
 * Depends on: ClipViewConstants, ClipViewUtils.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { generateId } = global.ClipViewUtils;

  const DEMO_TAB_TEMPLATES = Object.freeze([
    {
      sourceId: 'demo_1',
      url: 'demo://tab1',
      title: '탭 1 · 치지직 방송 A',
      videoWidth: C.VIDEO_DEFAULTS.WIDTH,
      videoHeight: C.VIDEO_DEFAULTS.HEIGHT,
      crops: [
        { label: '게임 메인', x: 0.04, y: 0.08, w: 0.65, h: 0.82, shape: C.CROP_SHAPES.RECT },
        { label: '스트리머 A 캠', x: 0.72, y: 0.08, w: 0.24, h: 0.36, shape: C.CROP_SHAPES.ROUNDED }
      ]
    },
    {
      sourceId: 'demo_2',
      url: 'demo://tab2',
      title: '탭 2 · 유튜브 방송 B',
      videoWidth: C.VIDEO_DEFAULTS.WIDTH,
      videoHeight: C.VIDEO_DEFAULTS.HEIGHT,
      crops: [
        { label: '스트리머 B (다른 탭)', x: 0.15, y: 0.12, w: 0.60, h: 0.75, shape: C.CROP_SHAPES.ROUNDED }
      ]
    }
  ]);

  function createDemoSessions() {
    const now = Date.now();
    const sessions = {};
    let firstCropId = null;

    DEMO_TAB_TEMPLATES.forEach((tpl, idx) => {
      const crops = tpl.crops.map((c) => {
        const id = generateId('crop');
        if (!firstCropId) firstCropId = id;
        return { id, ...c, sourceId: tpl.sourceId };
      });
      sessions[tpl.sourceId] = {
        sourceId: tpl.sourceId,
        tabId: null,
        url: tpl.url,
        title: tpl.title,
        videoWidth: tpl.videoWidth,
        videoHeight: tpl.videoHeight,
        createdAt: now + idx,
        crops
      };
    });

    return { tabSessions: sessions, firstCropId };
  }

  global.ClipViewDemoData = {
    DEMO_TAB_TEMPLATES,
    createDemoSessions
  };
})(window);
