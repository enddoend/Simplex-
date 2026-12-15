# pF CC Encrypted Chat

A standalone WordPress plugin foundation for a future browser-based, SimpleX-protocol-based, end-to-end encrypted one-to-one chat product (development version 0.58.14).

> **Development status:** this repository is a work in progress. The current code provides a WordPress plugin entry point, a small database foundation, a public Creator directory, an authenticated account endpoint, a dashboard shell and CI checks. It does **not** yet provide working SimpleX messaging or claim production-grade end-to-end encryption.

## Requirements

- WordPress 6.5+
- PHP 8.1+
- MySQL/MariaDB with InnoDB support

## Install for development

1. Download or clone this repository.
2. Place the repository directory in `wp-content/plugins/`.
3. Activate **pF CC Encrypted Chat** in WordPress. Activation creates and publishes a page titled **VIP CHAT** containing the current `[pf_cc_chat]` shortcode.
4. Open **Pages → Chatten** (or use the Chatten link on the plugin admin screen). The `[pf_cc_encrypted_chat]` shortcode remains available as a backward-compatible alias. The dashboard shortcode asks visitors to log in before showing the account workspace.
5. Add `[pf_cc_creators]` to a public page for the Creator directory when needed.
6. Add `[pf_cc_creator_application]` to a logged-in page for Creator applications when needed.

The plugin creates its own `wp_pfcc_*` tables on activation. It does not write message bodies, private keys, identity secrets or invitation strings to WordPress.

## VIP CHAT page created on activation

On plugin activation, `PFCC_Activation::ensure_chat_page()` creates a published WordPress page titled **VIP CHAT**, with the `chatten` slug and the actual `[pf_cc_chat]` shortcode. The page ID is stored in a WordPress option, so reactivation does not create duplicates. If a page already uses the VIP CHAT slug but contains unrelated content, the plugin leaves it untouched and lets WordPress assign a safe alternate slug to its own page. If a matching Chatten shortcode page already exists, it is reused. On reactivation, the saved page is checked and repaired if needed: the title and published status are restored, and the real dashboard shortcode is appended if it was removed while preserving other page content. If page creation or repair fails, plugin activation and database setup are not rolled back; an administrator sees a notice explaining how to recover. The plugin admin screen links directly to the generated page.

## Browser security preflight

Before initializing the local vault, VIP CHAT checks that the page is running in a secure context (HTTPS or localhost), that the required Web Crypto primitives and IndexedDB are available, and gives a specific error if one is missing. Web Locks support is checked separately: browsers without it can still use the local vault, but the future ratchet engine will be disabled there until safe cross-tab coordination is available. This check is a local browser prerequisite only; it does not connect to an SMP relay or enable messaging.

## Creator directory\n\nThe `[pf_cc_creators]` shortcode renders a searchable, paginated public directory. Search is handled by the read-only REST endpoint and limited to 100 characters per request.\n\n## Creator application review\n\nThe WordPress admin menu **pF CC Encrypted Chat → Creator applications** lists pending requests. An administrator can reject a request or approve it with a numeric RCP membership-level ID. Approval is fail-closed: if `rcp_get_membership_level()` is unavailable or cannot return the selected level, no Creator profile is activated. A successful approval links the Creator to that exact level and publishes the profile. This still requires validation against the RCP version installed on the target site.\n\n## Subscriber–Creator contact lifecycle\n\nAuthenticated contact endpoints are available under `/wp-json/pfcc/v1/contacts`. A Subscriber may request a relationship only while holding an active RCP membership for the exact level assigned to the selected active Creator. The Creator may approve or reject a pending request, revoke an approved relationship, and the Subscriber may cancel a pending request. Both parties can view relationship metadata in the dashboard. WordPress stores consent and relationship state only; this does not create a SimpleX contact or authorize message transport. Membership is rechecked at request and approval time. Contact requests are throttled per Subscriber account. The participant contact listing computes a fresh membership gate for each approved relationship; expired or mismatched membership returns can_access_chat=false so the WordPress interface can block access without deleting contact metadata. The conversation panel now re-fetches the participant contact list and revalidates the exact relationship immediately before reading its local encrypted thread; if approval or membership access has changed, it removes the stale selector and refuses to open local history. This is a second client-side gate, not a replacement for server-side authorization on every future message operation.\n\n## Browser device enrollment\n\nVersion 0.9.0 adds authenticated device inventory and enrollment endpoints: `GET /devices`, `POST /devices/challenge`, `POST /devices/register`, and `POST /devices/{id}/revoke`. Enrollment accepts a P-256 public JWK and a Web Crypto ECDSA/SHA-256 signature over the server-issued challenge and device UUID. The challenge is account- and UUID-bound, expires after five minutes, is persisted in a dedicated database table, is consumed by a conditional SQL delete after signature verification, and challenge issuance is rate-limited. The dashboard now exposes browser registration and revocation after the local vault is unlocked. The browser helper at `assets/js/security/device-client.js` generates a signing key and stores its PKCS#8 private material only through the encrypted local vault repository; it imports the operational key as non-extractable before signing. This helper is loaded by the dashboard but is not yet exposed as a finished user-facing device setup flow.\n\nThe WordPress database stores only the device UUID and public JWK. In version 0.12.0, Creator application submissions and contact mutations now require a signed request from an active enrolled device. The browser signs a canonical `PFCC1` message containing the HTTP method, exact REST route, Unix timestamp, cryptographically random nonce and SHA-256 digest of the exact request body. The server checks the logged-in WordPress account, active device ownership, five-minute timestamp tolerance, body digest and P-256 ECDSA signature. Nonces are inserted under a unique (device_id, nonce_value) key before the route handler runs, rejecting duplicate submissions; expired nonce rows are removed by a daily WP-Cron task. The UI asks for the local vault passphrase when the user requests or changes a contact, and chooses only a key whose device UUID is listed as active for the current WordPress account.

The device signature is an additional authorization layer, not a replacement for WordPress cookie authentication or REST nonces. Device enrollment, inventory and revocation endpoints still use the WordPress session and REST nonce. Read-only contact listing also remains session-authenticated. The signed-request verifier is currently enforced for `POST /creator-applications`, `POST /contacts` and `POST /contacts/{id}/transition`.\n\n## SMP request correlation manager (0.29.0)\n\n`assets/js/protocol/smp-correlation-manager.js` allocates 24-byte random correlation IDs, tracks a bounded set of outstanding requests, resolves/rejects only matching responses, times out unanswered requests, supports per-request cancellation, and rejects all pending work when closed. It requires Web Crypto secure randomness and is intentionally not wired to the WSS transport yet. The caller remains responsible for framing, sending, interpreting router errors, and closing the manager when its transport session ends.\n\n## SMP transmission envelope codec (0.24.0)\n\n`assets/js/protocol/smp-transmission-codec.js` encodes and strictly parses the base SMP transmission envelope: length-prefixed authorization, optional service signature (enabled explicitly by the caller), 24-byte-or-empty correlation ID, entity ID, and opaque command bytes. The implemented profile uses the empty session identifier required by the v7+ wire form. The codec does not parse command grammar, create authorizations, verify signatures, perform router handshakes, or encrypt messages. Service-session parsing must be selected explicitly because the optional signature changes field boundaries.\n\n## SMP fixed-block codec (0.23.0)

