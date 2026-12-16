# SQLite worker-local lock coordinator

This module models SQLite's NONE, SHARED, RESERVED, PENDING and EXCLUSIVE
lock levels synchronously inside one dedicated worker. Multiple file handles
for the same database identifier share one in-memory lock table. It permits
multiple readers, one reserved writer, blocks new readers after PENDING, and
grants EXCLUSIVE only after other shared readers have left. A failed upgrade
returns SQLITE_BUSY and retains any already acquired lower lock level, matching
the expected busy-upgrade shape.

The coordinator is intentionally worker-confined. It rejects a browser window
scope and does not claim cross-tab or cross-worker coordination. Its lock table
is volatile and is not persisted. It does not acquire OPFS SyncAccessHandle
locks, use Web Locks, coordinate separate SQLite processes, implement SQLite
shared-memory methods, or prove crash safety. The application must guarantee
that one worker owns the database connection and must not open the same database
through another worker or tab while this coordinator is in use.

This is a lock-state building block, not a complete SQLite VFS. Integrate only
after validating SQLite's exact VFS calling patterns against a real SQLite
runtime and browser integration tests.
