# SimpleX Agent encrypted vault bridge

`PFCCSimplexAgentVaultBridge` is a browser-side storage boundary over an
already-unlocked `VaultStore` protocol session. The session is responsible for
encrypting and decrypting every record before/after IndexedDB persistence.
This bridge never opens the database directly and never accepts a passphrase
or raw encryption key.

## API and constraints

Allowed namespaces are `agent`, `connection`, `queue`, and `ratchet`.
Keys are bounded ASCII identifiers. Records are detached snapshots supporting
plain nested objects, arrays, finite numbers, strings, booleans, null,
Uint8Array and ArrayBuffer. Accessors, custom prototypes, cycles, unsupported
typed arrays, excessive depth/node counts, and records above 256 KiB are
rejected.

The bridge exposes asynchronous `get`, `put`, `putMany`, `list`,
`remove`, and `close`. Multi-record writes require the vault session's
atomic `putMany`; the bridge does not silently fall back to non-atomic writes.
Each namespace operation uses a caller-supplied exclusive lock provider,
intended to coordinate tabs and workers. The session itself remains the
encryption authority.

## Important integration boundary

This bridge is not a synchronous WASM SQLite VFS and does not implement a
SQLite VFS, OPFS, or WASI filesystem. It is an asynchronous persistence API
for a future JavaScript Agent FFI. The official SimpleX Agent's persistence
assumptions must be adapted explicitly before the upstream Agent can use it.
The WASM module must not receive a raw IndexedDB handle, plaintext database,
vault passphrase, or long-lived exportable key.

Closing the bridge blocks future operations but does not itself close the
underlying vault session; the owner must close the session to zeroize its
in-memory key session and abort outstanding transactions.

No SimpleX Agent engine is connected to this bridge yet. Ratchet/connection
records written here are only protected storage records, not proof of valid
SimpleX cryptographic state or protocol interoperability.

## Defensive adapter validation

Batch records must be plain objects with exactly two own data fields
(`key` and `value`). Accessor-backed fields, inherited/custom prototypes,
and extra fields are rejected without invoking getters. Results returned by
the underlying list adapter are inspected through own data descriptors; rows
with accessor-backed or malformed IDs are ignored rather than evaluated.
