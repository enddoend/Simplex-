# SimpleX database-key boundary

## Purpose

This note records the key-handling boundary for the native SimpleX Agent adapter. It is an implementation constraint, not a claim that browser key management or production key derivation is complete.

## Verified upstream behavior

The official SimpleX Chat client currently:

- Keeps the database passphrase in its database utility layer and passes it to the native database initialization API (chatMigrateInit).
- Uses a platform CryptorInterface to encrypt/decrypt a saved passphrase. The encrypted bytes and initialization vector are stored separately in preferences; the platform cryptor owns the key identified by an alias.
- Does not persist the current database passphrase in Compose's saveable state.
- Generates a random database password from 32 random bytes when initializing a new database in the relevant path.
- Converts the passphrase string to bytes at the Haskell mobile boundary before constructing ChatDbOpts; the DBOpts.dbKey field itself is ScrubbedBytes.

Relevant upstream source locations:

- apps/multiplatform/common/src/commonMain/kotlin/chat/simplex/common/views/helpers/DatabaseUtils.kt
- apps/multiplatform/common/src/commonMain/kotlin/chat/simplex/common/platform/Core.kt
- apps/multiplatform/common/src/commonMain/kotlin/chat/simplex/common/platform/Cryptor.kt
- apps/multiplatform/spec/database.md
- src/Simplex/Chat/Options/SQLite.hs
- docs/rfcs/2022-08-29-database-encryption.md

The Agent library API used by this bridge separately exposes DBOpts.dbKey :: ScrubbedBytes. The bridge pins the SimpleXMQ source revision recorded in the build workflow; do not assume that the app-level Kotlin key store and the Agent library's DBOpts are the same abstraction.

## Required boundary in this project

1. The user passphrase unlocks the local identity vault. It must not be sent to WordPress, a relay, or a browser-to-server API.
2. The vault stores the Agent database key as protected local secret material. The runtime receives it only after a successful local unlock.
3. Convert/copy that key into the exact ScrubbedBytes representation required by the pinned Agent API at the native boundary. Do not serialize it into JSON, logs, DOM attributes, REST responses, or plugin options.
4. Keep the key and DBOpts construction outside OfficialRuntime. That adapter accepts already-validated DBOpts and deliberately performs no derivation.
5. Clear temporary byte buffers and release references as soon as the native API's ownership rules permit. ScrubbedBytes is preferred over ordinary long-lived byte arrays, but it does not make every copy elsewhere automatically zeroized.
6. Never invent a PBKDF2, scrypt, Argon2, or SQLCipher derivation profile and label it SimpleX-compatible. Any vault KDF is a separate project security decision and must have explicit parameters, versioning, test vectors, and migration behavior.
7. Do not infer that the upstream desktop Cryptor.desktop.kt implementation is secure: the inspected source is a placeholder implementation. Browser support needs a separately reviewed WebCrypto-based vault implementation.

## What remains unimplemented

- A reviewed, versioned browser identity-vault KDF and key-wrapping format.
- A browser-to-native/WASM key handoff with bounded lifetime and no string/JSON exposure.
- A verified conversion from the vault's stored Agent DB key into the pinned Agent DBOpts.
- Tests for wrong passphrase, vault tampering, key rotation, recovery/migration, memory cleanup, and concurrent unlock/lock.
- A production browser runtime. The current native Haskell adapter is not a browser/WASM Agent.

## Security invariant

No runtime may start unless membership authorization has succeeded, the local identity vault is unlocked, and a validated Agent database key plus validated Agent/server configuration are available. Failure at any boundary is fail-closed.
