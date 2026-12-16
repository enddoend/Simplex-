# OPFS database file provisioning

Worker-side preparation creates a deterministic, bounded flat file set for one
database identifier: the main SQLite file, rollback journal, WAL and shared-memory
companion. Existing files are detected and preserved; none is truncated or removed.
When quota estimates are available, a configurable minimum free-space reserve is
checked before creation.

Provisioning is asynchronous and must finish before synchronous OPFS access handles
are opened and before SQLite starts. Pass the returned filename list to the OPFS
sync-worker store prepare step.

If provisioning fails partway, the error reports files created and files remaining.
It does not automatically roll back: another same-origin context could have begun
using a newly created file. Recovery and cleanup require explicit coordination.

This module does not implement SQLite VFS methods, file locking, WAL/shared-memory
coordination, crash recovery, encryption, quota guarantees, or a complete Agent
storage backend. Browser quota estimates are advisory.
