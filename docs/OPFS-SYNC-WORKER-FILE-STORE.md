# OPFS synchronous worker file store

This module is a concrete browser storage primitive, not a SQLite VFS and not the
SimpleX Agent database. It must be initialized in a dedicated worker because
OPFS `createSyncAccessHandle()` is a worker-side API.

The asynchronous `prepare()` phase creates and opens a bounded allowlist of
files. After preparation, the returned file facade exposes synchronous
read/write/truncate/flush/size/close operations backed by
`FileSystemSyncAccessHandle`. Filenames are restricted to flat, traversal-free
names. Partial preparation failure closes every handle already opened.

Important limitations:
- No SQLite VFS method table, locking protocol, WAL coordination or crash
  recovery is implemented here.
- `flush()` maps to the browser access handle's flush operation; this alone is
  not proof of SQLite durability semantics.
- The module does not encrypt database pages, temporary files, journals or WAL.
- Cross-tab coordination must be layered separately (for example Web Locks),
  and SQLite's own locking/VFS contract must still be implemented and tested.
- A real browser integration test and SQLCipher-backed SQLite build are required
  before this can be considered production storage.
