# SQLCipher OPFS SAH Pool capability admission

**Status:** preflight gate; capability presence only  
**Contract:** `pfcc-sqlcipher-sahpool-admission-v1`

## Purpose

This gate provides one fail-closed preflight before creating the SQLCipher OPFS SyncAccessHandle Pool adapter. It reports all missing browser/runtime capabilities in one immutable result so the application can explain why local encrypted storage cannot start.

It deliberately does not open OPFS, acquire a Web Lock, install the VFS, execute SQL, or inspect encryption state.

## Required inputs

All dependencies are injected explicitly:

- Dedicated worker scope (a scope exposing `document` is rejected).
- Explicit `secureContext: true` assertion from the bootstrap layer.
- Web Crypto provider with `subtle.digest`.
- OPFS storage provider with `getDirectory`.
- `FileSystemFileHandle` constructor whose prototype exposes `createSyncAccessHandle`.
- Web Locks provider exposing the lifetime `acquire(resource)` lease.
- SQLCipher SQLite WASM API with an own data-valued `installOpfsSAHPoolVfs` function.

Capability methods are inspected through property descriptors. Accessor-backed methods are rejected without invoking their getters.

## Example

```js
const report = PFCCSimplexSqlCipherSahPoolAdmission.inspect({
  scope: workerScope,
  secureContext: workerSecureContext,
  crypto: webCrypto,
  storage: workerNavigatorStorage,
  FileSystemFileHandle,
  lockProvider: PFCCSimplexWebLockProvider.create({ locks, crypto: webCrypto }),
  sqlite3
});

if (!report.admitted) {
  throw new Error('Encrypted storage unavailable: ' + report.failures.join(', '));
}
```

The bootstrap must supply the actual worker's capability references. Do not pass window APIs into a worker adapter.

## Failure codes

- `dedicated-worker-only`
- `secure-context-required`
- `web-crypto-unavailable`
- `opfs-unavailable`
- `opfs-sync-access-handle-unavailable`
- `web-locks-lifetime-lease-unavailable`
- `sqlcipher-sahpool-installer-unavailable`

## Security boundary

An admitted result means only that the injected API surface appears present. It does not prove that the browser can successfully acquire a SyncAccessHandle, that the VFS initializes, that SQLCipher is compiled into the WASM artifact, or that a database is encrypted. Those require runtime initialization and the encrypted-fixture verifier in a real browser.

The result always carries:

- `assurance: capability-presence-only-not-runtime-or-cryptographic-verification`
- `productionReady: false`

The gate must not be treated as a substitute for worker startup, lifetime Web Lock acquisition, the SQLCipher `cipher_version` check, wrong-key rejection, correct-key reopen, persisted-byte inspection, or browser interoperability testing.

## Missing-input behavior

Only the worker scope is structurally mandatory to call `inspect`. Other capability inputs are optional from the preflight's perspective: an omitted, accessor-backed, or invalid capability is reported as its corresponding failure code instead of aborting the inspection at the first missing field. This lets the UI present a complete remediation list.

The secure-context assertion is also mandatory for admission. Omitting it is equivalent to `secureContext: false`; it is never inferred from a URL or guessed by the gate.
