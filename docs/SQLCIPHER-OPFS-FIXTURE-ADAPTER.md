# SQLCipher OPFS fixture adapter

PFCCSimplexSqlCipherOpfsAdapter.create({sqlite3, scope?, navigator?}) supplies the callbacks required by PFCCSimplexSqlCipherFixtureVerifier.

## Runtime contract

- Dedicated worker only; requires the SQLite WASM OO1 OpfsDb constructor and OPFS.
- Database filenames are restricted to /pfcc-simplex-fixtures/fixture-<32 lowercase hex>.db.
- The adapter creates with OPFS database mode c and reopens with mode w.
- It applies the exact 32-byte test key using a SQLCipher hex-blob PRAGMA key as the first SQL statement, then requires a non-empty PRAGMA cipher_version.
- exec and selectValue are synchronous wrappers. Query results must contain exactly one row.
- Persisted-byte inspection includes the main database plus any present -wal, -journal, and -shm files.
- Cleanup removes the exact fixture and all four possible files; unexpected OPFS errors fail closed.

The adapter does not bundle or select a SQLCipher WASM binary. It only works if the supplied sqlite3 object is actually built with SQLCipher, OPFS support, and the expected OO1 API. The test suite uses a fake runtime and fake OPFS store, so it validates the adapter contract only—not encryption or browser interoperability.

## Key-handling boundary

The caller's 32-byte key array is not modified by this adapter. A temporary byte copy used for hex conversion is zeroized. The SQLCipher PRAGMA key statement necessarily creates an immutable JavaScript string containing the hex key; JavaScript cannot reliably zeroize that string. The fixture verifier zeroizes its own and adapter-provided byte arrays, but this is not a claim that all runtime/WASM copies or the transient string are erased.

## Candidate runtime decision

The public Mozzart88/wasm-sqlcipher project describes its WASM build as alpha and notes that it does not currently include dedicated SQLCipher-specific tests. It is therefore not pinned, vendored, or treated as a production dependency by this change. Before adoption, its source revision, licensing obligations, build reproducibility, WASM exports, cryptographic configuration, test vectors, and browser OPFS behavior require independent review. A successful adapter contract test is not production attestation.
