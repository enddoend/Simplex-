# Worker MessagePort API

The MessagePort facade exposes only five encrypted-message repository operations:
append, appendMany, get, listConversation, and remove. It never exposes the
worker-local VaultStore session, passphrase, SQLCipher key derivation, or arbitrary
repository methods.

The server serializes requests, rejects unknown operations and duplicate request IDs,
and returns bounded error strings. The client limits outstanding requests, validates
its timeout, rejects pending work on close, and ignores unknown or late response IDs.
MessagePort communication is same-origin application IPC, not a substitute for
authentication, membership authorization, or transport security.

Create the server endpoint only after the dedicated worker has opened IndexedDB and
unlocked its own VaultStore. Transfer one end of a MessageChannel to the page; keep the
other end in the worker. Never send passphrases or key bytes through this API. The
repository remains responsible for validating message payloads and encrypting records.
