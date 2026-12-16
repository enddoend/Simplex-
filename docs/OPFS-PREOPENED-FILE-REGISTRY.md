# OPFS preopened SQLite file registry

This module adds a synchronous, fixed-root pathname resolver and registry for
OPFS file handles that were opened asynchronously before SQLite initialization.
It supports only flat filenames under `/pfcc-simplex/`, a sealed preopened
inventory, and read-only/read-write opens for the main database, main journal,
and WAL file types. It refuses CREATE, EXCLUSIVE, DELETEONCLOSE, unregistered
paths, traversal, URI escapes, and unsupported file types.

The registry does not create or delete files: those operations require the
asynchronous OPFS directory API and must be completed in a separate preparation
phase before the synchronous SQLite runtime starts. It also does not implement
SQLite file locks, reserved locks, shared-memory methods, WAL coordination,
crash recovery, encryption, or a complete VFS. The returned file facade is the
underlying OPFS file I/O object, not a SQLite sqlite3_file implementation.
Consequently this registry is an integration building block only and must not
be admitted as a complete SQLite VFS.
