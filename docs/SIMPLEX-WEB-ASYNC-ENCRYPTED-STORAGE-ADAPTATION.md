# Async encrypted storage adaptation for a browser SimpleX client

**Status:** design and implementation gate; no SimpleX engine has been integrated.
**Reviewed upstream snapshot:** `andersaamodt/simplex-web` commit `69b8142dba74b1d7ae1b2a35bed9ddf40694911e` (AGPL-3.0-only).
**Plugin branch:** `feature/chat-build-import`.

## Decision

Do not connect the current `PFCCVaultStore` to `simplex-web` by passing it as a Storage-like object. That would be an invalid adapter: the upstream store is synchronous, while IndexedDB and Web Crypto are asynchronous. Do not add a plaintext `localStorage` mirror or persist decrypted protocol state to make the interfaces appear compatible.

The safe direction is to refactor the candidate client around an asynchronous repository contract, with encrypted IndexedDB as the only durable backend. Keep `simplex-web` as a research/compatibility candidate only. Its AGPL-3.0-only license requires a separate legal decision before copying, modifying, or bundling any of its code.

## Data inventory and sensitivity

| Data | Upstream location / type | Sensitivity | Required treatment |
|---|---|---:|---|
| SMP recipient/sender queue IDs, server address and queue mode | `queue` records | High (relationship and routing metadata) | Encrypt at rest |
| Queue signing and DH private keys, server DH shared secret | `queue` records | Critical | Encrypt at rest; never send to WordPress |
| Contact identity, invitation state, remote profile and queue references | `contact` records | High | Encrypt at rest |
| Double Ratchet/native ratchet state, chain/root keys, counters and DH private material | `ratchet` records | Critical | Encrypt at rest; atomic state transitions |
| Pending scheduler tasks and retry packets | `pending` records / scheduler | High; packets may be encrypted but reveal traffic metadata | Encrypt at rest; persist packet and ratchet state consistently |
| Received-message records | `received` records | High; may contain message content and identifiers | Encrypt at rest |
| XFTP/file transfer state and file root keys | `nativeFile` records and related queues | Critical | Encrypt at rest; MVP may disable file transfer |
| Profile and local preferences | `profile` record | Medium to high | Encrypt at rest if it contains private profile data |
| Draft text, recent message text, upload rows and attachment data URLs | `session-store.js` | High / Critical | Move into encrypted vault or disable persistence |
| Public record IDs and update timestamps | IndexedDB envelope index | Low but correlatable | Minimize; do not include contact names or message text |

The upstream session store explicitly writes drafts, recent message text and upload rows to `localStorage`. The main browser store defaults to `localStorage` and serializes queue/contact/ratchet/pending records as JSON. This is incompatible with the product's at-rest encryption requirement.

## Confirmed synchronous refactor surface

### `src/browser-simplex-store.mjs`

The current API is synchronous and uses a Storage-like backend:

- `save`, `load`, `list`, `scan`
- `delete`, `deleteWhere`, `deleteMalformed`
- `saveQueue` / `loadQueue` / `listQueues` / `deleteQueue`
- `saveContact` / `loadContact` / `listContacts` / `deleteContact`
- `saveRatchet` / `loadRatchet` / `deleteRatchet`
- profile helpers and pending-task helpers

The default constructor selects `localStorage` when present. The memory fallback is not a durable production backend.

### `src/browser-simplex-contact-client.mjs`

The contact client calls the store synchronously throughout its lifecycle. Reviewed call sites include queue/contact/ratchet reads and writes during invitation, acceptance, activation, suspension, deletion, send and receive flows (approximately lines 467–1360 in the reviewed snapshot). Examples:

- contact and queue creation: around lines 467–636;
- contact request/accept and ratchet restoration: around lines 667–896;
- ratchet and queue persistence after state changes: around lines 945–981;
- contact deletion and related received-record cleanup: around lines 986–1029;
- sending: ratchet state is saved before network send; on failure a retry task stores the already-encrypted packet (around lines 1068–1090);
- native file state: `nativeFile` records are persisted (around lines 1212–1360).

This is not a one-file adapter change. The client methods that read or write durable state must become asynchronous and every caller must await them. In particular, methods currently returning synchronous contact/profile values will need async signatures, and callers/UI/tests must be updated accordingly.

### `src/session-store.js`

The UI session store has synchronous `readSession`, `writeSession`, and `clearSession` methods backed by `localStorage`. It stores draft text, recent messages and upload rows. It must not remain an alternate plaintext persistence path. The preferred MVP is to move this state into the encrypted repository; if that cannot be done in the first slice, disable durable session persistence rather than writing plaintext.

## Required asynchronous repository contract

The candidate client should depend on a narrow interface, not on IndexedDB directly:

```js
await repository.get(type, id)
await repository.put(type, id, value)
await repository.putMany(records)
await repository.list(type)
await repository.scan(type)
await repository.delete(type, id)
await repository.deleteMany(records)
await repository.deleteWhere(type, asyncPredicate, options)
await repository.lock()
```

