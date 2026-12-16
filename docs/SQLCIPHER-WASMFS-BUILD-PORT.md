# SQLCipher WasmFS build-port findings

**Status:** pinned-source analysis; no WasmFS binary built  \
**Date:** 2026-12-16  \
**Target:** PR #30, SQLCipher v4.9.0 / Emscripten 4.0.12

## Executive result

The pinned `7mind/sqlcipher-wasm` commit is a useful SQLCipher build recipe, but its current browser build is **not** a WasmFS/OPFS build. Its `build-wasm.sh` compiles SQLCipher with OpenSSL, exports the low-level C API used by our adapter, and emits a browser ESM module using the ordinary Emscripten filesystem. The README explicitly describes the current database paths as virtual filesystem paths and the build as MEMFS-backed.

The PR #30 C API adapter therefore has a compatible *symbol-level target*, but there is not yet a compatible runtime artifact. Adding `-sWASMFS=1` alone is not a sufficient, verified port.

## Exact pinned inputs inspected

From `7mind/sqlcipher-wasm` commit `ecb5b2d977b302ba7a94bd0bd0868433a2fdb627`:

- SQLCipher source: v4.9.0, pinned by the upstream Nix flake with a fixed source hash.
- Emscripten: 4.0.12 in the default development shell.
- OpenSSL: 3.3.2.
- The upstream browser build exports `_malloc`, `_free`, `_sqlite3_open`, `_sqlite3_close`, `_sqlite3_exec`, `_sqlite3_prepare_v2`, `_sqlite3_step`, `_sqlite3_finalize`, `_sqlite3_column_text`, `_sqlite3_column_bytes`, and `_sqlite3_errmsg`, plus the Emscripten runtime helpers used by PR #30.
- The upstream build does **not** export `_pfcc_sqlcipher_opfs_mount`, include our C mount bridge, or enable WasmFS.
- The upstream OpenSSL build is configured with `no-threads`; that setting must be reviewed before selecting a pthread-enabled runtime.

These observations are from the pinned source scripts and flake, not from a newly produced binary.

## Emscripten 4.0.12 OPFS behavior that affects this adapter

The exact Emscripten 4.0.12 implementation was inspected at the tag, specifically:

- `system/lib/wasmfs/backends/opfs_backend.cpp`
- `src/lib/libwasmfs_opfs.js`
- `system/include/emscripten/wasmfs.h`

The OPFS backend has two materially different execution paths:

| Build mode | OPFS file access implementation | Consequence for this adapter |
|---|---|---|
| `PTHREADS` enabled | Uses `FileSystemSyncAccessHandle` and a `ProxyWorker` for OPFS operations. | Closest match for synchronous SQLite C calls and a synchronous VFS. Requires a real pthread-capable build and browser cross-origin isolation. |
| `PTHREADS` disabled | Uses an asynchronous File API wrapper; reads and writes await browser promises, and writes create/close a writable stream. Emscripten marks the OPFS imports async in this configuration. | Synchronous SQLite calls cannot safely assume ordinary non-suspending imports. A JSPI/Asyncify-compatible build and end-to-end suspension test are required. This path does not use SyncAccessHandle. |

The Emscripten header also documents that `wasmfs_create_opfs_backend()` must not be called on the browser main thread because it can block while creating the OPFS worker. Our bridge already rejects the browser main thread and is intended to run in a dedicated worker.

### Runtime mode is an explicit build decision

Do not ship a hybrid or silently fall back to MEMFS.

**Candidate A — pthread-backed OPFS**

- Compile and link the SQLCipher module and mount bridge with the same `-pthread` configuration.
- Enable WasmFS and export the mount function in addition to the SQLCipher C API.
- Validate the worker topology and pthread worker-pool behavior in a real browser.
- Confirm the deployment can provide the required cross-origin isolation headers (COOP/COEP) and that the WordPress site's other scripts remain compatible.
- Review the upstream OpenSSL `no-threads` build before linking it into a multithreaded module; do not assume it is safe merely because SQLCipher's SQLite mutexes are enabled.

**Candidate B — JSPI-backed asynchronous OPFS**

