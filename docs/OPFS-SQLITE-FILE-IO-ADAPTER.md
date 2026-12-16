# OPFS SQLite file-I/O adapter

This module maps the prepared OPFS file facade to a bounded subset of SQLite's
file-I/O result semantics: xRead, xWrite, xTruncate, xSync, xFileSize and xClose.
Short reads zero-fill the unread destination and return SQLITE_IOERR_SHORT_READ.
Partial writes are retried until complete; zero-progress and malformed counts
fail closed. File offsets and total file sizes are capped at 64 MiB pending an
explicitly reviewed quota and database-size policy.

This is deliberately not an SQLite VFS. It does not implement xOpen, xDelete,
xAccess, pathname canonicalization, locking/reserved-lock semantics,
file-control, sector/device characteristics, WAL coordination, shared-memory
methods, or multi-connection correctness. It must not be passed off as a complete
VFS or used to enable a real Agent database. In particular, OPFS sync access
handles alone do not establish SQLite's required locking and crash-recovery
semantics. No encryption is provided by this adapter.