Contract rules:

1. Every method that touches durable state returns a Promise.
2. Values are decrypted only after an explicit unlocked session is established.
3. Every durable write is encrypted before IndexedDB receives it.
4. A lock clears the in-memory encryption key reference and all decrypted caches, closes the repository session and rejects subsequent reads/writes until re-unlocked.
5. Record type and record ID are included in authenticated additional data. A ciphertext cannot be moved to a different logical record and still decrypt.
6. Metadata listing exposes only opaque IDs and timestamps; no profile, contact name, message preview, or plaintext.
7. Batch writes encrypt first, then write all related envelopes in one IndexedDB read-write transaction.
8. Protocol operations that advance a ratchet must persist the new ratchet state and any retry packet/task in a single atomic batch before attempting network transmission. This prevents a crash from reusing an old sending state or losing the only retryable ciphertext.
9. A failed IndexedDB transaction must reject the protocol operation. Do not silently continue with an in-memory-only state transition.
10. Avoid long-lived decrypted object caches. If a cache is unavoidable for performance, it must be bounded, cleared on lock/page lifecycle events, and treated as sensitive memory—not as a security boundary against compromised same-origin JavaScript.

## What is now implemented in the plugin

The plugin's `PFCCVaultStore` already encrypts each JSON record with Web Crypto (PBKDF2-HMAC-SHA-256 and AES-256-GCM) before IndexedDB persistence. This is local at-rest encryption, not SimpleX transport or Double Ratchet encryption.

This branch now adds:

- `putMany(records, passphrase)`: validates unique record IDs, encrypts all records before opening a transaction, then writes all envelopes in one IndexedDB read-write transaction.
- `getMany(ids, passphrase)`: reads a group in one readonly transaction and decrypts the returned envelopes.
- `deleteMany(ids)`: deletes a group in one read-write transaction.
- `put`, `get`, and `delete` delegate to the batch methods.

These primitives make atomic multi-record persistence possible, but they are not yet an unlocked session manager or a drop-in implementation of the upstream store interface. The passphrase is currently supplied per operation; the dashboard's check record only verifies a passphrase and does not retain an unlocked key or create a SimpleX identity.

## Migration and lock rules

- Never silently import existing `simplex-web` localStorage records into the encrypted vault.
- If legacy records are detected, show an explicit, reviewed migration/export path; do not delete or rewrite them automatically.
- New installations must never create plaintext protocol records.
- Lock on explicit user action, logout, account switch, vault timeout and relevant page lifecycle events. Browser lifecycle events are best-effort only; they are not guaranteed.
- Coordinate tabs using a lock/lease mechanism and BroadcastChannel notifications. A second tab must not independently advance the same ratchet state.
- A passphrase-derived key must not be stored in localStorage, sessionStorage, WordPress, URL parameters or logs.
- JavaScript cannot guarantee reliable zeroization of immutable strings, garbage-collected objects or browser-managed Web Crypto key internals. Minimize plaintext lifetime and clear reachable references; do not promise forensic memory erasure.
- Backups and recovery are a separate feature. Do not imply that IndexedDB is a backup or that the passphrase can be recovered.

## Required tests before integration

1. No plaintext sentinel appears in IndexedDB records, localStorage, sessionStorage, logs or WordPress REST/database payloads.
2. Wrong passphrase and modified ciphertext fail closed.
3. Record type/ID substitution fails authentication.
4. Batch write either commits every related record or none.
5. Crash/failure around ratchet advancement cannot cause counter/key reuse.
6. Pending encrypted send packet and ratchet state survive reload together.
7. Duplicate delivery, retry, ACK and deletion remain idempotent.
8. Two tabs cannot mutate one contact ratchet concurrently.
9. Lock prevents all repository reads/writes until re-unlocked and clears caches.
10. Existing plaintext localStorage is not auto-imported or silently erased.
11. Browser quota, IndexedDB blocked/versionchange and transaction abort errors are surfaced.
12. Run browser tests against real IndexedDB implementations in supported browsers, not only a test double.

## Integration gate

Do not integrate this candidate into the WordPress plugin until all of the following are true:

- The asynchronous repository contract is implemented end-to-end; no synchronous plaintext store remains.
- All queue, contact, ratchet, pending, received and file-key state is encrypted at rest.
- The candidate passes two-way interoperability with official SimpleX clients, including receipts/ACKs, reconnect and duplicate delivery.
- PQDR support and protocol-version negotiation are verified against upstream implementation and vectors. The reviewed candidate explicitly lacks the native PQ ratchet path for newer versions.
- A WSS-compatible SMP endpoint and server identity verification are established.
- Independent security and AGPL-3.0-only legal reviews are complete.

Until then, the WordPress plugin remains an authorization/dashboard foundation with an encrypted local-record primitive—not a working SimpleX chat client.
