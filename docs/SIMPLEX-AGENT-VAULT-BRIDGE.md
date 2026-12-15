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
encryption authority. A bridge cannot be created unless the session has an
explicit shutdown path: either the session exposes `close()` or the caller
supplies a `closeSession` callback. This prevents a logical bridge lock from
leaving the underlying key-bearing session open.

## Important integration boundary

This bridge is not a synchronous WASM SQLite VFS and does not implement a
SQLite VFS, OPFS, or WASI filesystem. It is an asynchronous persistence API
for a future JavaScript Agent FFI. The official SimpleX Agent's persistence
assumptions must be adapted explicitly before the upstream Agent can use it.
The WASM module must not receive a raw IndexedDB handle, plaintext database,
vault passphrase, or long-lived exportable key.

Closing the bridge immediately blocks new operations, waits for every
already-started bridge operation to settle, and then closes the underlying
vault session. The bridge does not cancel an operation already executing in
the storage adapter; the adapter/session close occurs only after those
operations drain, avoiding a close-vs-write race.

No SimpleX Agent engine is connected to this bridge yet. Ratchet/connection
records written here are only protected storage records, not proof of valid
SimpleX cryptographic state or protocol interoperability.

## Defensive adapter validation

Batch records must be plain objects with exactly two own data fields
(`key` and `value`). Accessor-backed fields, inherited/custom prototypes,
and extra fields are rejected without invoking getters. Results returned by
the underlying list adapter are inspected through own data descriptors; rows
with accessor-backed or malformed IDs are ignored rather than evaluated.

## Direct VaultStore session lifecycle

`createFromVaultStore({ vaultStore, passphrase, withLock })` now provides the
explicit integration seam to `VaultStore.unlockProtocolStore()`. The
passphrase is supplied only to the unlock call; the bridge does not retain it
or expose the raw session store. The bridge's `close()` first blocks further
bridge operations and then closes the underlying VaultStore key session,
allowing that session to zeroize its in-memory key material and abort active
transactions according to the VaultStore lifecycle.

If bridge construction fails after the VaultStore session has been unlocked,
the factory attempts to close that session before rethrowing. Callers must
still close the bridge when the user locks the identity, logs out, changes
account, or the page is torn down.

This is a concrete JS adapter integration with the existing encrypted
VaultStore API. It does not solve the official SimpleX Agent's SQLite or
synchronous storage requirements, and it is not evidence that an Agent binary
is integrated.


## Dependency capability snapshot

At bridge construction, the validated storage methods, cross-tab lock
provider, and selected shutdown callback are captured. Reassigning properties
on the caller's original options object or replacing methods on the original
session adapter cannot silently swap the bridge's storage, synchronization,
or key-session shutdown implementation after validation. This is capability
stability, not a substitute for trusting the supplied VaultStore and lock
provider implementations.
