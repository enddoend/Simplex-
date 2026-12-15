# SimpleX cryptography porting plan

Status: architecture audit. This document does not implement production cryptography.

## Upstream source baseline

This audit is pinned to SimpleXMQ commit 81da81c90c2c6889937968bcce7d90b324b7d2f8. Re-audit against the exact upstream commit selected for each release; do not infer compatibility from a moving stable or master branch.

- [Ratchet implementation](https://github.com/simplex-chat/simplexmq/blob/81da81c90c2c6889937968bcce7d90b324b7d2f8/src/Simplex/Messaging/Crypto/Ratchet.hs)
- [Agent protocol types and codecs](https://github.com/simplex-chat/simplexmq/blob/81da81c90c2c6889937968bcce7d90b324b7d2f8/src/Simplex/Messaging/Agent/Protocol.hs)
- [Agent protocol specification](https://github.com/simplex-chat/simplexmq/blob/81da81c90c2c6889937968bcce7d90b324b7d2f8/protocol/agent-protocol.md)
- [Ratchet resynchronization RFC](https://github.com/simplex-chat/simplexmq/blob/81da81c90c2c6889937968bcce7d90b324b7d2f8/rfcs/standard/2026-03-09-resync-ratchets.md)
- [SimpleXMQ project layout and build guidance](https://github.com/simplex-chat/simplexmq/blob/81da81c90c2c6889937968bcce7d90b324b7d2f8/contributing/PROJECT.md)

## Findings that constrain implementation

1. The audited upstream source declares E2E encryption version **3** as current and minimum supported. Its source comments identify version 3 as PQDR.
2. The ratchet implementation is parameterized over the DH algorithm and the connection protocol uses X448. It includes the post-quantum SNTRUP761 KEM (Simplex.Messaging.Crypto.SNTRUP761.Bindings) as part of PQ ratchet setup and subsequent KEM state.
3. The ratchet is not just a message counter plus AES-GCM. Upstream maintains root/chain/header keys, sender and receiver ratchet states, KEM state, message counters, previous-chain counters, skipped-message keys, associated data, version negotiation and padded encrypted headers. The audited source sets a maximum of 512 skipped messages in one decrypt path and a maximum stored skipped-key count of 2000.
4. Upstream rcEncryptHeader, rcEncryptMsg and rcDecrypt are stateful protocol operations. A browser implementation must match their wire encodings, padding, associated data, state transitions and error behavior.
5. SNTRUP761 is backed by upstream native bindings. A browser build needs an audited and tested WebAssembly-compatible implementation of the same KEM and exact byte-level behavior; substituting a different PQ KEM is not SimpleX wire compatibility.
6. The upstream project is AGPL-3.0-only. Any reuse, port, linked WASM module, distribution and corresponding-source obligations require a deliberate license review before shipping.

## Two encryption layers must remain separate

- **SMP queue encryption** protects traffic at the queue level. It is not the connection Double Ratchet.
- **Connection E2E ratchet** protects the peer-to-peer conversation and uses the versioned X448/PQDR machinery above.

The browser must verify/decrypt the queue layer before interpreting the agent envelope. Only then can it process the connection-level ratchet message. Do not collapse these layers into one AES-GCM wrapper.

## Ratchet resynchronization: required envelope/state machine

The upstream resynchronization RFC defines AgentRatchetKey as an AgentMsgEnvelope variant. It is encrypted with queue-level E2E encryption, but deliberately not with the desynchronized connection ratchet. It carries versioned E2E ratchet parameters and extension information.

After key negotiation, the connection-level agent message EREADY reports the last decrypted external sender message ID. It is not the key exchange and not a generic initial message-chain counter.

The RFC's state model includes RSOk, RSAllowed, RSRequired, RSStarted and RSAgreed. After ratchet agreement, a successfully decrypted message can complete synchronization; this is not restricted to receiving an EREADY command. Depending on which side initialized the new ratchet, the peer may need to send a reply EREADY.

### Implication for this plugin's existing 0.58.x work

The current EREADY validator and repository transaction are **guarded orchestration scaffolding**, not a complete upstream resynchronization implementation. They validate a matching pending external message ID and commit state atomically, but they do not implement:

- parsing/decrypting the outer AgentRatchetKey envelope;
- X448 key generation, ordering and shared-secret derivation;
- SNTRUP761 proposal/acceptance and KEM shared-secret processing;
- creation of the new PQ Double Ratchet state;
- the full upstream resynchronization state machine and reply-EREADY rules;
- interoperable message encryption/decryption.

Do not wire the existing beginAgentRatchetResync into the user interface as a working resync feature. Do not treat its integration marker as cryptographic evidence. Do not claim E2EE or SimpleX interoperability until the complete implementation passes cross-client test vectors and live two-client SMP tests.

## Browser implementation decision gates

### Gate A — select a reuse/port strategy

Evaluate, in this order:

1. Whether the original SimpleXMQ agent/crypto library can be built for the browser as a WASM module with the required runtime, randomness, storage and transport abstractions.
2. If the full agent cannot be built, whether the exact upstream crypto and codec modules can be isolated and built to WASM without changing algorithms or wire encodings.
3. Only if neither is viable, consider a line-by-line port with a formal primitive inventory, pinned source commit, upstream test vectors and independent cryptographic review.

Do not start an independent Double Ratchet implementation until this feasibility gate is documented. A standards-compliant Signal Double Ratchet alone is not sufficient evidence of SimpleX compatibility.

### Gate B — byte-level conformance

Build fixtures from upstream tests for:

- X448 key agreement and the exact X3DH/PQ-X3DH input ordering;
- SNTRUP761 key generation, encapsulation and decapsulation;
- ratchet initialization for both deterministic sender/receiver roles;
- version-3 PQ ratchet headers, KEM state transitions and padded header bytes;
- AES-256-GCM message encryption, header encryption and associated data;
- skipped-message handling, replay/out-of-order cases and ratchet state updates;
- outer AgentRatchetKey envelope and inner EREADY agent message encodings.

For each fixture, compare serialized bytes and resulting state, not merely successful decrypt/encrypt round trips within this plugin.

### Gate C — integration and release

- Keep private keys and plaintext in the browser vault; WordPress and SMP relays must never receive them.
- Commit ratchet state, skipped keys, message ledger and outbound pending ciphertext atomically before network send.
- Test two independent browser profiles against a real SMP relay, including reload, offline delivery, duplicate delivery, out-of-order messages, membership expiry/reactivation and resynchronization.
- Keep CI, PHP activation checks and package generation green. A green CI run does not substitute for cryptographic interoperability tests.

## Immediate implementation sequence

1. Freeze this upstream baseline and document exact source/test locations.
2. Inspect the SimpleXMQ build graph for browser-WASM feasibility, especially the Haskell runtime, cryptographic package dependencies and SNTRUP761 FFI.
3. Produce a minimal WASM proof of concept for the upstream cryptographic primitives before connecting it to WordPress or the chat UI.
4. Import upstream conformance vectors and make them mandatory CI gates.
5. Implement the full envelope and resynchronization state machine only after the primitive and codec layers pass conformance.

No cryptographic implementation is added by this planning document.


## WASM feasibility audit

The same pinned cabal file shows that the upstream SimpleXMQ library is not a
small standalone crypto module. Its library build declares a broad Haskell
dependency set (including crypton 0.34.x, cryptostore 0.3.x, STM, async,
networking, parsing and certificate-validation packages). The cabal file also
declares native C sources including sha512.c and sntrup761.c, plus other
cryptographic libraries and platform-specific link settings.

The SNTRUP761 Haskell FFI module calls native symbols for keypair generation,
encapsulation and decapsulation. Its keypair and encapsulation calls also
receive an upstream random-generator context and callback. A browser/WASM
build must preserve this randomness contract and the exact C implementation;
it cannot silently replace it with a JavaScript KEM or a different random
callback convention.

This establishes a **real build feasibility task**, not proof that a WASM build
is impossible. Before selecting a port strategy, create a minimal reproducible
build experiment that answers:

1. Can the selected GHC/WASM toolchain compile the pinned Haskell crypto
   dependency closure and the exact upstream C sources?
2. Can the SNTRUP761 FFI and its random callback be linked and tested inside a
   browser Web Worker using a cryptographically secure browser RNG?
3. Can the X448 and AES-256-GCM implementations produce byte-identical outputs
   to upstream fixtures?
4. Can the required Haskell runtime and memory model run within browser worker
   limits without moving secret state into WordPress or network services?

If the full Haskell dependency closure is too large or cannot be compiled,
isolate only the required upstream modules and their exact dependencies. Do
not copy the entire SimpleXMQ library into the WordPress plugin merely to
attempt a WASM build.

The upstream test source includes
[AgentTests/DoubleRatchetTests.hs](https://github.com/simplex-chat/simplexmq/blob/81da81c90c2c6889937968bcce7d90b324b7d2f8/tests/AgentTests/DoubleRatchetTests.hs).
Use those tests and their fixtures as the initial source for browser conformance
vectors. The browser port must retain the upstream AGPL-3.0-only license and
attribution requirements.
