(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpWssTransport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_FRAME_BYTES = 1024 * 1024;
  const DEFAULT_MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
  const READY = Object.freeze({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

  function validateEndpoint(value) {
    if (typeof value !== 'string' || value.length > 2048) {
      throw new TypeError('A valid WSS relay endpoint is required.');
    }
    let url;
    try { url = new URL(value); } catch (error) {
      throw new TypeError('The relay endpoint must be a valid URL.');
    }
    if (url.protocol !== 'wss:' || !url.hostname || url.username || url.password || url.hash) {
      throw new TypeError('Only credential-free WSS relay endpoints are allowed.');
    }
    return url.toString();
  }

  function bytesOf(frame) {
    if (frame instanceof ArrayBuffer) return new Uint8Array(frame);
    if (ArrayBuffer.isView(frame)) return new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength);
    throw new TypeError('Only opaque binary protocol frames may be sent.');
  }

  function create(options) {
    const settings = options || {};
    const WebSocketImpl = settings.WebSocket || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    const endpoint = validateEndpoint(settings.endpoint);
    const onFrame = typeof settings.onFrame === 'function' ? settings.onFrame : function () {};
    const onState = typeof settings.onState === 'function' ? settings.onState : function () {};
    const maxFrameBytes = Number.isInteger(settings.maxFrameBytes)
      ? Math.min(Math.max(settings.maxFrameBytes, 1), MAX_FRAME_BYTES)
      : MAX_FRAME_BYTES;
    const connectionTimeoutMs = Number.isInteger(settings.connectionTimeoutMs)
      ? Math.min(Math.max(settings.connectionTimeoutMs, 1), 60000)
      : 15000;
    const maxBufferedBytes = Number.isInteger(settings.maxBufferedBytes)
      ? Math.min(Math.max(settings.maxBufferedBytes, 1024), 16 * 1024 * 1024)
      : DEFAULT_MAX_BUFFERED_BYTES;

    if (!WebSocketImpl) throw new Error('WebSocket is unavailable in this browser.');

    let socket = null;
    let state = 'closed';
    let generation = 0;

    function setState(next, detail) {
      state = next;
      // Observability callbacks must never break transport state transitions.
      try { onState({ state: next, detail: detail || null }); } catch (_) {}
    }

    function connect() {
      if (state === 'connecting' || state === 'open' || state === 'closing') {
        return Promise.reject(new Error('SMP transport is already connecting or open.'));
      }
      const attempt = ++generation;
      setState('connecting');
      return new Promise((resolve, reject) => {
        let settled = false;
        let timeout = null;
        let candidate;
        try {
          candidate = new WebSocketImpl(endpoint);
          socket = candidate;
          candidate.binaryType = 'arraybuffer';
          timeout = setTimeout(() => {
            if (attempt !== generation || settled) return;
            settled = true;
            setState('closing', 'connection-timeout');
            try { candidate.close(4000, 'connection-timeout'); } catch (error) {
              socket = null;
              setState('closed', 'connection-timeout');
            }
            reject(new Error('WSS connection timed out before opening.'));
          }, connectionTimeoutMs);
        } catch (error) {
          socket = null;
          setState('closed', 'construction-failed');
          reject(new Error('Could not create the WSS connection.'));
          return;
        }

        candidate.addEventListener('open', () => {
          if (attempt !== generation) return;
          if (settled || state !== 'connecting') {
            try { if (candidate.readyState < READY.CLOSING) candidate.close(4001, 'stale-connect'); } catch (_) {}
            return;
          }
          settled = true;
          clearTimeout(timeout);
          setState('open');
          resolve();
        });
        candidate.addEventListener('message', (event) => {
          if (attempt !== generation || state !== 'open') return;
          if (!(event.data instanceof ArrayBuffer) && !ArrayBuffer.isView(event.data)) {
            close(1003, 'binary-frames-required');
            return;
          }
          const frame = bytesOf(event.data);
          if (frame.byteLength < 1 || frame.byteLength > maxFrameBytes) {
            close(1009, 'frame-size-invalid');
            return;
          }
          try {
            const result = onFrame(frame.slice());
            if (result && typeof result.then === 'function') {
              result.catch(() => {
                // A late rejection from a retired socket must not tear down a newer connection.
                if (attempt === generation && state === 'open') close(1011, 'frame-handler-failed');
              });
            }
          } catch (_) { close(1011, 'frame-handler-failed'); }
        });
        candidate.addEventListener('error', () => {
          if (attempt !== generation) return;
          if (settled && state === 'open') {
            close(1011, 'socket-error');
            return;
          }
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            setState('closed', 'connection-error');
            reject(new Error('WSS connection failed.'));
          }
        });
        candidate.addEventListener('close', (event) => {
          if (attempt !== generation) return;
          socket = null;
          clearTimeout(timeout);
          setState('closed', event && event.code ? 'remote-close-' + event.code : 'remote-close');
          if (!settled) {
            settled = true;
            reject(new Error('WSS connection closed before opening.'));
          }
        });
      });
    }

    function send(frame) {
      if (!socket || state !== 'open' || socket.readyState !== READY.OPEN) {
        throw new Error('SMP transport is not connected.');
      }
      const bytes = bytesOf(frame);
      if (bytes.byteLength < 1 || bytes.byteLength > maxFrameBytes) {
        throw new RangeError('Protocol frame size is outside the permitted range.');
      }
      if (Number.isFinite(socket.bufferedAmount) && socket.bufferedAmount + bytes.byteLength > maxBufferedBytes) {
        throw new Error('SMP transport outbound buffer limit exceeded.');
      }
      // Pass a copy so callers cannot mutate bytes after the transport accepts them.
      try { socket.send(bytes.slice()); }
      catch (error) {
        close(1011, 'socket-send-failed');
        throw new Error('SMP transport could not send the binary frame.');
      }
    }

    function close(code, reason) {
      const current = socket;
      socket = null;
      if (current && current.readyState < READY.CLOSING) {
        setState('closing', reason || 'local-close');
        current.close(Number.isInteger(code) ? code : 1000, String(reason || 'client-close').slice(0, 80));
      } else {
        setState('closed', reason || 'local-close');
      }
    }

    return Object.freeze({
      connect,
      send,
      close: () => close(1000, 'client-close'),
      getState: () => state,
      endpoint
    });
  }

  return Object.freeze({ create, validateEndpoint, maxFrameBytes: MAX_FRAME_BYTES });
});
