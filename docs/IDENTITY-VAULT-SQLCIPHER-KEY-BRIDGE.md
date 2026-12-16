# Identity Vault → SQLCipher key bridge

The browser vault keeps its existing PBKDF2-SHA-256 + AES-256-GCM record format. During
`VaultStore.unlockProtocolStore(passphrase)`, the vault now also creates a non-extractable
HKDF CryptoKey from the same PBKDF2 root material. The key is retained only in the
in-memory vault session and is never exported.

The session exposes `withDerivedKey(salt, info, callback)`. It derives 256 bits using
HKDF-SHA-256, passes a temporary Uint8Array to the callback, and wipes that byte array
when the callback settles. The caller-provided salt is copied and the copy is wiped.
Closing the vault session makes future derivations fail.

`smp-identity-vault-sqlcipher-bridge.js` requires the actual unlocked VaultStore session
(`sessionStore`) and uses the fixed context prefix
`pfcc-simplex/sqlcipher/database-key/v1/` plus a validated database identity. This
domain-separates database keys across creator/database identities.

## Important runtime boundary

The bridge is an in-process capability API. A dedicated worker must create or receive
its own unlocked VaultStore session inside that worker; a session object containing
functions cannot be structured-cloned across a Worker boundary. Do not send the
passphrase or a raw vault key through postMessage. A production worker bootstrap still
needs to own the IndexedDB unlock flow and pass only scoped requests through a
MessagePort capability.

The derived bytes are suitable as key material, but the SQLCipher WASM adapter must
still define and verify the exact key-ingestion format (raw bytes versus SQLCipher
hex-key syntax) against the pinned SQLCipher build before this is considered a working
database encryption integration. No production readiness is claimed by these tests.