`assets/js/protocol/smp-block-codec.js` encodes and validates the fixed 16,384-byte SMP transport block: a big-endian padded-length prefix, a transmission count, big-endian 16-bit transmission lengths, opaque transmission bytes, and `#` padding. The decoder rejects incorrect block sizes, invalid padding, zero-length/truncated transmissions, excess data and invalid counts. It does not parse or authorize SMP commands, perform router handshake/fingerprint checks, sign transmissions, or encrypt payloads. It is a byte-layout primitive only and is not connected to the WSS transport or chat UI.

## WSS transport boundary (0.22.0)

The browser code now includes a deliberately narrow binary WebSocket transport adapter at `assets/js/protocol/smp-wss-transport.js`. It accepts only credential-free `wss://` endpoints, transmits and receives bounded binary frames only, copies buffers at the API boundary, refuses text frames, and does not silently queue or retry packets. The adapter does not implement SMP framing, queue commands, server authentication/fingerprints, relay discovery, SimpleX agent state, cryptography, or reconnect policy. It is not wired into the dashboard and does not enable chat. A production integration must pin and verify approved relay endpoints and implement the exact versioned SMP protocol and cryptographic agent above this transport layer.

## Current endpoints

All endpoints are under `/wp-json/pfcc/v1/`.

| Endpoint | Access | Purpose |
|---|---|---|
| `GET /status` | Public | Reports which product layers are and are not configured |
| `GET /creators` | Public | Lists active public Creator profiles |
| `GET /me` | Logged-in | Returns the current WordPress account and Creator state |
| `POST /creator-applications` | Logged-in + active signed device | Submits a Creator application; does not grant Creator status |
| `GET /creator-applications/me` | Logged-in | Returns the current user's latest application |\n| `GET /contacts` | Logged-in participant | Lists contact relationships involving the current user |\n| `POST /contacts` | Logged-in Subscriber + active signed device | Requests contact with a Creator; exact active RCP level required |\n| `POST /contacts/{id}/transition` | Logged-in participant + active signed device | Approve, reject, revoke or cancel an authorized relationship |\n| `GET /devices` | Logged-in | Lists the current account's device metadata |\n| `POST /devices/challenge` | Logged-in | Issues a one-time P-256 enrollment challenge |\n| `POST /devices/register` | Logged-in | Verifies proof of possession and registers a public key |\n| `POST /devices/{id}/revoke` | Logged-in owner | Revokes one of the current account's devices |

WordPress cookie authentication and the REST nonce remain required. Contact mutations additionally require the enrolled-device signature described above. Other state-changing endpoints must be assessed individually and protected with capability checks, server-side membership checks, validation, rate limits and signed-device authorization where appropriate.

## Architecture decisions

- WordPress is the account, Creator directory, membership and access-control plane.
- The browser client is intended to own SimpleX identity material, encryption/decryption and local message history.
- WordPress and SMP relays must never receive plaintext message bodies or private identity keys.
- Browser-local identity and message storage is intended to use IndexedDB with encryption at rest.
- A Creator maps to one exact Restrict Content Pro membership level. A Subscriber must hold an active membership for that exact Creator level.
- A user may be both a Creator and a Subscriber.
- Membership expiry blocks this WordPress chat interface; it must not delete local identity material, contacts or history.
- The plugin must use the official SimpleX protocol semantics and a compatible upstream implementation; it must not invent protocol APIs or cryptographic primitives.

## Not implemented yet

- Restrict Content Pro adapter integration-tested against a real installed RCP version (a fail-closed adapter draft now exists).
- Administrators can approve or reject Creator applications. Approval requires the installed RCP API to return the selected membership level; Creator profile creation/update and application status transition run in one database transaction.
- Contact request/approve/reject/revoke lifecycle with exact membership enforcement and live membership gating on the dashboard.
- P-256 device enrollment and revocation with one-time challenge proof; signed-device authorization protects Creator application and contact mutations, while remaining state-changing routes still require individual policy review.
- Identity vault backup/recovery UX and full browser lifecycle integration.
- Complete official-compatible SimpleX browser agent, secure WSS transport, invitations and interoperable messaging.
- Live transport delivery, delivery receipt verification and reconnect logic. A durable local pending/outbox record and cross-tab ratchet lock primitive exist, but they are not yet driven by a live agent.
- Full WordPress/RCP integration tests, real-browser interoperability tests, independent security review and production release validation.

## Encrypted conversation batch storage

The local encrypted thread store now supports `appendMany(contactId, messages)` for bounded batches of up to 100 ciphertext records. It validates every record before writing, rejects duplicate IDs within a batch, deduplicates records already present in that contact's thread, enforces the 500-record retention ceiling, and commits all new records through the vault session's atomic `putMany()` operation while holding the per-contact exclusive lock. If atomic batch writes are unavailable, the operation fails closed. This is a storage primitive for future inbound/outbound batching; it does not connect the SimpleX inbound processor to the visible thread and does not add live message delivery or decryption.

## Vault panel lifecycle (0.21.0)

The dashboard now locks its local vault panel after five minutes without pointer/keyboard/touch activity, immediately when the page becomes hidden, and on page navigation/close. A regression test also verifies that a vault unlock attempted while the document is already hidden is immediately rejected and cannot leave an untimed unlocked panel. A same-account lock broadcast through `BroadcastChannel` also closes the panel in other tabs; account IDs are part of the channel namespace so unrelated WordPress users do not trigger each other's panel locks. The lifecycle controller removes the trusted-browser panel and clears visible passphrase fields when it locks, and the user must re-enter the local vault passphrase to unlock the panel again. If BroadcastChannel is unavailable, the local tab still locks on idle/visibility/pagehide, but other tabs cannot be notified.

**Security scope:** this is UI lifecycle hardening, not a cryptographic session-key zeroization guarantee. The current dashboard does not keep a live SimpleX agent key session open; each sensitive vault action still requests the passphrase separately. When the real agent session is integrated, its in-memory key handle must be connected to this lifecycle and independently tested for lock/in-flight-operation cancellation.

## Browser protocol repository (0.18.0)

The first engine-side storage adapter is now available at `assets/js/protocol/protocol-repository.js` as `PFCCProtocolRepository`. It exposes asynchronous typed operations for queue, contact, ratchet, pending, received, profile and session records. Logical record types are namespaced into opaque vault IDs; metadata listing exposes only IDs and timestamps. It delegates encryption and persistence to the existing Web Crypto + IndexedDB vault and requires atomic batch operations for multi-record state changes.

A ratchet update and its retry/outbox record can be submitted together with `putMany()`, which maps to the vault's encrypt-before-transaction batch write. Batch deletion also requires the vault's atomic delete operation. `scan()` decrypts only the selected record type; `deleteWhere()` is an explicit async read/filter/delete operation. The adapter is registered as a front-end dependency but is not yet connected to a SimpleX Agent Protocol implementation or the message UI. `ProtocolRepository.unlock(vaultStore, passphrase)` now opens a protocol-specific in-memory session through `VaultStore.unlockProtocolStore()`. The session derives a non-extractable AES-GCM CryptoKey from the salt in the authenticated `vault/check` envelope, verifies that check record, and exposes session-backed reads/writes without retaining the passphrase. Protocol records written through this session use the same vault key with fresh random IVs and record-ID-bound AES-GCM additional data. The vault check record is immutable through the session. Closing the repository invalidates the session key handle and closes the IndexedDB connection.

