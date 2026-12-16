# SQLCipher WASMFS OPFS mount bridge

**Status:** integration prototype; not production-ready  
**Date:** 2026-12-16

## Purpose

This change introduces a small C bridge that mounts Emscripten WasmFS' OPFS backend at `/pfcc-simplex`, plus a JavaScript worker-side admission wrapper.

The proposed path is:

`SQLCipher POSIX file I/O → Emscripten WasmFS → OPFS backend → browser OPFS`

This differs from the existing SQLCipher fixture adapter, which expects SQLite's OO1 `OpfsDb` interface. The WASMFS approach is a separate runtime profile and must not be passed into that OO1 adapter.

## C bridge

`assets/js/storage/smp-sqlcipher-wasmfs-opfs-mount.c` exports `pfcc_sqlcipher_opfs_mount()`.

It:
- rejects the browser main thread;
- creates an OPFS backend with `wasmfs_create_opfs_backend()`;
- mounts it at `/pfcc-simplex`;
- makes repeated successful calls idempotent;
- fails closed after a failed mount attempt.

The C bridge is not a SQLite VFS and does not encrypt data. SQLCipher must be compiled with the codec and a supported cryptographic provider, and the database must be opened with its key before any other database operation.

## Emscripten build integration to validate

For the browser ESM link, the candidate build must:
1. Compile the bridge with the same pinned Emscripten SDK as SQLCipher.
2. Link the bridge object and SQLCipher object with `-sWASMFS`.
3. Export `_pfcc_sqlcipher_opfs_mount` alongside the existing SQLCipher C API exports.
4. Run the resulting ESM module only inside a dedicated browser worker.
5. Mount OPFS before opening `/pfcc-simplex/<database>.db`.

The Emscripten SDK exposes `wasmfs_create_opfs_backend()` and `wasmfs_create_directory()` in `emscripten/wasmfs.h`. Its OPFS backend implementation contains distinct pthread and non-pthread paths. The actual SDK pinned by the candidate build must be checked for the required behavior; this document does not assume that a newer SDK's source exactly matches the pinned SDK.

Do not add `-pthread`, Asyncify, or JSPI by guesswork. The dedicated-worker path must first be built and tested with the exact pinned SDK. If it requires pthreads, the WordPress delivery architecture must account for COOP/COEP headers and their effect on the host site before proceeding.

## JavaScript admission wrapper

`assets/js/storage/smp-sqlcipher-wasmfs-opfs-mount.js` checks:
- a worker context (no `document`);
- availability of `navigator.storage.getDirectory`;
- an own data-valued `_pfcc_sqlcipher_opfs_mount` export;
- a successful integer zero return code;
- idempotent repeat calls and terminal failure behavior.

This is a local contract check only. It cannot prove that the Emscripten module was compiled with WasmFS, that its OPFS backend is functional, or that files are encrypted.

## Required integration proof

The following must be completed against a real browser build before admission:
1. Build the pinned SQLCipher/OpenSSL/Emscripten inputs and record every source revision and artifact digest.
2. Run the module in a dedicated worker and mount the backend.
3. Create a database under `/pfcc-simplex`, set a random 32-byte SQLCipher key as the first SQL operation, write a random marker, close and flush.
4. Inspect the actual OPFS main database and all SQLite sidecars; the marker must not appear in plaintext.
5. Terminate and recreate the worker, reopen with the wrong key and require a read failure, then reopen with the correct key and verify the marker.
6. Repeat with native SQLCipher fixtures to confirm format interoperability.
7. Test quota exhaustion, interrupted writes, browser restart, concurrent tabs, and cleanup.

The current Node tests use mocked worker scopes and mocked Emscripten exports. They validate the wrapper's fail-closed behavior only.

## Known integration gap

The existing SQLCipher OPFS fixture runner is based on SQLite OO1 `OpfsDb`. This bridge instead uses the Emscripten POSIX filesystem path. A separate fixture adapter must be written to call the SQLCipher C API against this mounted path, or the SQLCipher wrapper must expose a compatible database handle. Do not fake an OO1 `OpfsDb` object around a different backend.

## Security boundary

- No production encryption claim is made by this bridge.
- The SQLCipher runtime and cryptographic provider remain externally built and not yet browser-verified.
- The current fixture runner's `productionReady` flag remains false.
- No fallback to MEMFS, IDBFS, or plaintext SQLite is permitted if OPFS initialization fails.
