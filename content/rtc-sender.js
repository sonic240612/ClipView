/**
 * Layer 3 — Local WebRTC Video Stream Sender for Cross-Tab Unified PiP.
 * High-level controller injects video resolution & signaling transport callbacks.
 *
 * Depends on: ClipViewConstants, ClipViewUtils.
 */
(function (global) {
  'use strict';

  const C = global.ClipViewConstants;
  const { tryCaptureVideoStream } = global.ClipViewUtils;

  function captureVideoStreamWithFallback(video) {
    const directStream = tryCaptureVideoStream(video);
    if (directStream) {
      return { stream: directStream, fallbackTimer: null, fallbackCanvas: null };
    }

    // Fallback: draw video to an offscreen canvas and captureStream
    const vw = video.videoWidth || C.VIDEO_DEFAULTS.RTC_FALLBACK_WIDTH;
    const vh = video.videoHeight || C.VIDEO_DEFAULTS.RTC_FALLBACK_HEIGHT;
    const scale = Math.min(1, C.RTC_CONFIG.MAX_DIMENSION / Math.max(vw, vh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(C.CANVAS_LIMITS.MIN_CANVAS_DIM, Math.round(vw * scale));
    canvas.height = Math.max(C.CANVAS_LIMITS.MIN_CANVAS_DIM, Math.round(vh * scale));
    const ctx = canvas.getContext('2d', { alpha: false });

    const draw = () => {
      if (video.readyState >= C.VIDEO_DEFAULTS.MIN_READY_STATE) {
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        } catch {}
      }
    };
    draw();
    const fallbackTimer = setInterval(draw, C.RTC_CONFIG.FALLBACK_INTERVAL_MS);
    const stream = canvas.captureStream(C.RTC_CONFIG.FALLBACK_FPS);
    return { stream, fallbackTimer, fallbackCanvas: canvas };
  }

  class RtcStreamSender {
    /**
     * @param {Object} deps
     * @param {() => HTMLVideoElement|null} deps.getVideo
     * @param {() => string|null} deps.getSourceId
     * @param {(payload: Object) => Promise<any>} deps.sendToViewer
     */
    constructor({ getVideo, getSourceId, sendToViewer }) {
      this.getVideo = getVideo;
      this.getSourceId = getSourceId;
      this.sendToViewer = sendToViewer;
      this.peers = new Map(); // streamSessionId -> { pc, fallbackTimer, fallbackCanvas, stream }
    }

    async handleSignal(payload) {
      if (!payload || !payload.streamSessionId) return;
      const { kind, streamSessionId } = payload;

      if (kind === C.RTC_KINDS.CLOSE) {
        this.closePeer(streamSessionId);
        return;
      }

      if (kind === C.RTC_KINDS.OFFER) {
        await this._handleOffer(streamSessionId, payload.sdp);
      } else if (kind === C.RTC_KINDS.ICE) {
        const entry = this.peers.get(streamSessionId);
        if (entry && payload.candidate) {
          try {
            await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {}
        }
      }
    }

    async _handleOffer(streamSessionId, remoteSdp) {
      this.closePeer(streamSessionId);
      const video = this.getVideo();
      if (!video) return;

      const { stream, fallbackTimer, fallbackCanvas } = captureVideoStreamWithFallback(video);
      const pc = new RTCPeerConnection({ iceServers: [] });
      this.peers.set(streamSessionId, { pc, fallbackTimer, fallbackCanvas, stream });

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        if ('contentHint' in videoTrack) {
          videoTrack.contentHint = 'motion';
        }
        const sender = pc.addTrack(videoTrack, stream);
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = C.RTC_CONFIG.MAX_BITRATE_BPS;
          params.degradationPreference = 'maintain-resolution';
          await sender.setParameters(params);
        } catch {}
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          this.sendToViewer({
            kind: C.RTC_KINDS.ICE,
            streamSessionId,
            sourceId: this.getSourceId(),
            candidate: e.candidate.toJSON()
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.closePeer(streamSessionId);
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(remoteSdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      this.sendToViewer({
        kind: C.RTC_KINDS.ANSWER,
        streamSessionId,
        sourceId: this.getSourceId(),
        sdp: pc.localDescription.toJSON()
      });
    }

    closePeer(streamSessionId) {
      const entry = this.peers.get(streamSessionId);
      if (!entry) return;
      if (entry.fallbackTimer) clearInterval(entry.fallbackTimer);
      if (entry.stream) {
        entry.stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
      }
      try {
        entry.pc.close();
      } catch {}
      this.peers.delete(streamSessionId);
    }

    closeAll() {
      for (const sid of Array.from(this.peers.keys())) {
        this.closePeer(sid);
      }
    }
  }

  global.ClipViewRtcSender = {
    RtcStreamSender
  };
})(window);
