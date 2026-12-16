# SQLCipher WasmFS C API adapter test plan

## Automated contract tests

- Require a dedicated worker and reject window/document contexts.
- Require the complete low-level Emscripten C API surface without invoking accessor-backed exports.
- Mount WasmFS before opening a fixture database.
- Restrict database IDs to 32 lowercase hexadecimal characters.
- Require exactly 32 raw key bytes.
- Assert that the first SQL operation after sqlite3_open is the SQLCipher hex-blob PRAGMA key statement.
- Assert that PRAGMA cipher_version is queried only after key application.
- Fail closed on key application errors and reject operations after close.
- Ensure close is idempotent.

## Required real-browser tests (not yet implemented)

1. Build SQLCipher/OpenSSL and the WasmFS mount bridge with the exact pinned Emscripten SDK; record source revisions, flags, and artifact digest.
2. Run the module in a dedicated worker and verify that the OPFS backend is mounted at `/pfcc-simplex`.
3. Create a fixture with a cryptographically random 32-byte key and random marker.
4. Close the database and read the actual OPFS main database plus every present WAL, rollback-journal, and shared-memory sidecar.
5. Confirm the marker does not occur in plaintext in any persisted file.
6. Terminate and recreate the worker; prove that the wrong key cannot read the database and the correct key can recover the marker.
7. Repeat against a native SQLCipher build using matching format settings.
8. Exercise interrupted writes, quota exhaustion, concurrent tabs, browser restart, and cleanup.

## Current status

The Node tests exercise a mock C API. They verify call ordering and failure handling, not cryptographic behavior. OPFS byte inspection, sidecar cleanup, real Emscripten compilation, browser persistence, wrong-key rejection, and native interoperability remain release blockers. No production readiness is claimed.