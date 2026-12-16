# WasmFS OPFS fixture byte inspection

**Status:** bounded OPFS inspection and cleanup adapter; browser verification pending.

## Storage path mapping

The C bridge creates an Emscripten WasmFS OPFS backend and attaches that backend at the virtual mount point `/pfcc-simplex`. The backend represents the origin's OPFS root. Consequently, a POSIX path such as `/pfcc-simplex/fixture-<id>.db` maps to the OPFS root entry `fixture-<id>.db`, not to an additional OPFS subdirectory named `pfcc-simplex`.

The JavaScript inspector therefore calls `navigator.storage.getDirectory()` and looks up the basename directly in that root. This is deliberately aligned with the WasmFS backend implementation and avoids a second, incorrect directory level.

## API

`PFCCSimplexSqlCipherWasmfsOpfsFiles.create({ scope, storage })` is worker-only. Pass the browser's `navigator.storage` object explicitly. The adapter resolves native methods from their prototype descriptors without invoking accessor-backed substitutes.

- `readPersistedFiles(databaseId)` reads the main database and any present `-wal`, `-journal`, and `-shm` files.
- `cleanup(databaseId)` removes only those four allowlisted filenames.

Database IDs must be 32 lowercase hexadecimal characters. Each file is capped at 64 MiB and the aggregate read at 128 MiB. The main database must exist and be non-empty. Missing optional sidecars are ignored; other OPFS errors fail closed.

## Important integration boundary

Run the verifier only after every SQLCipher database handle has been closed and the Emscripten filesystem has flushed pending writes. This module does not itself prove that a close has flushed every OPFS backend operation, and it does not inspect an open database. The real browser test must establish this ordering.

Cleanup must only run after the database handle is closed. It is intended for isolated randomized test fixtures, not user chat databases.

## Verification limits

Current tests use an in-memory fake OPFS directory. They validate allowlisting, byte reads, missing sidecars, file-size limits, and cleanup scope. They do not prove WasmFS/OPFS persistence, SQLCipher encryption, wrong-key rejection, or crash recovery.