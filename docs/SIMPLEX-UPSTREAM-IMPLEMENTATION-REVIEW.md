# Official SimpleX upstream implementation review

Date reviewed: 2026-12-14

This review evaluates official upstream source code for a browser-only integration. It is an implementation assessment, not a claim of protocol interoperability or a security audit.

## Official upstream repositories

- SimpleX Chat: https://github.com/simplex-chat/simplex-chat
- SimpleXMQ reference implementation: https://github.com/simplex-chat/simplexmq
- Official JavaScript SMP client project: https://github.com/simplex-chat/simplexmq-js
- SimpleX Chat Protocol: https://github.com/simplex-chat/simplex-chat/blob/stable/docs/protocol/simplex-chat.md
- SMP protocol: https://github.com/simplex-chat/simplexmq/blob/stable/protocol/simplex-messaging.md
- SMP Agent Protocol: https://github.com/simplex-chat/simplexmq/blob/stable/protocol/agent-protocol.md
- PQDR: https://github.com/simplex-chat/simplexmq/blob/stable/protocol/pqdr.md

## Assessment of simplexmq-js

The official `simplex-chat/simplexmq-js` repository is a genuine upstream project, but its own README describes it as under construction: “SimpleXMQ - JavaScript SMP protocol client and agent”.

The reviewed `v5` tree has Git tree SHA `ca6ef4562532cac0b1027d67436704152f3b7c37`. Its package metadata identifies version `0.0.1`, license `AGPL-3.0-only`, TypeScript source, and a small set of SMP-level modules. The `src/index.ts` entry point in this tree is empty.

### What it demonstrates

- It is an official JavaScript/TypeScript SMP implementation project, not a third-party clone.
- It uses browser-standard WebSocket and Web Crypto APIs in its transport and crypto modules.
- It implements low-level SMP commands and the encrypted SMP transport handshake.
- Its transport code has a browser WebSocket abstraction, which is useful evidence that parts of SMP can be expressed in browser-native APIs.

### Blocking gaps for this product

1. **Not a complete SimpleX Chat client/agent.** The reviewed source tree does not implement the full SMP Agent Protocol lifecycle or the application-level SimpleX Chat Protocol event and contact workflows required by this product.
2. **No demonstrated PQDR implementation.** The reviewed JavaScript crypto module implements transport-related RSA-OAEP/RSA-PSS and AES-GCM helpers. These are not a substitute for the complete SimpleX connection cryptography, Double Ratchet and PQDR.
3. **Transport URL is hard-coded to `ws://`.** In `src/transport.ts`, `SMPTransport.connect` constructs `ws://${host}:${port}`. That is not suitable for an HTTPS WordPress page: browsers block insecure mixed-content WebSocket connections. Do not patch this string and assume the protocol is production-ready; transport authentication, TLS/server identity and protocol-version compatibility must be verified against the normative SMP specification and reference implementation.
4. **No interoperability evidence for this integration.** The existence of unit tests in the upstream project does not prove compatibility with current public SMP relays, current protocol revisions, the SimpleX Chat Agent Protocol or current SimpleX Chat clients.
5. **AGPL-3.0-only obligations.** Any direct incorporation, modification, bundling or network-facing use must receive a license review. This is not permission to copy the code without evaluating distribution and corresponding-source obligations.

## Decision

Do not vendor or enable `simplexmq-js` as the product's chat engine yet. Keep it as an official upstream research candidate and a possible source of low-level SMP code after:

- selecting and pinning a specific upstream commit (not a floating branch/tag);
- resolving secure browser transport using a protocol-compliant WSS/TLS path and validating server identity;
- implementing or obtaining the complete compatible agent and Chat Protocol layers;
- proving Double Ratchet and PQDR behavior without silent downgrade;
- adding protocol test vectors and bidirectional interoperability tests against a pinned official SimpleX reference client;
- completing an AGPL-3.0 compliance review and independent security review.

The official Haskell `simplexmq` repository remains the reference implementation for SMP and SMP Agent. The official SimpleX Chat repository remains the reference application for Chat Protocol behavior. A browser port must preserve those normative protocol semantics; it must not invent a parallel wire protocol.

## Local browser vault work

The plugin now has a standalone Web Crypto helper at `assets/js/storage/vault-crypto.js` for encrypting arbitrary local JSON records at rest. It uses PBKDF2-HMAC-SHA-256 (600,000 iterations) to derive a non-extractable AES-256-GCM key, a fresh 16-byte salt and 12-byte IV per record, and record-ID-bound authenticated additional data. It enforces a 12-character minimum passphrase and a 2 MiB record limit.

This helper is **local storage encryption only**. It is not part of the SimpleX wire protocol, does not create SimpleX identities or ratchet keys, and is not a substitute for SimpleX E2EE. It does not yet provide IndexedDB persistence, passphrase change, recovery or key backup. Browser memory cannot guarantee zeroization of passphrases or plaintext.

## Product boundary retained

- WordPress handles WordPress accounts, Creator relationships, exact RCP membership authorization and non-secret device metadata.
- Browser code owns identity secrets, invitations, agent state, encryption/decryption and local message history.
- SMP relays carry protocol-encrypted traffic only.
- No plaintext chat event, private key, ratchet state, invitation secret or decrypted history may be sent to WordPress.
- A membership expiry can block the WordPress UI and new authorized actions; it cannot revoke or erase an already established SimpleX connection at the relay/network layer.
- No chat UI may claim messaging is active until the full engine passes the gates above.