- Keep the no-pthread runtime and explicitly enable/test JSPI (or a supported Asyncify configuration) so async OPFS imports can suspend and resume the synchronous C call stack.
- Confirm the exact Emscripten 4.0.12 linker flags and browser support in CI; this has not been built here.
- Measure the async File API write path under SQLite's journal/WAL behavior. It is not equivalent to the synchronous access-handle path and must pass the same persistence and crash/failure tests.
- Do not infer that the current no-pthread upstream build already supports this: its build script does not enable JSPI or Asyncify.

Neither candidate is selected as production-ready. Candidate A has a synchronous storage model but adds deployment and crypto-provider questions. Candidate B may reduce deployment constraints but needs JSPI validation and storage-performance testing.

## Required build-port delta

A future reproducible build target must, at minimum:

1. Start from the exact SQLCipher and OpenSSL source pins above and record all hashes in a provenance manifest.
2. Apply the existing SQLCipher compile definitions and crypto-provider patch from the pinned recipe.
3. Compile the repository's WasmFS OPFS mount bridge against the pinned Emscripten 4.0.12 headers.
4. Enable WasmFS in the final link and export `_pfcc_sqlcipher_opfs_mount` together with the C API symbols consumed by `smp-sqlcipher-wasmfs-c-api.js`.
5. Select exactly one supported OPFS execution mode (pthread SyncAccessHandle or JSPI/Asyncify async File API); do not combine flags speculatively.
6. Load the module in a dedicated browser worker and fail closed if the mount function or SQLCipher symbols are absent.
7. Run the encrypted-fixture verifier against the produced artifact, including persisted main DB and sidecars, wrong-key rejection, correct-key reopen, worker restart, and native SQLCipher fixture interoperability.
8. Record the artifact digest and the selected runtime mode. Keep `productionReady: false` until all gates pass.

## Current adapter compatibility

The PR #30 adapter's required SQLCipher symbols are present in the pinned upstream build's export list. Its required WasmFS mount symbol is not present in that build and must be added by the custom link.

The adapter exposes synchronous `exec`, `selectValue`, and `close` methods. This means the selected OPFS build mode must preserve synchronous SQLite semantics at the C API boundary, including any JSPI/Asyncify suspension behavior. A mock test cannot validate that property.

The OPFS mount bridge, C API adapter, and OPFS file inspector are still separate prototypes. No compiled module has yet proven that they work together.

## Verification status

| Check | Status |
|---|---|
| Pinned SQLCipher/Emscripten/OpenSSL source scripts inspected | Complete |
| Low-level SQLCipher export list compared with adapter | Complete |
| Emscripten 4.0.12 WasmFS OPFS source path inspected | Complete |
| Custom WasmFS/OPFS SQLCipher module compiled | Not run |
| Dedicated-worker browser integration | Not run |
| Real encrypted fixture, wrong-key and persistence checks | Not run |
| Native SQLCipher interoperability | Not run |
| Production approval | Blocked |

## Primary source references

- Pinned SQLCipher WASM build: https://github.com/7mind/sqlcipher-wasm/tree/ecb5b2d977b302ba7a94bd0bd0868433a2fdb627
- Pinned upstream build script: https://github.com/7mind/sqlcipher-wasm/blob/ecb5b2d977b302ba7a94bd0bd0868433a2fdb627/build-wasm.sh
- Pinned upstream OpenSSL script: https://github.com/7mind/sqlcipher-wasm/blob/ecb5b2d977b302ba7a94bd0bd0868433a2fdb627/build-openssl.sh
- Emscripten 4.0.12 OPFS backend: https://github.com/emscripten-core/emscripten/blob/4.0.12/system/lib/wasmfs/backends/opfs_backend.cpp
- Emscripten 4.0.12 OPFS JS implementation: https://github.com/emscripten-core/emscripten/blob/4.0.12/src/lib/libwasmfs_opfs.js
- Emscripten 4.0.12 WasmFS API: https://github.com/emscripten-core/emscripten/blob/4.0.12/system/include/emscripten/wasmfs.h
