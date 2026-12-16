# SimpleX Agent SQLite runtime profile

## Upstream compatibility findings

The pinned upstream Agent storage code is not a generic key/value database. In
`Simplex.Messaging.Agent.Store.SQLite`, `createDBStore` creates the database
directory, sets `SQLITE_TMPDIR` when absent, opens the SQLite connection,
applies the database key before other pragmas, registers custom SQL functions,
and runs schema migrations. Its connection setup applies:

- `busy_timeout = 100`
- `foreign_keys = ON`
- `secure_delete = ON`
- `auto_vacuum = FULL`

It registers `simplex_xor_md5_combine` with arity 2. The database options also
carry the database path, custom functions, scrubbed database key, key-retention
policy, vacuum flag and query tracking mode. The upstream store supports
reopen/close and migration backup behavior.

This is why the current asynchronous IndexedDB vault API cannot be substituted
for Agent storage, and why a SQLite VFS must preserve synchronous file calls,
locking, durability, encrypted pages, temp-file protection and migration
semantics.

## Runtime profile admission

`PFCCSimplexAgentSqliteProfile.create(profile, expectedUpstreamRevision)`
validates a candidate runtime's declared/introspected profile before a future
Agent bootstrap can consider it. It checks:

- Exact pinned upstream revision and expected SQLite store module.
- SQLite and SQLCipher version strings, named VFS and `SQLITE_HAS_CODEC`.
- The four required upstream pragma values.
- The required `simplex_xor_md5_combine/2` SQL function.
- Explicit adapter assertions for synchronous VFS calls, durable sync,
  cross-context locking, crash recovery, encrypted-at-rest storage and
  protected temporary storage.

The result labels its assurance as
`runtime-profile-claims-not-independently-verified`. Passing this profile
does not prove any capability and must not enable Agent/chat by itself.
A production bootstrap must independently query the running SQLite instance,
verify the cipher and VFS behavior, execute migration/reopen/crash tests, and
validate the actual browser/WASM artifact and storage implementation.

## Browser implementation direction

A plausible browser implementation needs a dedicated worker owning a
synchronous SQLite/WASM connection and a VFS backed by OPFS synchronous
access handles. Cross-tab coordination, WAL/locking behavior, durable sync,
temp storage and backup/migration semantics must be demonstrated against the
specific SQLite build. This document does not claim that such an adapter
already exists.

## Scope

This is a metadata admission module and regression suite only. It does not
bundle SQLCipher, SQLite, OPFS, a WASM build, a VFS, key derivation, key
handling, migrations or the SimpleX Agent.


## Live runtime introspection gate

The profile module also exposes
`PFCCSimplexAgentSqliteProfile.verifyRuntime(profile, adapter)`. The adapter
must provide an own, data-valued `inspect` method returning a native Promise
of a strict observation object. The gate compares the live-reported SQLite
version, SQLCipher version, VFS name, required PRAGMAs, codec compile option,
and registered `simplex_xor_md5_combine/2` function with the admitted profile.

The gate rejects accessors, unexpected fields, sparse/duplicate entries,
thenable impostors, version drift and missing runtime features. Its result is
labelled `adapter-reported-runtime-observations-not-independent-cryptographic-proof`.

This is stronger than accepting build-time declarations, but it is still not
a trusted measurement: the inspector adapter could lie or be compromised.
The future WASM adapter must source these values from the actual open SQLite
connection and the build must bind the inspector to the audited binary. The
gate does not test page encryption, key correctness, OPFS durability, locking,
WAL behavior, crash recovery or migrations.


The runtime verifier also requires the exact profile object to have been
created by `create()` in the same loaded module instance. A caller cannot
forge a plain object with copied fields and use it to bypass profile admission.
This provenance check is an in-memory API boundary, not a defense against
compromise of the JavaScript realm or replacement of the module itself.


## Live connection inspector adapter

`assets/js/storage/smp-agent-sqlite-connection-inspector.js` adds a narrow
adapter for an already-open synchronous SQLite connection. It reads the
runtime version, SQLCipher `cipher_version`, required PRAGMAs,
`PRAGMA compile_options`, and `PRAGMA function_list`; the connection adapter
must also report the VFS name for the active database handle. It then produces
the exact observation shape accepted by `verifyRuntime()`.

The adapter accepts only own data-valued methods named `selectValue`,
`selectAll`, and `getVfsName`. Query methods must be synchronous, and
metadata rows are validated before values are copied. The SQL statements are
fixed constants; caller-supplied SQL is never executed.

This closes part of the gap between build-time claims and querying a live
connection, but it is not a production SQLite/WASM binding. No SQLCipher
binary, OPFS VFS, VFS-name C API bridge, or official SimpleX Agent database is
included or opened by this module. The future integration must implement these
three methods against the actual SQLite connection and independently verify
that `getVfsName()` reports the VFS attached to the active database handle.
The adapter's observations remain untrusted until the binding and binary are
pinned, audited, and tested in a real browser environment.
