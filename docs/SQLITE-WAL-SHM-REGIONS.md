# SQLite WAL shared-memory region manager

Worker-local xShmMap/xShmUnmap region lifecycle primitive. Regions are bounded
Uint8Array allocations indexed per database. Mapping the same region through
multiple handles in the same worker returns the same byte view. A region size
is immutable after first allocation. Missing regions are allocated only when
extend is true. Delete requests are deferred until all currently mapped handles
unmap; handle close releases its mappings.

This is not cross-worker shared memory. The returned Uint8Array is only shared
by handles using this manager in the same JavaScript worker. It does not expose
SharedArrayBuffer, persistent OPFS-backed WAL-index pages, cross-agent memory
barriers, or a real SQLite VFS pointer. The delete flag is implemented as a
worker-local deferred lifecycle policy and requires validation against SQLite's
actual VFS call patterns.

Do not use as production SQLite WAL shared memory until integrated with a real
SQLite/WASM runtime and browser tests covering multiple connections, recovery,
durability and process termination.
