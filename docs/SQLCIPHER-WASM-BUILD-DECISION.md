# SQLCipher WebAssembly build decision

**Status:** engineering evaluation; no runtime or release approval  
**Evaluated:** 2026-12-16  
**Decision:** use the `7mind/sqlcipher-wasm` build as the leading *reproducible-build reference*, not as a drop-in runtime. Do not ship either evaluated community WASM artifact in the WordPress plugin yet.

## Why this decision exists

The current OPFS work (PRs #25–#27) establishes a worker-only fixture verifier, a SQLite OO1 `OpfsDb` adapter contract, and a runner that composes them. Its tests use a fake SQLite runtime and fake OPFS store. They prove orchestration, not SQLCipher encryption, SQLCipher file compatibility, or browser persistence.

A candidate engine must satisfy two separate requirements:

1. **Cryptographic engine:** a real SQLCipher build with the expected codec, keying behavior, authenticated pages, and wrong-key rejection.
2. **Storage/runtime integration:** a browser worker API that can open the same persistent OPFS files and sidecars through a supported SQLite VFS. A Node/Emscripten virtual filesystem is not OPFS.

Passing only one requirement is insufficient.

## Candidates inspected

### A. Official SQLCipher source + custom Emscripten build

Source: https://github.com/sqlcipher/sqlcipher

The official SQLCipher build instructions require `SQLITE_HAS_CODEC`, temporary-store configuration, SQLCipher extra init/shutdown hooks, and a supported crypto provider (OpenSSL, LibTomCrypt, CommonCrypto, or NSS). The upstream source is the preferred cryptographic source of truth.

**Advantages**
- Upstream-maintained SQLCipher source and build contract.
- Avoids inheriting an unrelated fork's patches.
- Allows us to own and pin the full toolchain and build provenance.

**Blockers**
- A custom Emscripten integration still has to be engineered and tested.
- The official SQLite WASM OPFS VFS integration is not automatically guaranteed by compiling the SQLCipher amalgamation.
- Need a compatible crypto provider build, exported JS/WASM API, worker lifecycle, OPFS VFS bridge, and browser interoperability tests.

**Disposition:** preferred long-term source of truth; not yet a working browser artifact.

### B. Mozzart88/wasm-sqlcipher

Source: https://github.com/Mozzart88/wasm-sqlcipher  
Evaluated branch: `wasm`

The repository describes a LibTomCrypt-based Emscripten recipe, but its README explicitly labels the package alpha and says it has no SQLCipher-specific tests. It requires manually supplying LibTomCrypt source and an activated Emscripten SDK.

**Disposition:** reject as a release dependency. It can be used as a historical build reference only.

### C. 7mind/sqlcipher-wasm

Source: https://github.com/7mind/sqlcipher-wasm  
Evaluated commit: `ecb5b2d977b302ba7a94bd0bd0868433a2fdb627`

The repository provides a more complete build recipe:
- SQLCipher v4.9.0 source is pinned in its Nix flake with a fixed source hash.
- Emscripten 4.0.12 and OpenSSL 3.3.2 are described as pinned build inputs.
- Its WASM build compiles SQLCipher with the OpenSSL provider and emits browser ESM and Node CJS outputs.
- It contains dedicated encryption tests, including correct-key reopen, wrong-key rejection, and rekey behavior, plus file and cross-platform test suites.
- Its license file identifies the wrapper as MIT and separately notes included SQLCipher and SQLite source licensing.

**Important limitations**
- The inspected upstream commit is unsigned according to GitHub's commit verification metadata.
- Its build exports Emscripten `FS` and compiles a custom C API wrapper; it does not expose the SQLite WASM OO1 `OpfsDb` contract used by our current adapter.
- The build script's browser output uses Emscripten's virtual filesystem. That is not evidence of OPFS-backed persistence.
- The inspected encryption tests are Node-based. They are not browser worker, OPFS, multi-tab, or WordPress tests.
- Its documented test suite is useful evidence, but it is not an independent cryptographic audit or a SimpleX-specific security review.
- Before redistribution, every included source and binary dependency needs a complete license and notice review.

**Disposition:** strongest inspected build-recipe candidate for a controlled experiment. Do not vendor, pin as production, or mark `productionReady` until the OPFS/runtime gap and provenance gates below are closed.

## Selected engineering path

1. Keep SQLCipher upstream as the cryptographic source of truth.
2. Use the 7mind recipe only as a build reference while comparing its pinned SQLCipher/OpenSSL/Emscripten inputs against an independently reproducible build from upstream SQLCipher.
3. Do not attempt to pass its current Emscripten `FS` module to `PFCCSimplexSqlCipherOpfsFixtureAdapter`. The adapter requires the SQLite OO1 OPFS database contract; a virtual filesystem module is a different runtime.
4. Implement an explicit SQLCipher-compatible OPFS VFS integration. Prefer a narrowly scoped bridge to SQLite's documented OPFS VFS rather than silently substituting memory or Emscripten FS storage.
5. Keep the current fixture runner's production gate closed until the exact production binary passes the same encrypted fixture tests in a real browser worker.

## Release admission gates

All gates are mandatory. A mocked unit test cannot satisfy a runtime gate.

| Gate | Required evidence | Current status |
|---|---|---|
| Source provenance | Immutable SQLCipher source revision, toolchain versions, dependency hashes, build recipe | Partial candidate evidence only |
| License review | Notices and license compatibility for SQLCipher, SQLite, crypto provider, Emscripten, and bundled code | Not complete |
| Build reproducibility | Clean CI build from pinned inputs; artifact digest recorded and independently repeatable | Not demonstrated |
| Engine identity | Real `PRAGMA cipher_version` from the built WASM module | Not demonstrated in browser |
| Key semantics | 32-byte key applied as first database operation; correct-key read succeeds; wrong-key read fails | Mocked harness only |
| At-rest confidentiality | Marker absent from main DB, WAL, journal, and shared-memory files after close/checkpoint | Mocked harness only |
| OPFS persistence | Actual browser worker opens and reopens OPFS database using the same runtime | Not demonstrated |
| Failure behavior | Corrupt file, wrong key, quota exhaustion, interrupted write, and cleanup tests | Not demonstrated end-to-end |
| Interoperability | Native SQLCipher and browser WASM can read each other's fixtures with identical format settings | Not demonstrated |
| Security review | Review key lifetime, memory copies, crypto provider, WASM imports/exports, and worker boundary | Not complete |

## Required browser integration test sequence

1. Build the WASM artifact from immutable source and toolchain inputs; emit a machine-readable provenance manifest and SHA-256 digest.
2. Load the artifact inside a dedicated worker. Reject a window/main-thread context.
3. Open a fresh OPFS database through the actual OPFS VFS; apply the exact 32-byte test key before any other SQL operation.
4. Create a random marker row, commit, checkpoint/close according to the VFS contract, and read every persisted database sidecar.
5. Assert that the marker is not present in plaintext in any persisted file.
6. Reopen with a wrong key and require a database read to fail. Reopen with the correct key and require the exact marker to be returned.
7. Terminate and recreate the worker, then repeat the correct-key read to prove persistence across worker lifetimes.
8. Run native-to-WASM and WASM-to-native fixture exchange using identical SQLCipher format settings.
9. Only after these pass may the runner report a verified runtime fixture. A fixture pass is still not a full security audit.

## Explicit non-goals for this decision

- This does not implement SimpleX Agent, SMP transport, ratchet cryptography, or chat delivery.
- This does not approve SQLCipher as the encryption layer for SimpleX protocol messages. Message E2EE remains a separate protocol/crypto subsystem.
- This does not change the current `productionReady: false` behavior.
- This does not authorize shipping an unverified WASM binary or silently falling back to plaintext SQLite.

## References

- SQLCipher source and build instructions: https://github.com/sqlcipher/sqlcipher
- SQLite WASM build documentation: https://sqlite.org/wasm/doc/c1244b92ce/building.md
- SQLite WASM OPFS persistence documentation: https://sqlite.org/wasm/doc/00fb1c4af8/persistence.md
- Evaluated candidate build: https://github.com/7mind/sqlcipher-wasm/tree/ecb5b2d977b302ba7a94bd0bd0868433a2fdb627
- Evaluated alpha candidate: https://github.com/Mozzart88/wasm-sqlcipher/tree/wasm
