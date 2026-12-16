# SQLCipher encrypted fixture verifier

This module runs a disposable end-to-end fixture against an injected SQLCipher/OPFS adapter. It generates independent random test keys, creates a database, writes a random marker, closes it, reads persisted database/WAL/journal bytes, tests that a wrong key cannot read `sqlite_master`, then reopens with the correct key and verifies the marker.

## Adapter contract

`PFCCSimplexSqlCipherFixtureVerifier.run(options)` requires a dedicated worker and these callbacks:

- `createDatabase({filename, keyBytes, keyMustBeAppliedBeforeSql})`
- `openDatabase({filename, keyBytes, keyMustBeAppliedBeforeSql})`
- `readPersistedFiles(filename)` returning a non-empty array of non-empty `Uint8Array` values covering the database and any persisted WAL/journal sidecars after the DB has been closed/checkpointed as appropriate.
- `cleanup(filename)` which removes the exact generated fixture and rejects if removal cannot be confirmed.

Database handles must expose synchronous `exec(sql)`, `selectValue(sql)`, and `close()`. The adapter MUST apply the provided key as the first database operation, before schema reads or any other SQL. This matches SQLCipher's documented requirement that `PRAGMA key` be applied before other database operations. The wrong-key check must query `sqlite_master`; merely observing that `PRAGMA key` returned is not sufficient.

## What a pass means

- The wrong test key failed to read the encrypted schema.
- The correct test key recovered the exact random marker.
- The marker did not appear in the persisted byte arrays supplied by the adapter.
- All opened DB handles were closed and cleanup completed.

This is runtime-fixture evidence, not cryptographic attestation or a security certification. It does not prove the adapter included every persistent sidecar, that production settings match SimpleX Agent, or that the exact runtime build is trusted. The callback implementations must be tested against the exact pinned SQLCipher/WASM binary in a real browser worker. No production identity key or user data is used.

## SQLCipher behavior references

SQLCipher specifies that `PRAGMA key` must be the first operation and that a wrong key is detected when the application attempts to read database content. Its API documentation uses a query against `sqlite_master` for this purpose. The verifier therefore tests an actual read rather than treating a reported cipher version as proof of encryption.