**Important limitations:** legacy records created by the original passphrase-per-record API are not transparently migrated into this session format; they remain readable through the original vault API. The in-memory key session is owned by one browser tab. A separate Web Locks primitive now serializes ratchet critical sections across tabs when called by the agent. The dashboard does not yet keep a live agent session alive or apply visibility/idle lock policy, and the repository is not connected to a live SimpleX transport or chat UI.

### Cross-tab ratchet lock primitive

Version 0.15.0 introduced `assets/js/protocol/ratchet-lock.js` as `PFCCRatchetLock`. It uses the browser Web Locks API to request an exclusive lock for a contact for the entire async operation. Contact identifiers are SHA-256 hashed before being used as lock names, so raw contact IDs are not placed in the browser lock namespace. The helper uses `ifAvailable` and fails closed if another tab owns the lock or if Web Locks is unsupported; it does not silently fall back to an unsafe localStorage mutex. The script is registered as a dashboard dependency. `ProtocolRepository.commitRatchetStep(contactId, lockManager, createStep)` now composes the lock and encrypted repository: it holds the per-contact lock while reading the current ratchet state, asking the caller to create the next state and already-encrypted pending packet, checking that the outbox ID is unused, and atomically persisting both records in one vault transaction. It returns the pending packet ID only after the durable commit. It deliberately does not send the packet; transport must pick up the durable outbox separately. The helper is still not called by a live SimpleX ratchet engine.

## SimpleX protocol work completed so far

- A minimal Chat Protocol `x.msg.new` text-event codec exists at `assets/js/protocol/chat-message.js`; it creates the 12-byte base64url message ID and compact JSON shape only. It does not encrypt or transmit.
- Protocol layer boundaries and implementation gates are documented in `docs/SIMPLEX-PROTOCOL-INTEGRATION.md`.
- The official `simplex-chat/simplexmq-js` project has been inspected as an upstream candidate. The reviewed source is an experimental SMP client/transport, not a complete browser Chat Agent; its current `ws://` transport URL is unsuitable for HTTPS pages. The official SMP server can optionally enable WebSocket transport, but public shared relay WSS availability is not verified. The reviewed JavaScript source does not demonstrate the required Agent Protocol, Chat Protocol lifecycle or PQDR coverage.
- The upstream source assessment and decision not to vendor it prematurely are documented in `docs/SIMPLEX-UPSTREAM-IMPLEMENTATION-REVIEW.md`.
- A browser vault repository now persists encrypted envelopes in IndexedDB through `assets/js/storage/vault-store.js`. Only record IDs and update timestamps are exposed by its listing API; values are decrypted only after a passphrase is supplied. The dashboard includes a separate local-vault initialization/passphrase-check panel; it does not retain the passphrase after verification or create a SimpleX identity. Existing encrypted records without a valid vault check marker are not overwritten during initialization. The underlying Web Crypto helper uses PBKDF2-HMAC-SHA-256 and AES-256-GCM. This is at-rest encryption only, not SimpleX protocol cryptography. The Node suite tests crypto tamper resistance and the IndexedDB repository using a test double.
- Node tests cover the Chat Protocol codec, vault crypto/storage and browser P-256 device enrollment proof.

## Security boundary

End-to-end encryption can protect message content from WordPress storage and relay operators only when the browser client uses a real, correctly integrated protocol implementation. It cannot fully protect against a compromised WordPress origin that actively serves malicious JavaScript to the browser. This threat must be included in the security model and deployment guidance.

Do not treat the current dashboard, REST endpoints or CI syntax checks as evidence that encrypted chat is operational.

## CI

GitHub Actions checks PHP syntax on PHP 8.1, 8.2 and 8.3, checks JavaScript syntax with Node 20, runs the Node unit-test suite for the protocol codec, browser capability checks, vault lifecycle, vault crypto/storage, device enrollment and request signing, and runs `tests/php/device-auth-test.php` on each PHP version. The PHP verifier tests exercise a valid P-256 signature, nonce replay rejection, short nonce rejection, revoked-device rejection, body tampering, expired requests, route substitution and invalid signatures. These focused tests cover the verifier in isolation; they are not a full WordPress/RCP integration test or an independent security audit.

## Development history ported from the ChatGPT design work

The earlier design work explored additional modules for:

- Creator/Subscriber dual-role dashboards and exact RCP-level authorization.
- Device registration challenges and signed API requests using P-256.
- An encrypted browser identity vault, IndexedDB storage, backup and restore.
- Contact workflow and out-of-band invitation transfer.
- Message outbox states, delivery receipts, reconnect/backoff and network monitoring.
- Audit metadata and transactional notification/outbox processing.

Those modules were discussed and drafted as separate code sketches in the conversation, but they were **not previously present as a single tested, integrated source tree**. They are therefore recorded as design backlog here rather than copied in as if they were ready-to-run code. They must be reimplemented or ported module-by-module against the actual classes and schema in this repository, with tests at each integration boundary.


## SMP response dispatcher (0.29.0)

`assets/js/protocol/smp-response-dispatcher.js` routes decoded transmission envelopes with a 24-byte correlation ID to the matching pending request managed by `smp-correlation-manager.js`. Envelopes with an empty correlation ID are delivered to a separate notification callback. Unknown or late response IDs are reported separately and do not resolve unrelated requests. Input bytes are copied defensively, and observer exceptions are isolated. The dispatcher deliberately treats command bytes as opaque: it does not parse SMP command semantics, verify service signatures, decrypt message bodies, or establish a router session. It accepts decoded envelopes; block framing and transmission decoding remain separate explicit steps.


## SMP response and error parsing (0.29.0)

The browser protocol layer now includes `smp-error-parser.js` for structured parsing of documented SMP error families and `smp-router-response-parser.js` for strict UTF-8 response classification. The response parser recognizes the supported router response tokens and delegates `ERR` frames to the dedicated error parser. Message delivery tokens are classified as notifications. Payloads remain opaque bytes/text at this layer: queue IDs, message IDs, timestamps, service signatures, cryptographic authorization and encrypted message bodies are not interpreted here. The parser is not yet connected to the WSS transport or a live SMP router. Its command allowlist must be kept aligned with the selected SMP protocol version.


## SMP commands and durable message acknowledgement (0.29.0)

The protocol layer adds `smp-command-builder.js` for exact PING and ACK command byte construction, and `smp-message-acknowledger.js` which persists a received message before sending ACK, deduplicates concurrent acknowledgements, and permits retry when sending fails. The router response parser allowlist has also been corrected against the current SMP specification (including LNK, INFO, ENDS, DELD and ALLS; command tokens such as PRXY are rejected as responses). The acknowledgement module requires caller-supplied durable persistence and transport callbacks; it is not wired to the app or live WSS connection. A transport failure after router acceptance can still make ACK outcome uncertain; the router's message ID and duplicate handling remain important.


## SMP transport handshake parser (0.29.0)

`smp-handshake-parser.js` validates the fixed 16,384-byte router hello block, the padded-length field, SMP min/max version range, session identifier and padding. It negotiates the highest compatible version and parses the optional post-handshake service response marker. Router certificate-chain and signed-key extension bytes are retained as opaque data only: no certificate path, fingerprint or signature verification is performed, and this parser MUST NOT be treated as an authenticated router handshake. The client hello is not yet generated or sent by the WSS transport.

