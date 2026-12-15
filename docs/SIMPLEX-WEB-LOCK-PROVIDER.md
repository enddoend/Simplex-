# SimpleX Agent browser Web Locks provider

`PFCCSimplexWebLockProvider` implements the asynchronous `withLock(name,
operation)` contract required by the Agent vault bridge. It uses the browser
Web Locks API in exclusive mode and requests immediate acquisition
(`ifAvailable: true`). If another tab owns the resource, the operation is not
run and the provider rejects so the caller can retry.

Resource names are validated and SHA-256 hashed before being passed to Web
Locks. This avoids placing raw contact or namespace identifiers in browser
lock diagnostics. The provider captures the validated Web Locks request
function and Web Crypto digest capability at construction, preventing later
replacement through mutation of the original objects.

## Usage

```js
const lockProvider = PFCCSimplexWebLockProvider.create();
const bridge = await PFCCSimplexAgentVaultBridge.createFromVaultStore({
  vaultStore,
  passphrase,
  withLock: lockProvider.withLock
});
```

The provider fails closed when Web Locks, Web Crypto, or TextEncoder are not
available. It does not use BroadcastChannel as a substitute for mutual
exclusion, and it does not claim to coordinate across devices, browser
profiles, or origins. Browser Web Locks only coordinate compatible same-origin
contexts within the browser's lock manager.

The provider does not implement an Agent storage backend, cryptography,
SQLite VFS, SMP transport, or SimpleX protocol interoperability. The caller
must still close the vault bridge when the identity is locked or the user
session ends.
