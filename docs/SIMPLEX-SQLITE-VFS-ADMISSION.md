# SimpleX Agent SQLite VFS admission contract

## Why this boundary exists

The upstream SimpleX Agent persistence implementation is SQLite-backed. Its
SQLite store opens a database connection, applies SQLite pragmas, runs schema
migrations and relies on synchronous SQLite file operations. The current
WordPress vault bridge exposes asynchronous encrypted key/value operations;
it is not a SQLite VFS and must not be passed to the Agent as if it were one.

## Admission API

`PFCCSimplexSqliteVfsAdmission.create(adapter)` validates and snapshots a
host adapter implementing the `simplex-sqlite-vfs-v1` boundary.

The adapter supplies two method groups:

- `vfs`: `open`, `delete`, `access`, `fullPathname`.
- `file`: `close`, `read`, `write`, `truncate`, `sync`,
  `fileSize`, `lock`, `unlock`, `checkReservedLock`, `fileControl`,
  `sectorSize`, `deviceCharacteristics`.

Every method must be an own callable data property. The admission layer
captures and binds each method at construction and rejects Promise-returning
calls: a synchronous SQLite VFS cannot be implemented by silently awaiting
IndexedDB operations.

The adapter must also declare exactly these affirmative guarantee assertions:

- `synchronousCalls`
- `durableSync`
- `crossContextLocking`
- `crashRecovery`
- `encryptedAtRest`
- `noPlaintextTempFiles`

The admission result exposes these values as `declaredGuarantees` and labels
them with `assurance: adapter-asserted-not-verified`. They are claims made by
the adapter, not verified security properties or proof of implementation.
A real implementation still requires fault-injection, crash/reopen, locking,
persistence and security tests.

## Explicit non-goals and limitations

- This module does not implement SQLite, a VFS, OPFS, IndexedDB page storage,
  a WASM filesystem, journaling, WAL, or encryption.
- It does not adapt the existing asynchronous vault bridge into synchronous
  SQLite calls.
- It is not wired into the WordPress app and cannot start the SimpleX Agent.
- The required guarantee flags must not be treated as verified security
  properties until a concrete adapter is independently tested.
- No chat or Agent capability may be enabled solely because admission passes.

A production path still needs a selected SQLite/WASM build, a concrete
synchronous VFS strategy compatible with the browser runtime, encrypted
durable backing storage, multi-tab locking, crash recovery, migration
validation and official SimpleX interoperability tests.

## Upstream basis

The official `Simplex.Messaging.Agent.Env.SQLite` module constructs the
Agent store from `DBOpts` and `MigrationConfig`. The SQLite store opens a
SQLite connection, applies database pragmas and runs schema migrations.
The official `Simplex.Messaging.Agent` module describes itself as an SMP
Agent with SQLite persistence. This repository contract is intentionally
only an admission boundary, not a claim that upstream Agent storage has been
ported to the browser.
