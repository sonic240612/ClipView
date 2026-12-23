/**
 * Layer 4 — Multi-Tab Unified Document PiP & WebRTC Receiver.
 * Reuses shared DocumentPipShell & ClipViewCompositor instead of duplicating PiP UI or draw loops.
 *
 * Depends on: ClipViewConstants, ClipViewUtils, ClipViewCompositor, ClipViewPipShell.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { generateId } = global.ClipViewUtils;
  const { drawCompositeEntries } = global.ClipViewCompositor;
  const { DocumentPipShell, computePipWindowSize } = global.ClipViewPipShell;

  const MSG = C.MESSAGE_TYPES;

  class UnifiedPipController {
    /**
     * @param {Object} deps
     * @param {() => PipLayout|null} deps.getLayout
     * @param {() => CropEntry[]} deps.getEntries
     * @param {() => TabSession[]} deps.getLiveSessions
     * @param {(cropId: string, patch: Object) => void} deps.onItemDragMove
     * @param {() => void} deps.onItemDragEnd
     * @param {(active: boolean) => void} deps.onStateChange
     */
    constructor({ getLayout, getEntries, getLiveSessions, onItemDragMove, onItemDragEnd, onStateChange }) {
      this.getLayout = getLayout;
      this.getEntries = getEntries;
      this.getLiveSessions = getLiveSessions;
      this.onItemDragMove = onItemDragMove;
      this.onItemDragEnd = onItemDragEnd;
      this.onStateChange = onStateChange;

      this.shell = new DocumentPipShell();
      this.streams = new Map(); // sourceId -> { streamSessionId, pc, videoEl, mediaStream, session }

      chrome.runtime.onMessage.addListener((msg) => this._handleRtcMessage(msg));
    }

    isOpen() {
      return this.shell.isOpen();
    }

    isDragging() {
      return this.shell.isDragging();
    }

    async toggle() {
      if (this.isOpen()) {
        this.close();
      } else {
        await this.open();
      }
    }

    async open() {
      const entries = this.getEntries();
      if (entries.length === 0) {
        alert('먼저 유튜브/치지직/트위치 등에서 영상을 크롭해 주세요.');
        return;
      }

      const liveSessions = this.getLiveSessions();
      if (liveSessions.length === 0) {
        alert('샘플 배치는 미리보기 전용입니다. 실제 탭에서 영상을 크롭한 뒤 통합 PiP를 띄워주세요.');
        return;
      }

      if (!window.documentPictureInPicture) {
        alert('현재 브라우저가 Document Picture-in-Picture를 지원하지 않습니다.');
        return;
      }

      this.close();

      const layout = this.getLayout();
      const windowSize = computePipWindowSize(layout.canvasWidth, layout.canvasHeight, {
        scale: C.PIP_CONFIG.UNIFIED_SCALE,
        minW: C.PIP_CONFIG.UNIFIED_MIN_W,
        maxW: C.PIP_CONFIG.UNIFIED_MAX_W,
        minH: C.PIP_CONFIG.UNIFIED_MIN_H,
        maxH: C.PIP_CONFIG.UNIFIED_MAX_H
      });

      const hudButtons = [
        { label: '배치 이동', toggleEdit: true },
        ...liveSessions.map((sess, idx) => ({
          label: `탭${idx + 1} 소리`,
          title: sess.title || sess.url,
          onClick: (btn) => this._toggleTabMute(sess, idx, btn)
        }))
      ];

      await this.shell.open({
        title: 'ClipView 통합 멀티 PiP',
        windowSize,
        hudButtons,
        getLayout: this.getLayout,
        getEntries: this.getEntries,
        onItemDragMove: this.onItemDragMove,
        onItemDragEnd: this.onItemDragEnd,
        onRenderFrame: ({ ctx, width, height }) => {
          drawCompositeEntries({
            ctx,
            canvasWidth: width,
            canvasHeight: height,
            layout: this.getLayout(),
            entries: this.getEntries(),
            resolveVideo: (entry) => this.streams.get(entry.sourceId)?.videoEl || null
          });
        },
        onClose: () => this.close()
      });

      this.onStateChange(true);

      for (const sess of liveSessions) {
        this._connectRtcSource(sess).catch((err) => console.warn('[ClipView] RTC connect failed:', err));
      }
    }

    close() {
      if (!this.shell.isOpen() && this.streams.size === 0) return;

      for (const rec of this.streams.values()) {
        if (typeof rec.session?.tabId === 'number') {
          chrome.runtime.sendMessage({
            type: MSG.RTC_TO_SOURCE,
            targetTabId: rec.session.tabId,
            targetFrameId: rec.session.frameId || 0,
            payload: { kind: C.RTC_KINDS.CLOSE, streamSessionId: rec.streamSessionId }
          }).catch(() => {});
        }
        try {
          rec.pc.close();
        } catch {}
        if (rec.videoEl) {
          rec.videoEl.srcObject = null;
          rec.videoEl.remove();
        }
      }
      this.streams.clear();
      this.shell.close(false);
      this.onStateChange(false);
    }

    _toggleTabMute(sess, idx, btn) {
      chrome.tabs.sendMessage(
        sess.tabId,
        { type: MSG.CONTROL_VIDEO, command: C.VIDEO_COMMANDS.TOGGLE_MUTE },
        { frameId: sess.frameId || 0 }
      ).then((res) => {
        if (res?.ok) {
          btn.textContent = res.muted ? `탭${idx + 1} 음소거됨` : `탭${idx + 1} 소리`;
        }
      }).catch(() => {});
    }

    async _connectRtcSource(sess) {
      const doc = this.shell.getDocument();
      if (typeof sess.tabId !== 'number' || !doc) return;

      const streamSessionId = generateId('rtc');
      const pc = new RTCPeerConnection({ iceServers: [] });
      pc.addTransceiver('video', { direction: 'recvonly' });

      const videoEl = doc.createElement('video');
      videoEl.muted = true;
      videoEl.autoplay = true;
      videoEl.playsInline = true;
      videoEl.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
      doc.body.appendChild(videoEl);

      const streamRecord = { streamSessionId, pc, videoEl, mediaStream: null, session: sess };
      this.streams.set(sess.sourceId, streamRecord);

      pc.ontrack = (ev) => {
        const ms = ev.streams[0] || new MediaStream([ev.track]);
        streamRecord.mediaStream = ms;
        videoEl.srcObject = ms;
        videoEl.play().catch(() => {});
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          chrome.runtime.sendMessage({
            type: MSG.RTC_TO_SOURCE,
            targetTabId: sess.tabId,
            targetFrameId: sess.frameId || 0,
            payload: {
              kind: C.RTC_KINDS.ICE,
              streamSessionId,
              candidate: ev.candidate.toJSON()
            }
          }).catch(() => {});
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await chrome.runtime.sendMessage({
        type: MSG.RTC_TO_SOURCE,
        targetTabId: sess.tabId,
        targetFrameId: sess.frameId || 0,
        payload: {
          kind: C.RTC_KINDS.OFFER,
          streamSessionId,
          sdp: pc.localDescription.toJSON()
        }
      });
    }

    _handleRtcMessage(msg) {
      if (!msg || msg.type !== MSG.RTC_FROM_SOURCE || !this.isOpen()) return false;
      const payload = msg.payload;
      if (!payload) return false;

      for (const rec of this.streams.values()) {
        if (rec.streamSessionId !== payload.streamSessionId) continue;
        if (payload.kind === C.RTC_KINDS.ANSWER && payload.sdp) {
          rec.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).catch(() => {});
        } else if (payload.kind === C.RTC_KINDS.ICE && payload.candidate) {
          rec.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
        }
      }
      return false;
    }
  }

  global.ClipViewUnifiedPip = {
    UnifiedPipController
  };
})(window);