The command builder now also supports exact SUB, GET and SEND command framing. SEND requires an already encrypted opaque message body and explicit notification flag; this module does not encrypt, sign, authorize, or construct the SMP message cryptographic envelope. These modules remain unconnected to the live transport.


## SMP queue lifecycle state machine (0.30.0)

`assets/js/protocol/smp-queue-lifecycle.js` provides a guarded local state machine for queue setup: idle → creating → awaiting IDS → queue created → subscribing → active, with explicit failed and ended terminal states. It accepts queue ID and server public-key bytes only after the caller has parsed and validated an IDS response, copies binary metadata defensively, and rejects out-of-order transitions. It does not create a queue, parse IDS, authenticate the router, establish cryptographic authorization, or subscribe over the network. The module is registered as a dashboard dependency but is not yet invoked by the UI or connected to WSS. Its tests cover state ordering, invalid transitions, defensive copies, malformed metadata and observer isolation.


## SMP keepalive manager (0.31.0)

`assets/js/protocol/smp-keepalive.js` is an injectable keepalive scheduler. It sends one PING at a time through a caller-supplied function, applies a bounded PONG timeout, retries after transient failures, resets the miss count after success, and stops after a configurable consecutive-failure threshold. Timers are injectable for deterministic tests and are cleared on stop. The module is registered as a dashboard dependency but is not started by the UI and is not connected to a live SMP session. The caller's `sendPing` promise must resolve only after the matching PONG has been validated by the SMP response/correlation layer; a mere successful WebSocket write is not a PONG.


## SMP wire pipeline (0.32.0)

`assets/js/protocol/smp-wire-pipeline.js` composes the existing fixed-block codec, transmission-envelope codec, correlation manager and response dispatcher. It can frame a caller-supplied command into one SMP transmission/block, send it through an injected transport, route correlated responses back to the waiting request, and deliver empty-correlation notifications separately. Malformed frames are rejected and reported without taking down the caller. Closing the pipeline rejects pending requests and closes the transport. The module is registered as a browser asset, but the dashboard does not instantiate it. It does not create the SMP client hello, authenticate a router, validate certificate fingerprints or service signatures, construct command authorization, parse command-specific response payloads, or encrypt chat messages. It MUST only be connected after a separately verified authenticated SMP session exists; the current code does not yet provide that session.

## Reconnect backoff policy (0.32.0)

`assets/js/protocol/smp-reconnect-policy.js` provides a bounded exponential retry-delay calculator with configurable symmetric jitter, deterministic random injection for tests, and strict input bounds. It is a policy primitive only: it does not automatically reconnect, retry commands, or replay pending messages. A future session supervisor must distinguish safe transport reconnects from commands whose delivery outcome is unknown, and must never blindly replay non-idempotent SMP operations.

**0.32.0 verification boundary:** unit tests cover byte framing, request/response correlation, notification routing, malformed-frame handling, pending-request cleanup and retry-delay calculations. These tests do not demonstrate interoperability with a live SMP relay or end-to-end encrypted chat.


## Session supervisor and outbox state (0.33.0)

`assets/js/protocol/smp-session-supervisor.js` adds a guarded session lifecycle: idle, connecting, transport open, handshake, authenticated, degraded, closing, closed and failed. Application code can assert the authenticated state before enabling SMP commands. This is a state guard only; it does not perform TLS, router fingerprint checks, service-signature verification or a cryptographic handshake.

`assets/js/protocol/smp-outbox-state.js` adds explicit delivery states and distinguishes a proven pre-send failure from an ambiguous outcome after a socket write. Ambiguous messages are not automatically retransmitted, avoiding accidental duplicate delivery. The state helper does not persist records itself; callers must atomically persist transitions in the encrypted protocol repository and only mark acknowledgement after validating the matching SMP ACK.

**0.33.0 boundary:** these are tested protocol primitives, not a live connection. The app still does not instantiate the wire pipeline or session supervisor. No real SMP router interoperability or E2EE messaging is claimed.


## Router trust evidence and authenticated command gate (0.34.0)

`assets/js/protocol/smp-router-trust-gate.js` introduces a fail-closed policy boundary for router authentication. It requires an expected SHA-256 fingerprint and two externally supplied cryptographic verifiers: one must validate the router identity/certificate chain and return the fingerprint actually verified; the other must validate the service signature over the protocol-defined handshake transcript. Only after both succeed does the gate issue opaque in-memory evidence tracked in a private WeakSet. Lookalike objects cannot be used as authentication evidence.

**Important limitation:** this module does not itself parse X.509 certificates, calculate a router fingerprint from a DER public key, validate certificate chains, or implement the SimpleX signature algorithm. Production use is blocked until those injected verifiers are implemented with reviewed, interoperable cryptography and tested against official SimpleX vectors. A callback returning `true` without doing the specified cryptographic verification is not acceptable.

`assets/js/protocol/smp-session-supervisor.js` now requires evidence issued by that trust gate before entering the authenticated state. `assets/js/protocol/smp-authenticated-command-gate.js` adds a command facade that checks the session supervisor before forwarding a request to the wire pipeline. Code must use this facade rather than holding a direct reference to the underlying pipeline; JavaScript module boundaries are not a security sandbox.

**0.34.0 verification boundary:** tests cover fingerprint matching, verifier failure, forged-evidence rejection, session authentication gating and command gating. They do not establish actual router trust until real cryptographic verifier implementations are supplied, and do not demonstrate live relay connectivity or E2EE messaging.


## Router pinning and handshake coordinator (0.35.0)

`assets/js/protocol/smp-router-pin-store.js` stores an expected SHA-256 router fingerprint in the encrypted browser protocol repository. First-time pinning requires an explicit caller-supplied out-of-band confirmation flag; an existing pin cannot be silently replaced, and a mismatch fails closed. This is a pin-storage and policy helper, not a user confirmation screen and not a fingerprint calculator.

`assets/js/protocol/smp-handshake-coordinator.js` coordinates the ordered lifecycle: open transport, enter handshake state, exchange handshake data, request router identity and service-signature verification from the trust gate, then authenticate the session only with opaque evidence issued by that gate. Failures close the transport and leave the session unauthenticated. The actual transport opener, SMP handshake exchange, certificate parser and cryptographic verifiers are injected dependencies and are not yet implemented by this module.

**0.35.0 verification boundary:** tests cover out-of-band pin policy, pin mismatch, handshake ordering, overlapping connection prevention and fail-closed cleanup. They do not constitute a live SMP handshake or prove that the current plugin can connect to a relay.


## Durable inbound message delivery and ACK recovery (0.37.0)

`assets/js/protocol/smp-inbound-delivery-ledger.js` adds a fail-closed inbound delivery helper. It accepts only a 24-byte SMP message ID and a non-empty byte-array message body (the encrypted SMP payload), acquires a cross-tab lock for that message, and atomically persists the ciphertext plus an `ack_pending` ledger record through the encrypted protocol repository before sending the SMP ACK. After the ACK sender reports success, it changes the ledger to `acknowledged`.

