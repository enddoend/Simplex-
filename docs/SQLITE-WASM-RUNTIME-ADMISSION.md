# SQLite WASM runtime admission

This module is a fail-closed capability gate for a candidate SQLite WASM runtime. It does not implement SQLite, SQLCipher, an OPFS VFS, or the SimpleX Agent database.

## Why this direction

The upstream SQLite WASM distribution already documents a JavaScript OPFS VFS exposed in worker contexts. The public API can be inspected with `sqlite3.capi.sqlite3_vfs_find("opfs")`, and its OO API exposes `sqlite3.oo1.OpfsDb` when available. This is preferable to treating the project's worker-local WAL helper classes as if they were a complete VFS.

The upstream SQLite WASM OPFS implementation is not automatically SQLCipher. SimpleX's upstream Agent store applies `PRAGMA key` and depends on SQLCipher behavior, so an ordinary SQLite WASM build must not be admitted as an encrypted Agent database runtime.

## Admission requirements

`PFCCSimplexSqliteWasmRuntimeAdmission.inspect({scope, sqlite3, probeCipherVersion})` requires:

- a dedicated worker context (a scope with no `document` property);
- SQLite's public `capi` and `oo1` namespaces;
- `sqlite3_vfs_find("opfs")` returning a registered VFS;
- `sqlite3.oo1.OpfsDb` and `sqlite3.oo1.DB` constructors;
- a positive `sqlite3_libversion_number()` result;
- a caller-supplied live SQLCipher probe returning the non-empty value of `PRAGMA cipher_version`.

The caller's probe must actually open a temporary database using the loaded runtime, execute `PRAGMA cipher_version`, and close the database in a `finally` path. A hard-coded version string is not an acceptable probe.

## Assurance boundary

A successful result is labelled `candidate-admitted` with `assurance: adapter-asserted-not-verified` and `productionReady: false`. The probe is injected by the caller and is therefore not a cryptographic attestation. This gate does not prove that database pages are encrypted, that an encrypted fixture opens correctly, that the build matches the pinned upstream Agent requirements, or that WAL recovery and concurrency are correct.

Before production use, add an encrypted database fixture test which fails with a wrong key, succeeds with the correct key, verifies ciphertext-at-rest, and runs WAL crash/reopen tests against the exact pinned WASM artifact. The exact SQLite/SQLCipher build, source revision, compiler flags, artifact digest, and licensing must be pinned and reviewed.

## Upstream references

- SQLite WASM API index: https://sqlite.org/wasm/doc/trunk/api-index.md
- SQLite WASM persistent storage / OPFS: https://sqlite.org/wasm/doc/trunk/persistence.md
- SQLite JavaScript VFS API: https://sqlite.org/wasm/doc/trunk/vfs.md
- SQLite WASM build variants: https://sqlite.org/wasm/doc/trunk/building.md
