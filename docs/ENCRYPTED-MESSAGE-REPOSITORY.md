# Encrypted message repository

`smp-encrypted-message-repository.js` stores SimpleX message records through the
unlocked `VaultStore` session's encrypted batch API. The repository does not write
plaintext to IndexedDB; serialization, AES-GCM sealing, and atomic batch commits remain
owned by `VaultStore`.

Records are namespaced by validated conversation and message identifiers. Appends
support batches, duplicate identities within a batch are rejected, reads validate the
record schema and identity, conversation reads support a bounded page size and an
exclusive ISO timestamp cursor, and deletes use the vault's batch delete API.

The SQLCipher worker runtime composes the repository using a worker-local unlocked
vault session. The session object and its methods are not structured-cloneable; do not
send it through `postMessage`. The worker bootstrap must open IndexedDB and unlock
the vault inside the dedicated worker, then inject that local session into the runtime.
The page-facing worker protocol should expose narrow message operations, never the
vault session, passphrase, or raw derived key.

This repository currently provides encrypted IndexedDB persistence. It is not a
replacement for SQLCipher OPFS storage and does not prove SQLCipher WASM operation.
