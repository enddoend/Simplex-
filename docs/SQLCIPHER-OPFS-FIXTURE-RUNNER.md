# SQLCipher OPFS fixture runner

`PFCCSimplexSqlCipherOpfsFixtureRunner.run({sqlite3, scope, navigator?, crypto?, adapterApi?, verifierApi?})` composes the OPFS adapter and encrypted-fixture verifier in a dedicated worker.

## Execution sequence

1. Reject window/main-thread contexts.
2. Require the SQLite WASM runtime and exact adapter/verifier contract identifiers.
3. Initialize the OPFS adapter against the supplied `sqlite3.oo1.OpfsDb` runtime.
4. Pass the adapter's four operations directly to the encrypted-fixture verifier.
5. Return the verifier's assurance result without upgrading its `productionReady: false` status.

The runner is orchestration only. It does not download, build, pin, or attest a SQLCipher WASM artifact. The composition tests use a fake SQLite runtime and fake OPFS store; their simulated keyed records are not encryption. Real integration requires a reviewed SQLCipher build, browser-worker execution, real OPFS persistence, wrong-key rejection, and inspection of every persistent database sidecar.

SQLite's OO1 API documents `OpfsDb(filename, flags)` and directory creation for create-mode opens. Its OPFS VFS is worker-only and has documented concurrency limitations. See https://sqlite.org/wasm/doc/tip/api-oo1.md and https://sqlite.org/wasm/doc/trunk/persistence.md.