If the ACK send fails or its outcome is ambiguous, the durable `ack_pending` record remains and a later retry resends the idempotent ACK without inserting a second message. Already acknowledged duplicates are ignored. Reuse of a message ID with different ciphertext is rejected. The helper does not decrypt the message, parse SMP response framing, validate the SMP ACK response, or itself provide a transport. The injected `sendAck` callback must resolve only when the matching SMP ACK operation has been validated according to the protocol—not merely when bytes are written to a socket.

The helper is registered as a WordPress script dependency but is not yet connected to a live SMP session. Tests cover persistence-before-ACK ordering, retry after ambiguous failure, duplicate suppression, conflicting duplicate rejection and validation. These tests do not prove live relay interoperability or end-to-end encryption.


## Inbound SMP notification handling (0.38.0)

`assets/js/protocol/smp-inbound-notification-handler.js` adds a fail-closed dispatch layer between the router response parser and the durable inbound delivery ledger. It ignores correlated responses, delegates other notifications to a caller, and routes binary `MSG` notifications to the durable inbound delivery ledger. The parser reads the one-byte length-prefixed 24-byte router message ID and preserves the remaining router-encrypted delivery body as bytes; it does not coerce binary payloads to UTF-8. Text-shaped `MSG` frames are rejected. This framing follows the SMP v23 `message = "MSG" SP msgId encryptedRcvMsgBody` grammar. The handler keeps this router delivery ID separate from the higher-level chat `msgId`.

The WordPress script dependency graph now registers and enqueues both inbound components in order. Tests cover binary message routing, notification delegation, correlated response filtering, malformed frames, parser failures and vault/ledger errors. The inbound components remain building blocks; no live SMP socket or production message flow is connected yet.


## Binary SMP message delivery parsing (0.39.0)

The router response parser now handles SMP v23 `MSG` notifications as binary data. It validates the 24-byte length-prefixed router message ID, preserves the encrypted router-delivery body without text decoding, rejects truncated/oversized payloads and refuses the obsolete text-shaped mock form. The inbound handler passes that exact router ID and encrypted body into the durable encrypted-vault ledger. WordPress now registers the response parser and makes it a dependency of the inbound handler.

