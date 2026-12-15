# SimpleX protocol integration notes

This document records the protocol boundary for pF CC Encrypted Chat. It is based on official specifications and upstream source review. It is not a claim that the plugin already implements the SimpleX stack.

## Normative references

- [SimpleX Chat Protocol](https://github.com/simplex-chat/simplex-chat/blob/stable/docs/protocol/simplex-chat.md)
- [SimpleX Chat Protocol JTD schema](https://github.com/simplex-chat/simplex-chat/blob/stable/docs/protocol/simplex-chat.schema.json)
- [SimpleX Messaging Protocol (SMP)](https://github.com/simplex-chat/simplexmq/blob/master/protocol/simplex-messaging.md)
- [SMP Agent Protocol](https://github.com/simplex-chat/simplexmq/blob/master/protocol/agent-protocol.md)
- [Post-quantum Double Ratchet (PQDR)](https://github.com/simplex-chat/simplexmq/blob/master/protocol/pqdr.md)
- [SMP security and threat model](https://github.com/simplex-chat/simplexmq/blob/master/protocol/security.md)
- [Official SimpleXMQ reference implementation](https://github.com/simplex-chat/simplexmq)
- [Official JavaScript SMP client project](https://github.com/simplex-chat/simplexmq-js)

Upstream protocol documents evolve. Before release, record the exact upstream commits/revisions implemented and run interoperability tests against a compatible reference client.

## Protocol layers

The integration must preserve the separation between these layers:

1. **Chat Protocol**: application-level events such as `x.contact`, `x.info`, `x.msg.new`, `x.msg.update` and `x.msg.del`. The JSON message schema is defined by the upstream JTD schema.
2. **SMP Agent Protocol**: duplex connection lifecycle, invitation/join handshake, queue management, delivery sequencing, message integrity and end-to-end ratchet management. The documented API includes operations such as `createConnection`, `joinConnection`, `allowConnection`, `sendMessage`, `ackMessage` and `subscribeConnection`; the protocol document explicitly says the API list is informational and the exact API is implementation-specific.
3. **SMP**: unidirectional queues, router command authorization, encrypted message envelopes and transport security.
4. **Cryptographic state**: per-connection key agreement and ratcheting. The agent specification describes an additional post-quantum Double Ratchet layer (PQDR) and separate per-queue encryption. This state must be owned by the trusted client-side agent implementation.

A Chat Protocol JSON object is **not encrypted by itself**. Serializing an `x.msg.new` event does not provide confidentiality, authenticity, replay protection, forward secrecy or post-quantum security.

## Official JavaScript source assessment

The official `simplex-chat/simplexmq-js` repository is a real upstream project, but its reviewed `v5` tree describes itself as under construction and implements a limited JavaScript SMP client/transport. It is not the full SimpleX Chat browser agent.

The reviewed source implements a browser-native WebSocket transport, but `SMPTransport.connect` hard-codes `ws://` and defaults to port 80, so it is blocked as mixed content from an HTTPS WordPress page. The official SMP server can enable a WebSocket listener with `websockets: 443`, but the documented example leaves this off; availability on shared public relays is not established. The JavaScript source does not demonstrate the complete Agent Protocol, Chat Protocol contact/message lifecycle or PQDR implementation required here. Its package declares AGPL-3.0-only. It must not be bundled or treated as the chat engine without a pinned-source review, configurable WSS transport with fingerprint verification, complete protocol layers, interoperability tests and license review.

The detailed upstream source assessment and decision not to vendor it prematurely are in [SIMPLEX-UPSTREAM-IMPLEMENTATION-REVIEW.md](SIMPLEX-UPSTREAM-IMPLEMENTATION-REVIEW.md).

## Browser security boundary

The SMP Agent Protocol states that its API does not provide security between the agent and client; the reference model assumes the agent executes in a trusted, secure environment. For this product, the agent and its persistent cryptographic state therefore must remain in the browser trust boundary. WordPress must not proxy plaintext Chat Protocol payloads or hold private keys, ratchet state, invitation secrets or decrypted history.

This also means a compromised WordPress origin can serve malicious JavaScript that steals plaintext or keys. Browser-side encryption does not defend against an actively compromised application origin. Production deployment needs a documented origin/script supply-chain threat model, strict CSP, minimal third-party scripts and a reproducible, reviewed client build.

## Chat Protocol text message shape

A new text chat item uses the application-level event shape:

```json
{"event":"x.msg.new","msgId":"<12-byte-base64url>","params":{"content":{"type":"text","text":"hello"}}}
```

The `msgId` is 12 cryptographically random bytes encoded as unpadded base64url. The message object is application plaintext intended to be passed to a conforming local agent API. It must never be posted to a WordPress endpoint.

The small codec in `assets/js/protocol/chat-message.js` only constructs this schema-shaped object. It does not encrypt, authenticate, ratchet, queue, transmit or persist it.

## Browser-local vault

A separate helper at `assets/js/storage/vault-crypto.js` encrypts JSON records for local-at-rest protection with Web Crypto (PBKDF2-HMAC-SHA-256 and AES-256-GCM). It is deliberately not a SimpleX protocol implementation and must not be used to wrap, replace or alter SimpleX wire-protocol cryptography. An encrypted IndexedDB repository now persists these envelopes locally. Its metadata listing returns only record IDs and timestamps. The dashboard includes a first-use initialization and passphrase-verification panel, but does not retain the passphrase after verification or create a SimpleX identity. Existing encrypted records without the vault check marker are not overwritten. Backup/recovery, passphrase-change workflow, session-key management, multi-tab coordination and lifecycle handling remain to be implemented.

## Typed asynchronous protocol repository (plugin v0.15.0)

The plugin now includes `assets/js/protocol/protocol-repository.js`, exported as `PFCCProtocolRepository`. It is a narrow asynchronous adapter over the encrypted vault, not a SimpleX protocol implementation.

Supported record types are `queue`, `contact`, `ratchet`, `pending`, `received`, `profile` and `session`. The adapter maps each logical type and ID into a namespaced vault record ID, rejects traversal/control characters and duplicate batch keys, and keeps type boundaries when listing or scanning records. Listing returns only opaque record IDs and update timestamps.

A protocol state transition that must persist both new ratchet state and an already-encrypted retry packet can use one `putMany()` call. The adapter requires the vault's atomic `putMany` and `deleteMany` operations; it fails closed rather than degrading batch deletion to non-atomic individual deletes. All durable record contents continue to pass through the vault's AES-GCM at-rest encryption before IndexedDB persistence. This AES-GCM layer is storage protection only; it does not replace SMP encryption or the SimpleX Double Ratchet.

Current limitation: the adapter passes the vault passphrase into each operation because the existing vault API derives a key per operation. It does not retain the passphrase or a derived key. `lock()` closes the IndexedDB handle and rejects subsequent operations. Before a live agent can use this repository, the project still needs a dedicated unlocked session backed by a non-extractable in-memory CryptoKey, bounded plaintext state, lock lifecycle handling, and cross-tab mutual exclusion for each contact ratchet. The adapter is registered as a front-end script dependency but is not connected to transport or the chat UI.

## In-memory vault key session (plugin v0.14.0)

The local vault now supports `VaultStore.unlockProtocolStore(passphrase)`. It reads the encrypted `vault/check` envelope, derives a non-extractable AES-256-GCM CryptoKey from that envelope's PBKDF2 salt, and authenticates the check record before returning a session-scoped storage facade. The passphrase is not retained by the facade. The key remains inside the Web Crypto implementation and is not exportable through the API.

The session facade supports asynchronous get/put/list and atomic batch writes/deletes. New protocol records use the session key, fresh random 96-bit IVs, and record-ID-bound AES-GCM additional authenticated data. It refuses to overwrite or delete `vault/check`. `ProtocolRepository.unlock(vaultStore, passphrase)` is the intended entry point; `repository.lock()` invalidates the session and closes the IndexedDB connection.

This session format is intentionally separate from legacy vault records, which were encrypted with a newly derived key and salt per record. Legacy data is not silently rewritten. Existing code may continue to read those records through the original passphrase-based vault API; a deliberate, crash-safe migration will be required if old records need to be moved into the protocol session format.

This is not yet a complete agent session lifecycle. There is no cross-tab exclusive ratchet lock, visibility/idle lock policy, bounded plaintext cache, or UI ownership integration. Until those are implemented, do not run a live ratchet through multiple tabs or treat this storage layer as a complete SimpleX agent.

## Cross-tab ratchet serialization

The browser now has a small helper at `assets/js/protocol/ratchet-lock.js`, exported as `PFCCRatchetLock`. It requires the Web Locks API and Web Crypto. For each contact it hashes the local contact identifier with SHA-256 and requests an exclusive `ifAvailable` lock, held until the supplied asynchronous operation settles. A competing tab receives an explicit busy error; unsupported browsers fail closed rather than using a localStorage-based mutex. Raw contact IDs are not used as lock names.

`ProtocolRepository.commitRatchetStep(contactId, lockManager, createStep)` now composes the lock and storage transaction. It acquires the per-contact lock, reads the current ratchet record, invokes the caller to calculate the next state and already-encrypted outbox packet, rejects a reused pending ID, and writes the new ratchet state plus pending packet in one encrypted IndexedDB transaction. It returns the pending ID only after the durable commit. It intentionally does not send the packet; transport must later claim and deliver the durable outbox. The helper is not yet called by a live SimpleX ratchet implementation. Browser crash/recovery and network handoff semantics still need explicit design and tests.

## Direct SMP command envelope validation

The browser frame session now applies the narrow direct-command envelope policy before encoding any outbound transport block. The policy checks command class against the transmission authorization and queue/entity ID: `PING` is unsigned and has no queue ID; `NEW` is authorized and has no queue ID; recipient commands require recipient authorization and a 16–24-byte queue ID; `SKEY` and `SEND` use sender queue identity, with the initial `SEND` authorization exception kept explicit. Unknown command tags and unsupported envelope classes are rejected before a block is written.

This is structural policy enforcement only. It does not generate or verify Ed25519/Curve25519 signatures, prove possession of private keys, validate command-specific payload grammar, or establish router interoperability. The policy must be checked against the pinned SMP protocol revision before release. The command argument codec remains deliberately incomplete and rejects grammars it does not yet parse.

## Outbound command argument checks

The frame-session boundary now runs the bounded argument decoder for the command forms it fully understands before a transport block can be written. It enforces exact empty argument bodies for `PING`, `SUB`, `GET`, `OFF`, `DEL`, `QUE`, and `LDEL`, and validates the one-byte length-prefixed message ID form for `ACK`. Unsupported command argument grammars are not interpreted by this decoder; their command-envelope policy remains separate. The session currently invokes this decoder only for the explicitly supported subset, so this is not a complete SMP command parser.

## Implementation gates

Do not enable the chat UI until all gates are met:

- Select and pin an upstream browser-native agent implementation with a documented, compatible API and a compatible license.
- Prove SMP router transport compatibility using secure WSS/TLS from HTTPS pages, including server authentication and protocol version negotiation; do not assume public SMP relays support WSS.
- Verify Chat Protocol version and JTD schema compatibility with a reference SimpleX client.
- Demonstrate invitation, handshake, bidirectional messaging, queue rotation, reconnect, acknowledgements and ratchet resynchronization.
- Verify Double Ratchet/PQDR support and negotiated downgrade/upgrade behavior; do not silently fall back to weaker crypto.
- Store agent state and local chat history through the encrypted IndexedDB repository; define backup/recovery, passphrase change and multi-tab locking.
- Add protocol test vectors, fuzzing of untrusted inbound events, interoperability tests and an independent security review.
- Review all upstream license obligations before bundling or modifying upstream source.

## Current status

The plugin currently has no SimpleX agent, no production-ready SMP transport, no cryptographic ratchet and no end-to-end messaging. The Chat Protocol codec is a schema helper only. The official JavaScript SMP project has been assessed but is not yet suitable to enable as this product's complete browser engine. The local vault helper and IndexedDB repository provide at-rest encryption and local persistence only. WordPress endpoints remain account/application functions and must not become a message transport.


## Browser capability preflight (plugin v0.18.0)

The dashboard now runs a small browser capability check before opening the local vault. It requires a secure browser context (HTTPS or localhost), Web Crypto operations used by the vault (PBKDF2 key derivation, AES-GCM encryption/decryption, digest and secure randomness), and IndexedDB. The UI reports the specific missing prerequisite instead of surfacing an opaque storage exception. Web Locks is checked separately: if unavailable, local vault use remains possible, but future ratchet operations are explicitly marked unavailable in that browser because cross-tab mutual exclusion cannot be guaranteed. This is a prerequisite check only; it does not prove that a browser can interoperate with an SMP server.


## Ratchet synchronization conflict handling (2026-12-15)

The local synchronization state helper models the Agent's answered-ratchet-key cases separately. If a key arrives while local state is `RSAgreed` and the authenticated Agent metadata contains an answered-key hash, the state moves to `RSRequired`. If local state is `RSStarted` and an answered-key hash is present, the state moves to `RSAgreed` only when the hash matches the locally pending X3DH ratchet keys; an unmatched hash leaves the state at `RSStarted`. An answered-key hash received in other states does not falsely mark the connection agreed. Without an answered-key hash, a valid received ratchet key follows the reply-key path and moves to `RSAgreed`. Application sending remains prohibited in `RSRequired`, `RSStarted` and `RSAgreed`; the Agent can reset synchronization after a successfully authenticated/decrypted Agent message according to its own receive path.

The helper's `answeredKeyHashPresent`, `answeredKeyHashMatched` and `authenticated` fields are **integration assertions**, not cryptographic proofs. They must be constructed only by a reviewed, in-process SimpleX Agent adapter after parsing and authenticating the relevant Agent/ratchet result and, for a started ratchet, comparing the hash against the pending local ratchet keys. They must never be populated from WordPress REST input, SMP router payload fields, browser UI state, or arbitrary application callbacks. The present plugin does not yet contain that trusted Agent adapter, so these transitions are currently state-machine logic exercised by unit tests, not a live protocol security guarantee.

Upstream review references: `src/Simplex/Messaging/Agent.hs` (ratchet key selection, `notifyAgreed`, synchronization reset) and `src/Simplex/Messaging/Agent/Protocol.hs` (`RatchetSyncState` and crypto-error mapping) in the official [simplexmq repository](https://github.com/simplex-chat/simplexmq). The upstream implementation also prohibits application sends while state is `RSRequired`, `RSStarted`, or `RSAgreed`. Keep this behavior covered by protocol-state and outbound-send tests.


## Browser Agent adapter boundary contract

The new `assets/js/protocol/smp-agent-adapter-contract.js` module defines the minimum interface expected from a future browser-native SimpleX Agent adapter. It requires a plain object with own data-property metadata (`protocolFamily`, `transport`, pinned `sourceRevision`, and `buildId`) and own function-valued methods for connection lifecycle, contact creation, encrypted send/receive, and acknowledgement. Accessor-backed and inherited adapter members are rejected without invoking getters.

The facade only permits credential-free `wss://` relay endpoints and only accepts bounded non-empty `Uint8Array` packets through `sendEncrypted`; it copies packet bytes before handing them to the adapter. This is a transport/API boundary, not a transport implementation: it does not open sockets, implement SMP/Agent Protocol, encrypt messages, authenticate received events, or verify the claimed source revision/build ID. Those claims require a separately pinned, reproducibly built and reviewed adapter plus cryptographic interoperability tests. The facade's metadata is descriptive and must never be treated as proof that an adapter is trusted.


### Adapter connection lifecycle guard

The adapter facade now owns a minimal lifecycle state (disconnected, connecting, connected, disconnecting). Data-plane calls (createConnection, sendEncrypted, receive, acknowledge) fail closed unless the WSS connection has completed successfully. Concurrent connects to the same normalized relay share one in-flight promise; a competing relay is rejected. A failed connect returns the facade to the disconnected state so a caller may retry. Disconnect disables new data-plane calls immediately and waits for an in-flight connect to settle before invoking the adapter's disconnect method.

This is lifecycle coordination at the facade boundary only. It does not prove that the underlying adapter has authenticated the relay, that a receive operation is cryptographically authenticated, or that disconnect cancels an adapter's in-flight receive/network operation. The concrete adapter must define and test those transport semantics. The facade also does not serialize application sends or implement reconnect/backoff policy.


The lifecycle guard also treats failed disconnect cleanup as a `faulted` condition: reconnect attempts are rejected until a subsequent disconnect cleanup succeeds. If disconnect is requested while connect is pending, the facade waits for that attempt, invokes adapter cleanup even if connect failed, and preserves the original connection error for the caller. This prevents a new connection from racing with unfinished cleanup. These rules coordinate the facade only; adapter-specific socket teardown still requires its own tests.


## Browser WSS transport primitive

`assets/js/protocol/smp-wss-transport.js` provides a narrow browser WebSocket transport primitive. It accepts only credential-free `wss://` endpoints, requests binary `ArrayBuffer` frames, rejects text and oversized frames, copies inbound and outbound frame bytes, enforces a configurable outbound `bufferedAmount` ceiling, and closes the socket if the frame consumer throws. Observability callback failures are isolated so they cannot interrupt transport state transitions. Connection timeout, socket errors and close events update the exposed transport state.

This module is deliberately not an SMP client or Agent Protocol implementation. It does not serialize SMP commands, parse router responses, authenticate relay identity beyond the browser's TLS/WebSocket origin validation, implement queue handshakes, acknowledgements, retries or message sequencing, or provide end-to-end encryption. It is not yet wired into the Agent adapter facade or plugin UI. A conforming protocol codec/agent must own those responsibilities and be tested against an upstream reference implementation.


### WSS transport race and backpressure hardening

The browser transport now ignores late `open` events after a timed-out or locally closed connection attempt, preventing a rejected connection promise from being followed by an incorrectly reopened transport. Socket errors after an established open state trigger a controlled close. The outbound backpressure check includes the size of the frame being added (`bufferedAmount + frameBytes`), not only the bytes already queued. If an inbound frame handler returns a promise that rejects, the transport closes rather than leaving an unhandled rejection. Regression tests cover these cases. These changes harden the transport primitive only; they do not add SMP framing or Agent semantics.


## SMP transport block codec (2026-12-15)

`assets/js/protocol/smp-transport-block-codec.js` implements only the outer fixed-size SMP transport-block envelope described in the SMP specification: a 16,384-byte block, a big-endian Word16 unpadded payload length, a one-byte transmission count, and repeated big-endian Word16 transmission lengths followed by opaque transmission bytes. The remaining outer block bytes must be the specified `#` padding. The parser rejects wrong block sizes, invalid lengths, empty or truncated transmission entries, count mismatches, trailing payload bytes and invalid padding. Both directions copy byte arrays and the encoder enforces the one-byte count and block capacity limits.

This is framing validation, not a complete SMP implementation. It does not parse authorization, correlation IDs, entity IDs, SMP commands or router responses; it does not create signatures/authenticators, verify router identity, perform the TLS 1.3 transport handshake, negotiate ALPN, or encrypt/decrypt SMP envelopes. It is not yet connected to the WSS transport primitive. SMP itself is transport-agnostic and specifies ordered reliable byte-stream semantics; the reference transport described in the specification is TLS over TCP, while WebSockets are only a possible alternate transport and require compatible router support. A browser WSS connection cannot be assumed to work with arbitrary public relays.

Reference: [SimpleX Messaging Protocol, “SMP Transmission and transport block structure” and “Transport connection with the SMP router”](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md).


## SMP transmission envelope codec

The module `assets/js/protocol/smp-transmission-codec.js` now encodes and decodes the transmission envelope after the outer transport-block length/count framing. It handles the length-prefixed `shortString` fields for authorization, optional service signature, correlation ID and entity ID, while preserving the remaining command bytes as opaque data.

The current upstream SMP specification omits the transport `sessionIdentifier` from the wire body; it is bound to the transport connection and is not serialized into the transmission body. The codec therefore does not accept a caller-supplied session ID field. Correlation IDs are validated as either empty (router notifications) or exactly 24 bytes. Service signatures are an explicit service-auth context (`{ serviceAuth: true }`) because their optional presence cannot be inferred safely from the byte stream alone; callers must know whether the transport is a service session. Authorization and entity IDs are not interpreted as queue IDs or verified cryptographically.

The codec rejects malformed short-string lengths, truncated fields, invalid correlation ID sizes, missing command bytes, oversized short strings, inherited/accessor-backed fields and accessor-backed options. It does not parse individual SMP commands, calculate authorizations, verify signatures/authenticators, correlate responses, negotiate SMP versions, or implement queue lifecycle. The source reference for the envelope grammar is the official [SMP transmission and transport block structure](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md#smp-transmission-and-transport-block-structure).


## Composed SMP frame codec

`assets/js/protocol/smp-frame-codec.js` composes the fixed-size transport-block codec with the transmission-envelope codec. `decodeBlock()` validates the outer 16,384-byte block and then parses every contained transmission; `encodeBlock()` serializes each envelope before assembling the fixed-size block. The composition is all-or-nothing: a malformed transmission rejects the block decode rather than returning a partial list. Service-signature parsing remains an explicit caller-supplied context. The frame codec still treats command bytes as opaque and does not authorize, authenticate, decrypt, correlate, or execute commands. It is not yet wired into WSS transport or a live Agent session.


## SMP command and router-response tag dispatch

`assets/js/protocol/smp-command-tag-codec.js` now recognizes the current upstream SMP client command tags and router response tags from `Simplex.Messaging.Protocol`. It returns the tag, upstream party classification, and a defensive copy of the opaque bytes after the first ASCII-space separator. It rejects unknown tags, lowercase/non-ASCII tag bytes, empty tags, and a trailing separator with no payload. Command and response registries are deliberately separate, so a router response cannot be mistaken for a client command.

This is a tag discriminator only. It does not parse or validate the command-specific ABNF arguments, enforce version-dependent command forms, verify cryptographic authorization/signatures, validate party-to-entity binding, correlate response IDs, or implement router state transitions. Those checks must be added before any command is sent or trusted. The tag list is based on the upstream `simplex-chat/simplexmq` `src/Simplex/Messaging/Protocol.hs` command and `BrokerMsgTag` definitions.

## Protocol version and service-auth note

The transmission envelope follows the upstream transport grammar: an authorization shortString, an optional service-signature shortString only in service-auth sessions when authorization is non-empty, then the authorized body. The current transport session identifier is empty on wire; correlation ID, entity ID and command follow within the authorized body. When service-auth context is active, the optional service signature field is still represented as a shortString even when its value is absent (zero length). The codec requires the caller to supply this context; it cannot safely infer it from bytes alone.


## Transport-agnostic SMP frame session

`assets/js/protocol/smp-frame-session.js` connects the frame codec to a deliberately narrow block-transport adapter contract: own data methods `sendBlock`, `setReceiver` and `close`. Outbound transmission envelopes are encoded as a complete fixed-size block before handoff. Inbound blocks are fully decoded and all response tags validated before a single frozen response batch is delivered to the consumer. Invalid block framing, malformed transmissions, unknown/non-response tags, transport send failures, or consumer exceptions move the session to a failed state and close the adapter. Options and transport methods reject accessor-backed/inherited properties.

The adapter contract requires a reliable, ordered transport that preserves one complete 16,384-byte SMP block per receive callback. This module does not itself implement a TCP/TLS byte stream, WebSocket framing, SMP TLS handshake, router certificate pinning, reconnect/retry, queue sequencing, response correlation, command authorization, or E2EE. In particular, it must not be connected directly to a generic WebSocket endpoint unless a separately reviewed relay adapter proves that the endpoint provides the required SMP block framing and ordering semantics.


## SMP request/response correlation ledger

`assets/js/protocol/smp-response-correlation.js` adds a bounded in-memory ledger for request/response correlation. A caller registers a 24-byte transmission correlation ID, the exact allowed router response tag set, and optionally the expected entity ID before sending. The frame session exposes `registerRequest()` and `cancelRequest()`; each inbound response is classified as a matched response, an unsolicited notification (empty correlation ID), or an unmatched response. A matched entry is consumed once. Duplicate IDs, unexpected response tags, and mismatched non-empty entity IDs are rejected; the ledger is capped at 4,096 pending requests by default and is cleared when the session closes or fails.

This ledger does not create or authenticate correlation IDs, infer which response a command should produce, implement command-specific state transitions, or persist pending operations across reloads. The caller must register the correct expected response tag(s) from the SMP command semantics and cancel or rebuild pending state after a disconnect. Unmatched non-empty IDs are surfaced as unmatched rather than treated as authenticated responses. Empty-correlation router notifications remain separate from request responses and must pass their own queue/agent authorization and integrity checks before being acted upon.


## Direct SMP command envelope policy

The helper `assets/js/protocol/smp-direct-command-policy.js` checks a deliberately narrow set of direct SMP transmission-envelope rules taken from the SMP command specification:

- `PING` is unsigned and has no queue/entity ID.
- `NEW` is a creator-side queue-creation command, authorized by the newly supplied recipient key, and has no queue/entity ID.
- Recipient queue commands (`SUB`, `KEY`, `RKEY`, `LSET`, `LDEL`, `NKEY`, `NDEL`, `GET`, `ACK`, `OFF`, `DEL`, `QUE`) require authorization and a 16–24 byte queue ID.
- `SKEY` requires authorization and a 16–24 byte sender queue ID.
- `SEND` requires a 16–24 byte sender queue ID and a trusted per-queue state resolver: it must be unsigned while the queue is unsecured and authorized after the queue is secured.

The helper rejects unknown command policies rather than guessing. It validates envelope presence/shape and enforces the `SEND` authorization mode returned by a trusted per-queue state resolver. It does **not** verify signatures, prove that the resolver is backed by authenticated Agent state, establish queue ownership, or authenticate router responses. Those checks belong to the trusted Agent implementation and command-specific state machine. The frame session invokes the policy before transport writes, but is not connected to a live SMP router or Agent.


## Bounded SMP command argument parsing

The `assets/js/protocol/smp-command-argument-codec.js` parses a bounded subset of command grammars:

- No-argument forms: `PING`, `SUB`, `GET`, `OFF`, `DEL`, `QUE`, `LDEL`, `NDEL`.
- `ACK`: one non-empty SMP `shortString` message ID, encoded as a one-byte length followed by exactly that many bytes.
- `KEY` and `SKEY`: one non-empty length-prefixed X.509 public-key byte sequence.
- `RKEY`: a non-zero one-byte key count followed by exactly that many non-empty public-key `shortString` values.
- `NKEY`: exactly two non-empty public-key `shortString` values (notifier authorization key and recipient notification DH key).
- `SEND`: the outer command grammar `notificationFlag SP smpEncMessage`; the flag is exactly `T` or `F`, followed by one ASCII space and a non-empty encrypted-message byte sequence capped at 16,048 bytes.

The `SEND` check validates only the outer flag/separator/body boundary and size. It does not parse the encrypted public header, nonce, confirmation/client-message layout, padding, authenticate the sender, or decrypt the E2E payload. The initial unsigned confirmation exception is now bound to the trusted per-queue state resolver: unsecured queues permit only unsigned `SEND`; secured queues require authorization. The resolver must be supplied by the reviewed Agent layer. Unsupported `NEW`, key-bearing, and variable-length link/notification command grammars remain rejected by this decoder. The parser is a validation layer, not a live SMP Agent or transport.


## SMP queue creation and short-link argument parsing

The command argument codec now parses the current SMP `NEW` and `LSET` grammars instead of treating them as unsupported opaque commands.

- `NEW` parses both X.509 length-prefixed recipient public keys; the optional router basic-auth flag/password; `S` or `C` subscription mode; optional messaging/contact queue-request data; `Word16`-length encrypted fixed/user link data; and optional notification public keys.
- `LSET` parses the link ID followed by the two `Word16`-length encrypted link-data fields.
- Optional sections are represented explicitly as `null` when absent. Invalid flags, truncated lengths, invalid queue-request types and trailing bytes are rejected.
- The frame session now runs the argument parser for `NEW` and `LSET` before encoding or writing an outbound block.

This remains structural parsing only. The codec does not validate that supplied key bytes are valid X.509 encodings, verify key ownership or signatures, generate encrypted link data, create queues on a router, or implement the SMP Agent connection lifecycle. `NEW` authorization still has to be generated by a trusted cryptographic implementation using the private key corresponding to the supplied recipient authorization public key. The parser follows the official SMP v23 grammar; deployments must pin and test the exact protocol revision they support.

Reference: [official SMP specification, Create queue command and Set short link](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md#smp-commands).


## SEND authorization is bound to per-queue security state

The direct SMP command policy no longer treats SEND authorization as generically optional. A frame session must be configured with a synchronous `getQueueSecurityState(queueIdCopy)` resolver supplied by the reviewed Agent/queue-state layer. The resolver must return exactly `unsecured` or `secured`; missing, unknown, asynchronous, or malformed results fail closed.

- `unsecured`: only an unsigned initial confirmation SEND is permitted.
- `secured`: SEND must carry authorization.
- A signed SEND against an unsecured queue and an unsigned SEND against a secured queue are rejected before transport writes.
- The queue ID passed to the resolver is a defensive byte copy, not the transmission's mutable buffer.

This is a trust-boundary contract, not an Agent implementation. The resolver is security-critical: it must derive state from persisted queue lifecycle and verified protocol events, not from caller-supplied transmission fields or an unverified UI flag. The current frame session cannot itself prove that the resolver is honest or that an authorization cryptographically matches the queue key. Until the reviewed Agent implementation supplies this resolver, SEND remains disabled. SMP permits unsigned initial confirmation only before sender-queue security and requires authorization after securing; it rejects the inverse combinations. See the [official SMP send and sender-secure specification](https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md).


## Verified sender-queue security-state registry

The browser protocol layer now includes `assets/js/protocol/smp-queue-security-state.js` (`PFCCSmpQueueSecurityState`). It is loaded as a WordPress front-end dependency and maintains an in-memory, per-sender-queue lifecycle used by the strict SMP `SEND` policy.

The registry accepts only three authenticated event classes: `sender_queue_created` (initial `unsecured` state), `sender_queue_secured` (one-way transition to `secured`), and `sender_queue_deleted` (tombstone; the queue ID cannot be reused within the registry lifetime). Each event must carry a 16–24-byte queue ID, a positive monotonically increasing sequence number, and a bounded non-empty proof byte string. Replayed/out-of-order events, illegal transitions, malformed events and concurrent state races are rejected. Queue state lookup is synchronous, so it can be supplied to the outbound frame-session `getQueueSecurityState` resolver.

**Critical trust limitation:** the registry requires an injected asynchronous `verifyEvent` function and changes state only when that function returns exactly `true`. This module does not itself implement SMP signature verification, router identity verification, durable event sequencing, or Agent event authentication. The verifier must be part of the reviewed Agent implementation and must verify the proof against the correct queue keys and authenticated router/session context. Do not pass an application/UI callback or data derived from WordPress REST. State is currently in memory and resets on reload; it is not production queue persistence. Until a real verifier and durable authenticated event source are integrated, this registry is a tested state-management primitive, not proof of a secure live queue.


## Persistent sender-queue security state

The sender-queue registry now accepts an unlocked encrypted `PFCCProtocolRepository` through its `repository` option. When configured, it restores namespaced queue lifecycle records before enabling synchronous lookups; callers must await `state.ready` before creating an SMP frame session that uses `state.getState` as its `getQueueSecurityState` resolver.

Authenticated transitions are written to the repository's `queue` record type before the new state is published to synchronous readers. The records contain a schema version, queue ID, lifecycle state and monotonic event sequence. Deleted queues are persisted as tombstones so a browser reload does not make an old queue ID reusable. The repository is the existing encrypted protocol-store facade, so these records use the vault's at-rest encryption; they are not sent to WordPress.

Per-queue event application is serialized across asynchronous verification and persistence. A failed verifier or failed vault write leaves the in-memory state unchanged. A malformed, duplicate or inconsistent persisted record causes restoration to fail closed instead of silently resetting the queue to an unsecured state.

The registry can still be created without a repository for isolated unit tests, but that mode is memory-only and must not be used for a production Agent. Persistence does not authenticate events by itself: the injected verifier must still validate each event against the real queue keys and authenticated router/Agent context. The repository currently provides browser-local encrypted storage, not cross-device synchronization or a cryptographic trust root.


Persistent queue mode also requires a cross-tab lock manager and a message invalidation channel. Before applying a lifecycle event, the registry re-reads that queue's encrypted record while holding the queue-specific exclusive lock, preventing a stale tab from overwriting a newer sequence. Cross-tab messages carry only a queue-key invalidation signal; they are never accepted as authoritative state. A tab receiving an invalidation returns an unknown state to the synchronous SEND gate until it refreshes the encrypted record under the lock. The caller must provide a shared Web Locks-backed lock manager and a same-origin BroadcastChannel (or an equivalent channel with the same delivery semantics). Without both, persistent mode is rejected at construction.


**Important limitation:** BroadcastChannel invalidation is a cache-safety aid, not a transactional guarantee. A tab can terminate after committing IndexedDB state but before its invalidation message is delivered. Therefore this synchronous cache-backed SEND gate is not yet sufficient for multi-tab production use. Before production, outbound SEND must participate in a cross-tab queue lease/lock or use an asynchronous authoritative state check that is atomic with the send decision. Until then, persistent queue-state mode is a tested storage/state primitive, not a complete multi-tab security boundary.


## Atomic outbound SEND gate at the frame transport boundary

`assets/js/protocol/smp-queue-send-gate.js` now exposes an asynchronous queue-specific gate. It acquires the same `smp-queue-<queue-key>` cross-tab lock used by persistent queue lifecycle updates, then reads the authoritative encrypted queue record while holding that lock. Missing, malformed, deleted, or unknown records fail closed. The gate checks that unsecured queues use unsigned SEND and secured queues use authorized SEND.

`PFCCSmpFrameSession` accepts this adapter as `queueSendGate` and exposes `sendWithQueueGate()`. A block containing SEND can no longer be written through the legacy synchronous `send()` method. The asynchronous path validates the command and envelope, obtains the gate, confirms the authoritative state, and calls the actual transport `sendBlock()` before releasing the queue lock. Mixed-queue or mixed-authorization SEND blocks are rejected.

This closes the prior time-of-check/time-of-use gap at the frame-session boundary, provided the lifecycle registry and SEND gate share the exact same cross-tab lock manager and encrypted repository instance. It does not yet prove that the browser Agent caller constructs and supplies these dependencies correctly, nor does it authenticate the SMP authorization bytes or queue-state event proofs. The Agent integration must wire the same lock manager/repository into both components and must use `sendWithQueueGate()` for every SEND path. Direct calls to the transport adapter outside the frame session remain outside this guarantee. Live relay interoperability and cryptographic verification remain unimplemented.


## Enforcing the queue gate in the connection runtime and wire pipeline

The atomic queue gate is now passed from `PFCCSmpConnectionRuntime` into `PFCCSmpWirePipeline`. The pipeline identifies the outbound SMP command tag and refuses every `SEND` request when no gate is configured or when the sender queue ID is outside the 16–24 byte range. With a gate configured, it creates the wire block, acquires the queue gate, checks that authorization presence matches the authoritative persisted queue state, and only then calls the transport's `send()` while the gate callback is still executing. Gate or transport errors reject the request promise; a denied SEND does not write a frame.

This moves enforcement beyond the standalone frame-session helper to the actual runtime pipeline used by `sendRequest()`. It remains an injected dependency: the browser application must instantiate the queue state registry and SEND gate with the same encrypted protocol repository and cross-tab lock manager and pass that gate into the connection runtime. If it does not, SEND fails closed. This code does not add a live SimpleX Agent, authenticated event verifier, or real relay interoperability.


The connection runtime also checks the SMP command tag before delegating to the wire pipeline. An authenticated runtime refuses `SEND` immediately when no asynchronous queue gate has been injected. The wire pipeline repeats this check and holds the gate through the transport write. This gives two enforcement points along the supported runtime path; it does not protect code that deliberately bypasses the runtime and accesses the raw transport directly.


## SEND cancellation during shutdown

The wire pipeline re-checks its closed state immediately before the transport write inside the queue-gate callback. If shutdown occurs while a SEND is waiting to acquire the queue lock, the correlation manager rejects the pending request and the later gate callback cannot write to the transport. A gate rejection likewise rejects the pending request and leaves the transport untouched. Tests cover both delayed lock acquisition during close and gate failure. The queue lock must still be implemented as a correctly serialized cross-tab lock by the injected lock manager.


## Preventing cancelled and timed-out SEND writes

Correlation requests now expose a read-only live `isPending` state. The wire pipeline checks that state immediately before every transport write, including inside the asynchronous queue-gate callback. Therefore a SEND cancelled by its caller, expired by its request timeout, or rejected during shutdown cannot be written later merely because it eventually acquires the queue lock. This does not cancel a lock acquisition already in progress; it ensures the callback cannot write after the associated request has settled.


## Binding correlated responses to their originating entity

A correlation ID now optionally carries an expected entity ID in the pending-request record. The wire pipeline supplies the outbound transmission's entity ID when allocating the request. When a response arrives, the correlation manager compares the response entity ID against the stored copy before settling the promise. A response with a missing or different entity ID is treated as unmatched and leaves the original request pending for its valid response or timeout. This prevents a correctly shaped but misrouted response from settling a request belonging to another queue. It is correlation binding, not cryptographic authentication of the router or response.


## Immutable upstream revision pinning for the browser Agent adapter

The browser adapter contract accepts only a 40–64 character hexadecimal upstream commit identifier in `sourceRevision`. Mutable labels such as `main`, `stable`, or release tags are rejected. This prevents a deployment from describing a moving branch or tag as a pinned upstream implementation. The value is still metadata supplied by the adapter package: it does not prove that the shipped bundle was built from that commit. Release automation must independently verify the source checkout, build provenance and reviewed artifact digest before production use.


### Agent adapter shutdown ordering

The browser adapter contract stops admitting new data-plane operations as soon as
disconnect begins. It waits for operations already admitted through the wrapper
to settle before invoking the underlying adapter's disconnect method. A rejected
in-flight operation does not prevent transport cleanup. Calls made after shutdown
starts are rejected. This protects the wrapper's lifecycle ordering; it does not
provide cancellation for a hung Agent operation, so the reviewed Agent must expose
bounded operation timeouts and its own transport shutdown guarantees.

## Browser Agent registration boundary

The browser application may load the adapter contract without having a usable
SimpleX Agent implementation. The registry is a separate fail-closed boundary:
it exposes no Agent while provenance is being checked and accepts only a
contract-valid adapter after an injected asynchronous verifier returns the
literal boolean `true`.

The verifier is a security-critical integration supplied by the reviewed
build/loader. It must independently validate the fetched or bundled artifact
against a trusted release manifest (including a cryptographic digest and the
immutable upstream source revision). Adapter self-reported metadata and
caller-provided evidence are not proof of provenance. A verifier that merely
checks metadata, returns a truthy value, or trusts the adapter itself is not
sufficient for production.

The registry intentionally does not instantiate or connect a transport, create
identities, or claim interoperability. No production verifier or reviewed
upstream Agent artifact is currently bundled. Until those exist, the application
must keep live chat disabled. Registration is single-instance; failed
verification resets to empty, while failed disconnect retains a faulted state
and blocks replacement until cleanup is resolved.


### Agent operation shutdown ordering
The browser adapter facade closes its admission gate synchronously when
`disconnect()` is called, snapshots all previously admitted data-plane
operations, waits for them to settle (success or failure), and only then calls
the underlying Agent disconnect method. This prevents transport teardown from
racing an already admitted send, receive, connection-creation, or receipt
operation. It does not cancel a hung operation; the reviewed Agent integration
must enforce bounded operation timeouts and deterministic transport cleanup.


The registry also re-checks the adapter's own immutable identity fields
(protocol family, transport, source revision, and build ID) after asynchronous
provenance verification and immediately before wrapping. This rejects a
time-of-check/time-of-use substitution where a mutable adapter changes its
claimed build or upstream revision while the verifier is running. The check
does not replace cryptographic artifact verification by the trusted loader.


The provenance boundary snapshots all six required Agent method references
before verification and compares them again after verification. A method swap
during the asynchronous verification window is rejected before the adapter
contract is created. This binds the verified identity to the exact callable
surface that will be wrapped; it does not prove the code behind those functions
is trustworthy unless the verifier authenticates the actual loaded artifact.
