# SQLite WAL connection adapter

Composes the worker-local WAL shared-memory region manager and shared-memory
lock coordinator behind a single connection-shaped surface: xShmMap,
xShmUnmap, xShmLock, xShmBarrier and xClose. A connection owns one region
handle and one lock handle. Close releases lock ownership and then unmaps
regions. If lock-handle creation fails, the already-created region handle is
closed.

This is an adapter between two in-memory primitives, not a complete SQLite
VFS. The region manager and lock manager must belong to the same dedicated
worker. It does not provide cross-worker/tab shared memory, persistent
WAL-index pages, real memory fences, xShmMap pointer semantics for Emscripten,
or crash recovery. Exceptions at the VFS-shaped boundary are converted to
conservative error/null results; diagnostics must be added by the integration
owner.

Do not connect production databases until validated against the exact SQLite
WASM build and its VFS callback contract with browser integration tests.