Protocol reference: [SimpleX Messaging Protocol v23 — Deliver queue message](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md#deliver-queue-message). The implementation parses the wire framing only; it does not yet decrypt the router layer, decrypt the sender-to-recipient E2EE layer, validate the inner agent envelope, or prove relay interoperability. The ACK callback still must be wired to the authenticated SMP session and should resolve only after the matching ACK operation is validated.


## Queue-bound inbound delivery and ACK (0.40.0)

The inbound notification handler now accepts decoded SMP transmission envelopes, not just a detached command byte array. It requires an empty correlation ID (notification semantics) and a recipient queue/entity ID of 16–24 bytes. For `MSG`, it passes the binary router message ID, encrypted router-delivery body, and exact recipient queue ID to the durable ledger. The ledger persists the queue context with the encrypted payload and invokes the ACK sender with `(queueId, messageId)`, so an ACK can be formed for the correct recipient queue. Duplicate message IDs presented under another queue are rejected.

This closes an important routing gap in the earlier helper API. The actual ACK command signer/session callback is still an injected dependency and is not yet connected to the live wire pipeline. Router-body decryption, sender-to-recipient E2EE decryption, agent envelope parsing, and real relay testing remain outstanding.


## Atomic inbound ratchet processing (0.42.0)

`ProtocolRepository.commitInboundRatchetStep()` adds the durable commit boundary after router delivery has been acknowledged. It acquires the per-contact cross-tab lock, verifies that the ciphertext and ACK ledger exist and that the delivery is acknowledged, then invokes an injected processing step. Only if that step returns both a next ratchet state and a decoded message record does the repository atomically persist the updated ratchet state, the decoded message record, and the ledger's `processed` status in one encrypted-vault batch.

If router authentication, agent-envelope validation, E2EE decryption, or ratchet processing throws, no ratchet state or plaintext record is committed; the original router ciphertext and acknowledged ledger remain available for a controlled retry/diagnostic path. Already processed deliveries are treated as duplicates. The repository method is an orchestration/storage boundary only: it does not implement any cryptographic primitive, authenticate the sender, or claim interoperability. Those functions must be supplied by a reviewed implementation of the negotiated SimpleX agent protocol and tested with official vectors before enabling live chat. The inbound commit boundary now also binds the encrypted router message, ACK ledger and delivery record to the same 24-byte router message ID and exact recipient queue ID; mismatched or legacy records without that binding fail closed rather than advancing ratchet state.
### SMP queue orchestration (0.45.0)

The browser-side queue controller now coordinates the authenticated request path for queue creation (`IDS`) and subscription (`SOK`) with the queue lifecycle state machine. It requires an explicitly supplied, protocol-reviewed CREATE command builder and IDS payload parser; it deliberately does not guess the SimpleX key/identifier encoding. Queue creation/subscription are not enabled by the UI and are not considered interoperable until the official SMP v23 test vectors and a real relay integration test pass.
### Inbound delivery ledger hardening (0.47.0)

The ACK ledger now retains the exact message and recipient queue identity after acknowledgement. This lets duplicate delivery checks validate queue binding even after the ACK transition. The binary `MSG` parser test also asserts rejection of text-shaped MSG frames. These changes are local protocol-boundary hardening; router-layer decryption, agent-envelope authentication and end-to-end ratchet decryption remain unimplemented.


## Inbound message processing coordinator (0.49.0)

The browser client now includes a fail-closed inbound processing coordinator. It binds a persisted SMP router message ID to its exact encrypted delivery and local contact, then delegates router-layer decryption, authenticated agent-envelope validation and E2EE ratchet decryption to an injected reviewed implementation. The protocol repository atomically commits the next ratchet state, decoded message record and processed delivery ledger. The coordinator deliberately does not implement or claim SimpleX cryptography itself; without the reviewed decryptor/validator it refuses to process messages.


## Compact chat workspace (0.50.0)

The authenticated dashboard shortcode now renders with the `pfcc-chat-compact` layout modifier. It reduces the workspace maximum width, outer padding, card spacing, notices and header spacing to make the chat shorter and denser on desktop and mobile. Mobile controls retain touch-friendly sizing and safe-area spacing. The Creator directory and application form keep their existing layout.


## Automatic Chatten page repair (0.51.0)

On the first administrator request after an upgrade, the plugin performs a one-time check that the generated Chatten page exists, is published, and contains the current `[pf_cc_chat]` shortcode. It does not require plugin deactivation/reactivation. A completion marker is stored only after successful repair; if WordPress cannot create or repair the page, the operation remains eligible for retry and the existing administrator notice is retained. This check does not overwrite unrelated page content.


## Guarded outbound message processor (0.52.0)

The browser protocol layer now has an outbound coordinator that requires an authenticated SMP session, a reviewed injected agent/E2E encryption implementation, a cross-tab ratchet lock and the encrypted protocol repository. It atomically commits the next ratchet state and encrypted pending packet before constructing and sending the SMP SEND command. It parses the binary router response and accepts only the SMP `OK` response as confirmation. If the connection outcome is ambiguous after transmission, the outbox is marked `unknown` and is not automatically retransmitted, avoiding accidental duplicate sends or unsafe ratchet reuse. This coordinator is not connected to the visible chat UI and does not itself implement SimpleX cryptography; those remain explicit integration and interoperability tasks.

The response handling follows the [SimpleX Messaging Protocol specification](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md), which defines `OK` as the successful command response.


## SimpleX agent envelope framing (0.53.0)

Added a bounded binary parser for the SMP agent protocol's versioned client-body envelope. It distinguishes confirmation (`C`), encrypted agent message (`M`), invitation (`I`) and ratchet-key (`R`) forms, validates version/type/length fields, parses invitation link lengths as network-order Word16, and preserves encrypted or PQ-dependent payloads as opaque bytes. The `M` encoder only frames already-encrypted ratchet bytes. This module does **not** implement NaCl router-body decryption, PQDR, Double Ratchet, or agent message sequencing and is not connected to the live chat UI.

Protocol basis: [SimpleX SMP agent protocol, version 7](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/agent-protocol.md), especially the decrypted client-body envelope grammar.


## Mobile-first and Retina baseline (0.54.0)

The frontend stylesheet now treats responsive layout as the default: fluid widths, small-screen single-column layouts, safe-area insets, 16px form text to avoid mobile browser zoom, 48px touch targets, reduced-motion support, and overflow-safe cards/forms. Vector UI assets are preferred so icons remain crisp on 2x/3x high-density displays. Raster images are constrained responsively and should be supplied at an adequate source resolution (ideally 2x the rendered CSS dimensions). No fixed device viewport or raster upscaling is assumed.

## SimpleX agent message header

Added a binary parser/encoder for the decrypted agent message header: the `M` envelope, 64-bit sequential agent message ID, length-prefixed previous-message hash, and command discriminator. It recognizes the protocol command families and validates `HELLO` and `EREADY` framing. It does not yet verify the previous-message hash chain, parse delivery receipt lists, implement PQDR/Double Ratchet, or connect to live SMP sessions. These functions must be completed and interoperably tested before live messaging is claimed.

Protocol reference: [SimpleX SMP agent protocol v7](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/agent-protocol.md).


## Agent message chain validation (0.56.0)

Added a fail-closed chain validator for parsed agent messages. It checks the exact expected unsigned 64-bit sequential message ID and compares the received previous-message hash against an expected hash supplied by the protocol-state owner. Comparison processes all bytes when lengths match. The validator does not invent or calculate the SimpleX hash algorithm: the caller must derive and persist the expected hash using the protocol-defined authenticated message representation. It does not mutate stored state and rejects sequence exhaustion. The module is registered in the browser asset graph after the agent message codec.

This is a validation boundary only. It is not yet wired into inbound/outbound processing, and no hash-chain interoperability claim is made until the official hash semantics and test vectors are implemented and verified.


### Exact agent message hash semantics

Upstream `simplexmq` source review confirms that the previous-message chain hash is SHA-256 over the exact serialized plaintext `AgentMessage` bytes (including the `M` envelope, message ID, previous-hash field and command payload), before Double Ratchet encryption. The receiver independently hashes the same decrypted serialized agent message. The browser parser now preserves those exact bytes, and the chain helper exposes Web Crypto SHA-256 plus a validate-and-hash operation. This computes the hash to be supplied as the next message's `previousHash`; it does not itself persist sequence/hash state or connect the inbound pipeline. Upstream implementation references: `simplex-chat/simplexmq/src/Simplex/Messaging/Agent.hs`, `encodeAgentMsgStr`, `storeSentMsg_`, `agentClientMsg`, and `checkMsgIntegrity`.


## Exact serialized-message integrity (0.56.0)

The agent-message parser now preserves a copy of the complete serialized `M` message bytes. The chain validator computes SHA-256 using Web Crypto over those exact bytes, verifies that the serialized ID and previous-hash bytes match the parsed header, checks that the previous hash is either empty (initial message) or a 32-byte SHA-256 digest, and returns the digest to be used for the next chain link. State persistence and pipeline integration remain separate tasks; this module does not independently advance or store a live connection's sequence state.


## Inbound agent-chain integration (0.57.0)

The inbound processor now requires a parsed agent message and the chain validator. It validates the agent message ID and previous-message hash against the contact's persisted chain state, calculates SHA-256 over the exact serialized plaintext message, and returns the next chain state. The encrypted protocol repository can initialize a chain from an explicitly supplied protocol-derived starting ID/hash; it refuses to reset an existing chain. During inbound processing, the next chain state is stored in the same encrypted batch as the updated ratchet state, processed message and delivery ledger. The processor fails closed if the chain state is absent or malformed.

This is an integration boundary, not a completed live inbound path: the SMP handshake/EREADY flow does not yet provision the initial chain state automatically, and the injected decryptor must still be backed by interoperable SimpleX router and E2E cryptography. No production E2EE or live-chat claim is made.


## Strict inbound chain-state requirement (0.58.0)

Inbound ratchet processing now refuses to run unless the contact has a persisted agent-message chain state containing an unsigned 64-bit next message ID, an empty initial previous hash or a 32-byte SHA-256 digest, and the declared SHA-256 algorithm. The repository checks this state before invoking the decryptor. A successful inbound step must return a valid next chain state, which is committed in the same encrypted batch as the new ratchet state, decoded message and processed delivery ledger.

The chain initializer validates the initial values, writes them under the contact-scoped encrypted session record while holding the cross-tab contact lock, and refuses to reset an existing chain. The initial ID/hash must come from a protocol-authenticated SimpleX session; this plugin does not yet provision it automatically from a live EREADY handshake. Missing or malformed state fails closed. This does not constitute completed live SimpleX interoperability or production E2EE.


### Vault typed-value serialization correction (0.58.1)

The typed-value deserializer now validates decimal BigInt payloads with the correct digit expression before constructing a BigInt. This fixes the CI-discovered failure when reopening a vault record containing protocol message IDs. The round-trip test covers BigInt, Uint8Array, ArrayBuffer and nested SHA-256 hash bytes. This remains local encrypted-vault serialization; it does not implement SimpleX transport or ratchet cryptography.


### Monotonic inbound agent-chain commits (0.58.2)

The encrypted protocol repository now independently enforces that each successfully processed inbound agent message advances the persisted unsigned 64-bit message sequence by exactly one. The next chain value must contain a 32-byte SHA-256 digest; empty hashes are permitted only for the explicitly initialized first-message state. A skipped, repeated, rewound or exhausted sequence fails before any ratchet, plaintext-message, delivery-ledger or chain-state record is committed. This is a repository-level invariant in addition to the agent-message validator, so a faulty injected decryptor cannot silently skip sequence positions. Tests cover sequence skipping and missing next-message digests. The implementation still depends on a reviewed SimpleX-compatible decryptor and does not establish live interoperability.


### EREADY ratchet re-synchronization validation (0.58.3)

The protocol layer now has a dedicated EREADY validator. It accepts EREADY only while an authenticated ratchet re-synchronization is pending and only when the message's 64-bit value exactly matches the expected last-decrypted external message ID supplied by the authenticated synchronization state. It returns a completion result without modifying the ordinary inbound agent-message sequence or initializing/resetting the SHA-256 chain. This distinction follows the upstream protocol definition: EREADY reports the last decrypted sender message ID after Double Ratchet re-negotiation; it is not itself a general-purpose first-message counter. The validator is an integration boundary and does not implement Double Ratchet or authenticate the synchronization state by itself.


### Atomic EREADY synchronization completion (0.58.4)

The EREADY path now has a repository-backed coordinator. It runs under the same cross-tab contact lock, requires a persisted pending synchronization record containing the expected authenticated last-decrypted external message ID, validates the parsed EREADY value, and atomically marks only that synchronization record complete. It also requires the ordinary agent-message chain to exist and validates its shape, but deliberately does not change its sequence or hash. The pending synchronization record must be created by the authenticated, reviewed ratchet engine; this plugin does not create or authenticate that evidence itself. The coordinator is registered as a browser asset but is not yet invoked by a live SimpleX ratchet implementation. No live interoperability or production E2EE claim is made.


The 0.58.5 EREADY preparation boundary adds an atomic beginAgentRatchetResync operation. It requires existing ratchet and ordinary agent-chain state, refuses to overwrite an already pending synchronization, and commits the ratchet transition plus the expected EREADY message ID in one encrypted-store batch under the contact lock. The caller must be the reviewed cryptographic ratchet engine and supply the explicit evidence marker; this marker is an integration contract, not cryptographic proof by itself. The coordinator exposes separate begin and process operations. No current UI or live protocol engine invokes these operations yet.


### Inbound EREADY control-message handling (0.58.6)

The inbound processor now recognizes a parsed EREADY control message after the injected authenticated decrypt/parse stage. It validates the embedded last-decrypted external message ID against the persisted pending synchronization record, while still validating and advancing the enclosing serialized agent-message sequence/hash as a normal authenticated agent envelope. The repository commits the ratchet state, processed ciphertext/ACK ledger, decoded control record, ordinary agent-chain successor and synchronization completion in one encrypted-store batch under the contact lock. A mismatch or missing pending synchronization aborts the whole batch. This is protocol orchestration only: the router decryptor and Double Ratchet implementation remain injected and are not supplied by this change.


### Ratchet synchronization state model (0.58.7)

Added a pure, tested state-transition module based on the upstream resynchronization RFC's final state model: RSOk, RSAllowed, RSRequired, RSStarted and RSAgreed. It models recoverable versus required desynchronization, local resync initiation, peer AgentRatchetKey receipt, self-healing on a successfully decrypted message, and application-send blocking while synchronization is required/started/agreed.

This module is deliberately not connected to the live message path yet. In particular, the existing EREADY repository path is not a complete implementation of the upstream AgentRatchetKey negotiation, X448/PQDR setup, SNTRUP761 KEM flow or role-dependent EREADY exchange. The conformance plan is in docs/technical/SIMPLEX-CRYPTO-PORTING-PLAN.md.


## Ratchet resynchronization send gate (0.58.8)

The outbound message processor now reads the contact's persisted ratchet synchronization record from the encrypted protocol repository while holding the same per-contact Web Lock used for the ratchet/outbox transaction. It refuses to encrypt, advance ratchet state, create an outbox packet or transmit an application message while synchronization is pending or the persisted state is RSRequired, RSStarted or RSAgreed. A missing legacy synchronization record is treated as RSOk; malformed state values fail closed. Tests cover pending synchronization, each blocking state and the healthy state. This is an orchestration guard only: it does not implement or authenticate the underlying SimpleX Double Ratchet/PQDR transition, and it does not make the chat engine live.


## SMP acceptance versus recipient delivery (0.58.9)

An SMP router `OK` response to `SEND` confirms acceptance by the relay/router; it does not prove that the recipient's client received or decrypted the message. The outbound processor now records `awaiting_ack` and returns `accepted_by_smp`, reserving `acknowledged` for a later authenticated Agent Protocol delivery acknowledgement. The packet is not eligible for automatic retransmission while awaiting that acknowledgement. Tests assert this distinction and prevent the previous false-positive delivery status. The complete authenticated recipient-delivery acknowledgement path remains a separate integration task.


## Agent Protocol v4 delivery-receipt parsing (0.58.10)

The agent-message codec now parses the A_RCVD (`V`) command according to the upstream SMP Agent Protocol v4 wire layout: a non-empty one-byte-counted list of receipts, each containing an unsigned 64-bit agent message ID, a non-empty short-string message hash, and a two-byte-length-prefixed opaque receipt-info field. It rejects truncation, duplicate message IDs, empty lists and trailing bytes. Parsing is deliberately separate from outbox mutation: the application must still correlate each receipt to its persisted outgoing agent message ID and cryptographic message hash before marking a message delivered. Receipt-info remains opaque and is not interpreted here.


## Authenticated A_RCVD correlation (0.58.11)

The outbound encrypted outbox can persist the contact-scoped SimpleX agent message ID and its 32-byte SHA-256 message hash when supplied by the reviewed agent encoder. The inbound path routes authenticated `A_RCVD` receipts to a dedicated correlation processor while retaining the existing per-contact lock. A receipt changes an outbox record to `acknowledged` only when both the contact and agent message ID match and the stored hash is byte-for-byte equal. Unknown IDs and hash mismatches are reported separately; they never acknowledge a packet. Receipt info remains opaque. The receipt processor does not authenticate its own input: it must only be called with receipts extracted from a successfully decrypted and validated Agent Protocol message.

If the encoder does not yet supply the external agent message ID and hash, the packet remains safely in `awaiting_ack`; no delivery confirmation is fabricated.


## Strict delivery receipt hash validation (0.58.14)

The A_RCVD parser and receipt correlator now require each message hash to be exactly 32 bytes, matching the SHA-256 digest calculated over the complete serialized SimpleX agent message envelope. Short, oversized, truncated, or otherwise malformed hashes are rejected before any outbox status can change. This is a validation constraint for receipt correlation; it does not replace authenticated decryption of the inbound agent message or implement the missing Double Ratchet/PQDR engine.


## PQDR ratchet header codec (0.58.15)

A dedicated binary codec now parses and encodes the SimpleX PQDR plaintext ratchet header. It validates the X448 public-key field boundary, the no-KEM / proposed-KEM / accepted-KEM marker state, the exact SNTRUP761 encapsulation-key (1158-byte) and ciphertext (1039-byte) sizes, 32-bit message counters, and the fixed 88-byte legacy / 2310-byte PQ padded header blocks. Malformed or trailing data is rejected.

This is a wire-format and validation component only. It does **not** generate X448 keys, run SNTRUP761 encapsulation/decapsulation, derive ratchet keys, encrypt/decrypt messages, or establish interoperability with the official SimpleX client. Those cryptographic operations remain blocked until a reviewed and tested browser/WASM implementation is integrated.


## Fail-closed E2EE cryptographic backend contract (0.58.16)

A browser-side adapter contract now defines the primitive boundary expected from a reviewed WASM/native cryptographic backend: X448, SNTRUP761, HKDF-SHA512, AES-256-GCM, and a cryptographically secure random source. It validates the protocol-specific key, shared-secret, ciphertext, IV, tag, and output sizes; requires an explicit successful backend self-test before any primitive can be called; and refuses unknown algorithm profiles or use after teardown.

This module is an integration boundary, **not a cryptographic implementation**. It does not contain X448 or SNTRUP761 code, does not claim a provider has been audited, and is not connected to message encryption yet. No fallback to WebCrypto curves or a different KEM is permitted. A vetted, reproducibly built WASM backend and official SimpleX test vectors are still required before E2EE can be enabled.


## PQDR KEM negotiation state machine (0.58.17)

The browser client now has a separate fail-closed state transition validator for the three wire-level KEM header states. It keeps classical/no-KEM sessions classical, moves a received proposal into an awaiting-peer state with an explicit encapsulate-and-reply action, and accepts an accepted-KEM header only when the local state records a matching pending KEM private key. It rejects unexpected no-KEM downgrade headers unless the connection policy explicitly allows disabling PQ, and rejects peer PQ parameters when local policy has PQ disabled.

This is a state/policy validator only. It does not generate or retain private keys, encapsulate or decapsulate, derive ratchet keys, or advance encrypted message chains. The returned actions must be completed by the reviewed cryptographic backend and an atomic encrypted ratchet-state transaction before this can be considered operational PQDR. See the official [SimpleX PQDR specification](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/pqdr.md) for the three KEM states and the parallel KEM/DH ratchet design.


### PQDR header validation hardening (0.58.18)

The KEM transition validator now independently validates the complete decoded header metadata before any transition: maximum E2E version is an unsigned 16-bit value, the DH public-key field is a bounded non-empty byte string, and both message counters are unsigned 32-bit values. This duplicates critical boundary checks intentionally so the state machine cannot be called with a partial or forged object that bypassed the wire codec. It remains a validation/policy layer, not an implementation of X448, SNTRUP761 or the Double Ratchet.


## Restrict Content Pro access gate tests

The RCP adapter in `includes/class-pfcc-membership.php` grants access only when the current WordPress user has an active RCP membership whose object type is `membership` and whose object ID exactly matches the Creator's configured membership level. Unexpected API shapes, missing methods, thrown exceptions, inactive memberships and mismatched users or levels all fail closed. The standalone regression suite is `tests/php/membership-adapter-test.php` and is included in the PHP 8.1–8.3 CI matrix. This test suite verifies the adapter contract with controlled API doubles; it does not replace an integration test against the actual RCP version installed on the target WordPress site.


## Encrypted local conversation thread repository

Version work adds `assets/js/storage/encrypted-thread-store.js`, a browser-side repository that requires an already-unlocked encrypted vault session and a caller-supplied exclusive per-contact lock. It stores ciphertext bytes and bounded delivery metadata in the vault, deduplicates message IDs, applies a constrained delivery-state transition graph, and caps each local thread at 500 retained records. The module is registered as an app dependency. It is a storage layer only: it does not encrypt messages itself, decrypt message bodies, connect to an SMP relay, or make the UI send messages yet. The SimpleX crypto/transport engine must supply ciphertext and authenticated delivery events before this repository can be used for live conversations.


### Authenticated thread delivery-state gate

The encrypted thread store now refuses to mark a message `received` or `acknowledged` unless its injected `verifyReceipt` callback accepts the supplied receipt for the exact contact, message ID and target state. Local transitions such as `queued` to `sent` remain available to the outbound worker. This callback is a trust boundary: production wiring must connect it only to the reviewed SimpleX Agent Protocol receipt processor, never to UI input or a client-supplied boolean. The unit tests exercise both rejection and acceptance paths with a verifier fixture; they do not constitute live SMP interoperability evidence.


## Fail-closed conversation presentation

The browser UI layer now includes `assets/js/ui/thread-view.js`. It accepts bounded ciphertext records and requires an injected SimpleX-compatible decryptor before displaying any message. Without that decryptor it renders an explicit unavailable notice and never displays ciphertext. Decrypted message text is assigned through DOM `textContent` (not HTML parsing), delivery labels are selected from a fixed allowlist, and the newest 100 messages are the maximum rendered window. Decrypted output is staged and committed to the DOM only after the entire visible batch decrypts successfully, so a failed authentication/decryption does not leave a partial conversation visible. This is a presentation boundary, not a cryptographic implementation or live chat integration.


## Vault session lifecycle binding

The dashboard now opens a dedicated `unlockProtocolStore()` session after the passphrase check succeeds. The in-memory non-extractable key session is retained only while the vault is unlocked in the current tab. Manual lock, inactivity timeout, page hiding, navigation, or a matching lock broadcast from another tab clears the UI's session reference and closes the session (including its IndexedDB owner connection). Unlocking again reopens the database and creates a fresh key session. This wires the existing lifecycle controller to the encrypted protocol-store boundary; it does not create a SimpleX identity, decrypt chat messages, or enable relay transport.


## Membership-gated local conversation panel

The unlocked dashboard now queries the existing contacts endpoint and lists only contacts with approved status and the server-provided can_access_chat === true flag. It creates a local encrypted-thread repository over the active vault session and uses the Web Locks-backed per-contact exclusive lock. Selecting a contact reads only that contact's bounded local ciphertext thread. Empty threads show an explicit empty state; non-empty threads are passed to the fail-closed thread renderer, which refuses to expose content until a compatible SimpleX decryptor is injected. Locking the vault removes the panel and closes the backing session. This UI does not send messages, establish SimpleX connections, or treat client-side contact filtering as an authorization boundary; WordPress remains responsible for server-side access checks.


## Authenticated inbound-to-thread bridge

`assets/js/protocol/smp-inbound-thread-bridge.js` provides a narrow integration boundary between a future official-compatible SimpleX agent and the encrypted local thread store. It accepts bounded batches, validates contact/message binding and ciphertext metadata, requires an injected verifier for every envelope, and stages the complete batch before calling the store's atomic `appendMany()`. If any envelope fails authentication, ratchet verification, binding, ciphertext equality or timestamp validation, no record from that batch is written. The bridge itself implements no cryptography and deliberately does not trust an `authenticated` flag from the network; production must inject a verifier backed by the reviewed SimpleX protocol/crypto implementation. Tests use verifier fixtures and do not establish live SimpleX interoperability.


## Atomic inbound ratchet-to-thread persistence

The inbound processor can now optionally receive the WordPress relationship ID as `threadContactId`. When the reviewed decryptor returns the original authenticated E2EE message ciphertext as `threadCiphertext`, the protocol repository writes the ciphertext-only conversation record in the same IndexedDB batch as the ratchet state, SimpleX agent-chain advancement, processed router record and delivery ledger. The encrypted thread repository uses the same `simplex/thread/{contactId}/{messageId}` key namespace, so the normal conversation reader can retrieve these records from the unlocked vault. If either the WordPress contact ID or authenticated thread ciphertext is missing or invalid, the transaction is rejected and the ratchet is not advanced.

This is a persistence integration point, not an active live-message feature: the browser app does not yet supply `threadContactId` to a running inbound agent, and the production decryptor must explicitly return the exact E2EE ciphertext before decryption. Router-layer ciphertext must not be substituted for the E2EE message ciphertext. Existing unit tests use controlled decryptor fixtures and do not prove SimpleX interoperability.


## Atomic authenticated delivery receipt batches

The Agent Protocol `A_RCVD` receipt processor now stages every matched outbox update and commits the complete receipt batch through the encrypted protocol repository's atomic `putMany()` operation. A failed IndexedDB transaction therefore cannot leave only some messages marked as acknowledged. Contact, unsigned 64-bit agent message ID and exact SHA-256 hash correlation remain mandatory; unmatched and hash-mismatched receipts do not alter the outbox. This processor still accepts only receipts extracted from an authenticated and decrypted SimpleX Agent Protocol message—the module does not authenticate network input itself.
