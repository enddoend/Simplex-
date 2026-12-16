# SQLCipher WasmFS C API adapter

**Status:** C API adapter prototype; not production-ready  
**Date:** 2026-12-16

## Purpose

This adapter connects the existing WasmFS OPFS mount bridge to the low-level SQLite C API exported by the pinned SQLCipher WASM candidate. It intentionally does not pretend that the POSIX/WasmFS database is a SQLite OO1 OpfsDb instance.

The adapter uses the path:

`/pfcc-simplex/fixture-<32 lowercase hex characters>.db`

## Runtime contract

The Emscripten module must expose the following functions as own callable properties:

- Runtime helpers: `allocateUTF8`, `UTF8ToString`, `getValue`, `setValue`
- Memory: `_malloc`, `_free`
- SQLite: `_sqlite3_open`, `_sqlite3_close`, `_sqlite3_exec`, `_sqlite3_prepare_v2`, `_sqlite3_step`, `_sqlite3_column_text`, `_sqlite3_column_bytes`, `_sqlite3_finalize`, `_sqlite3_errmsg`

The existing pinned 7mind SQLCipher WASM build exports these low-level symbols, but its current build script does not enable WasmFS or link the OPFS mount bridge. A separately built module is therefore required; the existing upstream binary is not a drop-in runtime for this adapter.

## Key ordering and representation

The adapter accepts only a 32-byte `Uint8Array`. It copies the bytes, converts the copy to 64 lowercase hexadecimal characters, and applies:

`PRAGMA key = "x'<64 lowercase hex characters>'"`

This is the first SQL operation after `sqlite3_open`. The next SQL operation is `PRAGMA cipher_version`, which must return a non-empty string. The adapter never falls back to an unkeyed database if key application fails.

The byte copy is zeroed in a `finally` block. JavaScript strings are immutable, so the temporary hexadecimal string cannot be reliably zeroed; this limitation is explicit.

## API

Create the mount controller first with `PFCCSimplexSqlCipherWasmfsOpfsMount.create({ scope, storage, module })`, passing the browser's `navigator.storage` object explicitly. The mount controller resolves native OPFS methods from prototype data descriptors without invoking accessor-backed substitutes. Then `PFCCSimplexSqlCipherWasmfsCApi.create({ scope, module, mount })` validates the worker and C API boundary.

- `openDatabase(databaseId, keyBytes)`
- `createDatabase(databaseId, keyBytes)`

Both methods mount WasmFS before opening the database and return a synchronous handle with `exec(sql)`, `selectValue(sql)`, and `close()`. The database ID is strictly limited to 32 lowercase hexadecimal characters. The fixture verifier can use these methods as its database callbacks, but still needs an independent OPFS byte-reader and cleanup adapter to inspect the database and sidecars.

## Security and verification limits

- This adapter calls the actual SQLCipher C API surface when supplied with a real compiled module; current tests use a deterministic mock and do not prove encryption.
- It does not read persisted OPFS bytes, inspect WAL/journal/SHM sidecars, or delete fixture files.
- It does not prove wrong-key rejection, persistence after worker restart, or native SQLCipher interoperability.
- The current upstream WASM build uses the ordinary Emscripten filesystem by default. It must be rebuilt with WasmFS and the mount bridge using the exact pinned SDK, then tested in a real dedicated browser worker.
- No `productionReady` flag is set by this adapter. Production admission remains blocked pending reproducible build provenance and real-browser encryption tests.
## Encrypted fixture verifier integration

The adapter accepts the existing encrypted-fixture verifier callback shape. It maps the verifier filename `/pfcc-simplex-fixtures/fixture-<id>.db` to the POSIX path `/pfcc-simplex/fixture-<id>.db`; the OPFS file inspector accepts that same verifier filename and resolves the basename at the OPFS root.

Example composition (all modules must be loaded from the plugin's pinned assets):

```js
const mount = PFCCSimplexSqlCipherWasmfsOpfsMount.create({ scope, storage: scope.navigator.storage, module });
const sql = PFCCSimplexSqlCipherWasmfsCApi.create({ scope, module, mount });
const files = PFCCSimplexSqlCipherWasmfsOpfsFiles.create({ scope, storage: scope.navigator.storage });
const result = await PFCCSimplexSqlCipherFixtureVerifier.run({
  scope,
  crypto: scope.crypto,
  createDatabase: sql.createDatabase,
  openDatabase: sql.openDatabase,
  readPersistedFiles: files.readPersistedFiles,
  cleanup: files.cleanup
});
```

This composition now matches the verifier's callback and filename contract. It is still only an integration path: the verifier's cryptographic assertions have not yet been run against a real WasmFS-enabled SQLCipher module in a browser.

## Pinned Emscripten build-mode requirement

The exact Emscripten 4.0.12 OPFS implementation has two execution modes: pthread builds use synchronous access handles through a proxy worker; non-pthread builds use asynchronous File API operations and mark OPFS imports async. Because this adapter exposes synchronous SQLite C calls, the final module must explicitly select and validate a compatible pthread or JSPI/Asyncify configuration. The pinned upstream 7mind build currently enables neither WasmFS nor JSPI/Asyncify, and its OpenSSL script uses `no-threads`; it cannot be treated as a drop-in OPFS artifact.

See [SQLCipher WasmFS build-port findings](SQLCIPHER-WASMFS-BUILD-PORT.md) for the source-level comparison, candidate runtime modes, and release gates. No build mode has been approved and no real WasmFS browser integration has been run.
