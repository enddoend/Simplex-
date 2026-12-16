# OPFS storage bootstrap coordinator

The coordinator composes the existing asynchronous file provisioner, dedicated
worker synchronous OPFS store, and sealed preopened-file registry. Its initialization
order is fixed: provision filenames, open synchronous access handles, register the
prepared files, then seal the registry. SQLite-facing open/path/access operations
remain unavailable until every stage succeeds.

Initialization is single-attempt and rejects concurrent calls. A failure closes
partially initialized runtime resources and leaves the coordinator failed closed.
Closing during an asynchronous stage prevents later stages from activating; close
waits for the in-flight initialization to settle and is idempotent.

This is orchestration, not a SQLite VFS. It does not implement SQLite file locks,
reserved locks, shared-memory coordination, WAL correctness, file deletion,
crash recovery, SQLCipher, encryption or SimpleX Agent integration. It does not
start a SQLite runtime. The underlying OPFS APIs and browser worker constraints
still require real-browser integration tests.
