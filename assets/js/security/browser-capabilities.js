(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCBrowserCapabilities = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function inspect(environment) {
    const env = environment || {};
    const cryptoProvider = env.crypto;
    const navigatorObject = env.navigator;
    const secureContext = env.isSecureContext === true;
    const subtleMethods = ['importKey', 'deriveKey', 'encrypt', 'decrypt'];
    const webCrypto = Boolean(cryptoProvider && cryptoProvider.subtle &&
      typeof cryptoProvider.subtle.digest === 'function' &&
      subtleMethods.every((method) => typeof cryptoProvider.subtle[method] === 'function') &&
      typeof cryptoProvider.getRandomValues === 'function');
    const indexedDB = Boolean(env.indexedDB && typeof env.indexedDB.open === 'function');
    const webLocks = Boolean(navigatorObject && navigatorObject.locks &&
      typeof navigatorObject.locks.request === 'function');

    return Object.freeze({
      secureContext,
      webCrypto,
      indexedDB,
      webLocks,
      vaultReady: secureContext && webCrypto && indexedDB,
      ratchetCoordinationReady: webCrypto && webLocks
    });
  }

  function requireVaultSupport(environment) {
    const capabilities = inspect(environment);
    if (!capabilities.secureContext) {
      throw new Error('VIP CHAT requires HTTPS (or localhost) so the browser can safely use Web Crypto.');
    }
    if (!capabilities.webCrypto) {
      throw new Error('This browser does not provide the required Web Crypto API. Update the browser or use a supported browser.');
    }
    if (!capabilities.indexedDB) {
      throw new Error('This browser does not provide IndexedDB, which is required for encrypted local storage.');
    }
    return capabilities;
  }

  return Object.freeze({ inspect, requireVaultSupport });
});
