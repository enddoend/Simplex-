# SQLCipher OPFS SyncAccessHandle Pool adapter

**Status:** adapter prototype; SQLCipher WASM build and browser encryption fixture still unverified  \
**Branch:** `feature/sqlcipher-wasm-engine-build-20261216`  \
**Build PR:** #37

## Decision

The default browser persistence candidate is changing from WasmFS/OPFS to SQLCipher's upstream OPFS SyncAccessHandle Pool VFS (`opfs-sahpool`), subject to a real browser build and test.

The pinned SQLCipher v4.22.0 source (`9c847bda1c2a24f1fdec634399529253163766fc`) contains `ext/wasm/api/sqlite3-vfs-opfs-sahpool.c-pp.js`. It exposes `sqlite3.installOpfsSAHPoolVfs()`, a VFS backed by a fixed pool of OPFS `FileSystemSyncAccessHandle` objects. It does not require SharedArrayBuffer or COOP/COEP response headers and its source comments describe possible Safari 16.4+ support. The API still requires the SyncAccessHandle API and must be initialized in a worker.

This is a better deployment fit than WasmFS for a WordPress plugin because it avoids requiring site-wide cross-origin isolation headers. It is not a concurrency solution: the VFS keeps a fixed pool of handles open and does not provide library-level multi-tab concurrency. The application must hold a cross-tab exclusive Web Lock for the entire VFS lifetime.

## Important upstream constraints

- The upstream SAH Pool requires `FileSystemSyncAccessHandle` and checks that `close()` is synchronous.
- The VFS has no library-level concurrency support. A second tab/engine using the same OPFS directory can fail to acquire the pool handles.
- The VFS uses opaque OPFS filenames and stores the client path in a metadata header. Database bytes are read through `exportFile()`, not by looking for the SQLite filename at the OPFS root.
- `removeVfs()` is destructive: it unregisters the VFS and recursively removes its storage directory. It must not be used for ordinary logout/shutdown.
- SQLCipher v4.22.0 already exposes `pauseVfs()` / `unpauseVfs()` on its pool utility. The patch in `tools/patch-sqlcipher-opfs-sahpool-shutdown.cjs` adds a small `shutdown()` alias that calls `pauseVfs()` and confirms success. Upstream `pauseVfs()` refuses to pause while SQLite files remain open, unregisters the VFS, releases SyncAccessHandles, and leaves persistent OPFS files intact. The patch does not call `removeVfs()` and does not delete the pool directory.
- The VFS and patch are based on the pinned SQLCipher v4.22.0 source tree. The patch fails closed if its utility-method anchor changes.

## Adapter contract

`PFCCSimplexSqlCipherOpfsSahPoolAdapter.create({scope,sqlite3,lockProvider})` requires:

- Dedicated worker scope; window contexts are rejected.
- Worker OPFS `navigator.storage.getDirectory()`.
- `FileSystemFileHandle.prototype.createSyncAccessHandle()`.
- SQLCipher's SQLite WASM JS API with `installOpfsSAHPoolVfs()`.
- A Web Locks provider with `acquire(resource)`, which holds an exclusive lease until explicitly released.
- The patched SAH Pool utility's non-destructive `shutdown()` method.

The adapter uses one fixed VFS name and directory. It validates fixture filenames against the exact allowlist `/pfcc-simplex-fixtures/fixture-<32 lowercase hex>.db`, opens the database through the SAH Pool's `OpfsSAHPoolDb`, applies the 32-byte raw key as the first SQL statement, and requires a non-empty `PRAGMA cipher_version`.

It exposes the fixture verifier's required methods:

- `createDatabase({filename,keyBytes,keyMustBeAppliedBeforeSql:true})`
- `openDatabase({filename,keyBytes,keyMustBeAppliedBeforeSql:true})`
- `readPersistedFiles(filename)`
- `cleanup(filename)`
- `close()`

Persisted bytes are obtained from the VFS pool's `getFileNames()` and `exportFile()` APIs. Cleanup is restricted to the main database and its WAL, journal, and SHM sidecars. The adapter closes all open DB handles, calls the non-destructive VFS `shutdown()`, and only then releases the cross-tab Web Lock lease.

## Why the lifetime lease matters

An operation-scoped lock is insufficient. The SAH Pool opens and holds its OPFS handles at VFS initialization, so a second tab can be blocked even while no SQL statement is running. The new `acquire()` API on the Web Locks provider holds a lock until `lease.release()` is called. The adapter releases it only after all database handles are closed and the VFS confirms non-destructive shutdown.

If VFS shutdown cannot be confirmed, the adapter deliberately retains the lock lease. This can make the worker unavailable until it is terminated, but avoids allowing another tab to race a VFS that may still own OPFS handles.

## Test coverage added

- Lifetime Web Lock lease remains held until explicit release.
- SAH Pool initialization happens only after acquiring the lease.
- Key pragma is the first SQL statement after OO1 database construction.
- `cipher_version` must be present.
- Filename and raw key validation.
- File export and allowlisted cleanup.
- Cleanup is rejected while the database is open.
- Window context and accessor-backed installer rejection.
- Lock lease is not released when a non-destructive VFS shutdown method is absent.
- Source patch is deterministic, idempotent, and fails on unexpected upstream layout.

These tests use mocked SQLite/OPFS/lock capabilities. They do not prove SQLCipher encryption, browser OPFS persistence, wrong-key rejection, worker restart recovery, or native interoperability.

## Remaining build and release gates

1. Build the SQLCipher v4.22.0 `ext/wasm` module with SQLCipher codec/OpenSSL flags and the official SQLite WASM JS API.
2. Include the OPFS SAH Pool source and apply the non-destructive `pauseVfs()` alias patch to the exact pinned source.
3. Verify the emitted module exposes the SQLCipher `cipher_version` pragma and the SAH Pool VFS.
4. Run the encrypted-fixture verifier in a real dedicated browser worker.
5. Verify wrong-key rejection, correct-key reopen, persisted bytes without the plaintext marker, and shutdown/reopen after a worker restart.
6. Test current Chrome, Firefox, and Safari/iOS versions, including the exact SyncAccessHandle API semantics.
7. Test two tabs: only one may own the pool; the second must fail closed or wait/retry without corrupting data.
8. Validate SQLCipher native-to-WASM fixture compatibility with matching SQLCipher format parameters.
9. Keep `productionReady: false` until all gates pass.

## Source references

- SQLCipher v4.22.0 SAH Pool VFS: https://github.com/sqlcipher/sqlcipher/blob/9c847bda1c2a24f1fdec634399529253163766fc/ext/wasm/api/sqlite3-vfs-opfs-sahpool.c-pp.js
- SQLCipher v4.22.0 WASM API makefile: https://github.com/sqlcipher/sqlcipher/blob/9c847bda1c2a24f1fdec634399529253163766fc/ext/wasm/GNUmakefile
- SQLite OPFS persistence options: https://sqlite.org/wasm/doc/tip/persistence.md
- SQLCipher WASM build recipe (pinned reference): https://github.com/7mind/sqlcipher-wasm/tree/ecb5b2d977b302ba7a94bd0bd0868433a2fdb627
