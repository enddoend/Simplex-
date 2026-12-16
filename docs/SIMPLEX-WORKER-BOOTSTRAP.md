# Dedicated SimpleX worker bootstrap

The worker bootstrap composes the existing VaultStore, SQLCipher worker runtime and narrow MessagePort repository API without transferring a VaultStore session or database key to the page.

## Lifecycle

1. The dedicated worker creates its own IndexedDB-backed `VaultStore` and loads this bootstrap with the worker-local SQLCipher dependencies.
2. The page sends one `pfcc-simplex-worker-bootstrap-v1` `unlock` message to the Worker and transfers a dedicated MessagePort. The passphrase is used only by `unlockProtocolStore` inside the worker; it is not part of the repository RPC contract.
3. Only after successful vault unlock does the worker create the SQLCipher runtime and attach the narrow message repository server to the transferred port.
4. A `lock` message or explicit bootstrap `close()` tears down the RPC server, SQLCipher runtime, vault session and VaultStore.

The bootstrap refuses non-dedicated or insecure worker scopes and fails closed if unlock or runtime construction fails.

## Security boundary and limitations

- The passphrase necessarily crosses the Worker messaging boundary as a JavaScript string. The bootstrap clears the message object's property and drops its local reference, but JavaScript strings cannot be reliably zeroized; callers must not log, persist or reuse the message object.
- The unlocked session, HKDF root key and SQLCipher key bytes remain worker-local. They are never sent through the repository RPC API.
- The transferred MessagePort is dedicated to the narrow repository RPC after unlock. It exposes only append, appendMany, get, listConversation and remove.
- This module is a worker-side bootstrap controller, not a complete production Worker bundle or page-side launcher. The deployment entrypoint must load the required modules in dependency order and construct VaultStore in the worker global scope.
- Browser integration tests are still required for real IndexedDB, MessageChannel transfer, OPFS SAH Pool persistence, wrong-key rejection and SQLCipher reopen behavior.
