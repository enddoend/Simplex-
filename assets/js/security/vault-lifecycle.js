(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCVaultLifecycle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CHANNEL_PREFIX = 'pfcc-vault-lock:v1:';

  function create(options) {
    const settings = options || {};
    const doc = settings.document || (typeof document !== 'undefined' ? document : null);
    const win = settings.window || (typeof window !== 'undefined' ? window : null);
    const idleMs = Number.isFinite(settings.idleMs) ? Math.max(1000, settings.idleMs) : 5 * 60 * 1000;
    const setTimer = settings.setTimeout || setTimeout;
    const clearTimer = settings.clearTimeout || clearTimeout;
    const onLock = typeof settings.onLock === 'function' ? settings.onLock : function () {};
    const accountId = String(settings.accountId || '');
    const channelFactory = settings.channelFactory || (typeof BroadcastChannel !== 'undefined'
      ? (name) => new BroadcastChannel(name)
      : null);

    if (!doc || !win) throw new Error('A document and window are required for vault lifecycle controls.');
    if (!/^[1-9][0-9]{0,14}$/.test(accountId)) throw new TypeError('A valid account ID is required.');

    let timer = null;
    let channel = null;
    let started = false;
    let locked = true;
    let destroyed = false;

    function clearIdleTimer() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    }

    function notifyLock(reason, broadcast) {
      if (locked || destroyed) return false;
      locked = true;
      clearIdleTimer();
      try { onLock(reason); } finally {
        if (broadcast && channel) {
          try {
            channel.postMessage({ type: 'lock', version: 1, accountId, reason: String(reason || 'locked') });
          } catch (error) { /* Locking locally must not depend on cross-tab messaging. */ }
        }
      }
      return true;
    }

    function scheduleIdleLock() {
      clearIdleTimer();
      if (!started || locked || destroyed || doc.visibilityState === 'hidden') return;
      timer = setTimer(() => notifyLock('idle-timeout', true), idleMs);
    }

    function onActivity() {
      if (locked || destroyed) return;
      if (doc.visibilityState === 'hidden') notifyLock('page-hidden', true);
      else scheduleIdleLock();
    }

    function onVisibility() {
      if (doc.visibilityState === 'hidden') notifyLock('page-hidden', true);
      else onActivity();
    }

    function onPageHide() {
      notifyLock('pagehide', true);
    }

    function onMessage(event) {
      const data = event && event.data;
      if (!data || data.type !== 'lock' || data.version !== 1 || data.accountId !== accountId) return;
      notifyLock('another-tab-locked', false);
    }

    function start() {
      if (destroyed) throw new Error('Vault lifecycle controller is destroyed.');
      if (started) return api;
      started = true;
      ['pointerdown', 'keydown', 'touchstart', 'mousemove'].forEach((name) => win.addEventListener(name, onActivity, { passive: true }));
      doc.addEventListener('visibilitychange', onVisibility);
      win.addEventListener('pagehide', onPageHide);
      if (channelFactory) {
        try {
          channel = channelFactory(CHANNEL_PREFIX + accountId);
          if (channel) channel.addEventListener('message', onMessage);
        } catch (error) { channel = null; }
      }
      return api;
    }

    function unlock() {
      if (destroyed) throw new Error('Vault lifecycle controller is destroyed.');
      locked = false;
      if (doc.visibilityState === 'hidden') {
        notifyLock('page-hidden', true);
        return api;
      }
      scheduleIdleLock();
      return api;
    }

    function lock(reason) {
      return notifyLock(reason || 'manual', true);
    }

    function destroy() {
      if (destroyed) return;
      notifyLock('controller-destroyed', true);
      destroyed = true;
      clearIdleTimer();
      ['pointerdown', 'keydown', 'touchstart', 'mousemove'].forEach((name) => win.removeEventListener(name, onActivity));
      doc.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener('pagehide', onPageHide);
      if (channel) {
        channel.removeEventListener('message', onMessage);
        channel.close();
        channel = null;
      }
      started = false;
    }

    const api = Object.freeze({
      start,
      unlock,
      lock,
      destroy,
      isLocked: () => locked
    });
    return api;
  }

  return Object.freeze({ create, channelPrefix: CHANNEL_PREFIX });
});
