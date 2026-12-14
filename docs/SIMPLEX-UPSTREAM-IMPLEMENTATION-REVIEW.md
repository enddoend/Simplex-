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

## Additional source-level findings (2026-12-14)

The `v5` branch currently resolves to commit `ca6ef4562532cac0b1027d67436704152f3b7c37` (tree `97b7fbfcff50bca62be1e0f5216d73a4698275ff`). This is an old, explicitly experimental snapshot; it must not be confused with a current supported SDK. The package metadata at that revision says version `0.0.1` and `AGPL-3.0-only`.

The source review confirms a useful but narrow distinction:

- `WSTransport` uses the browser's native `WebSocket` API and accepts a URL.
- `SMPTransport.connect` itself constructs `ws://<host>:<port>` (default port 80), so the public SMP client path is not usable from an HTTPS page as-is.
- The SMP transport handshake obtains the server public key and only validates its SHA-256 fingerprint when a `keyHash` value is supplied. A browser integration must require and verify the expected server fingerprint; it must never silently omit that check.
- The code negotiates an SMP transport version and uses RSA-OAEP to establish per-session AES-GCM transport keys. These are transport-layer mechanisms, not evidence of the SimpleX Agent Protocol's connection-level Double Ratchet or PQDR.
- `SMPClient` exposes low-level queue operations (NEW, SUB, KEY, SEND, ACK, OFF, DEL). These primitives do not by themselves implement the agent's duplex connection lifecycle, invitation semantics, ratchet state, contact model or Chat Protocol events.

### Browser transport decision (revised after checking the official SMP server configuration)

The official SMP server configuration documents a native WebSocket listener: `websockets: 443` enables it alongside the regular TLS transport; the documented example has `websockets: off`. This means a separate WebSocket-to-SMP gateway is not inherently required when the chosen SMP server itself enables its WebSocket listener. It does **not** prove that the shared public SimpleX relays expose WSS endpoints. Their browser-compatible WSS availability must be verified relay by relay before they can be the product's default.

The official JavaScript `SMPTransport.connect` still constructs `ws://<host>:<port>` and defaults to port 80. It would need a carefully reviewed configurable `wss://` endpoint and HTTPS-origin tests. Do not merely replace the scheme and declare it secure: retain mandatory SMP server fingerprint validation, verify protocol version negotiation, and test reconnect/backpressure and exact binary WebSocket framing against the reference server. The WSS listener must preserve SMP transport semantics and must not terminate or inspect application plaintext.

**Current engineering decision:** keep `simplexmq-js` as a source of protocol research and possible low-level SMP reference code only. Do not bundle it or expose a "Connect" button yet. Its current tree contains low-level SMP commands and encrypted SMP transport, but no complete Agent Protocol implementation, chat/contact lifecycle or PQDR. Pinning, licensing, a secure WSS path and end-to-end interoperability remain required. The plugin remains intentionally messaging-disabled.


## Follow-up source verification (2026-12-15)

The current official `simplexmq-js` tree was inspected through its actual source files (`src/client.ts`, `src/transport.ts`, `src/protocol.ts`, `src/crypto.ts`, and the package manifest). The repository currently exposes a browser-native `WSTransport` based on the global `WebSocket`, low-level SMP client methods for queue creation/subscription/keying/send/ack/suspend/delete, and an encrypted SMP transport handshake. The `src/index.ts` file is empty in the inspected tree. The package manifest still declares version `0.0.1`, AGPL-3.0-only, and TypeScript source. Its source tree consists of SMP primitives, not a complete Agent Protocol client or SimpleX Chat client.

The official SMP server hosting guide documents `websockets: 443` as an optional server setting and shows `websockets: off` in its example configuration. Therefore browser WebSocket transport is supported by the server when explicitly enabled, but this review found no authoritative evidence that the default shared public relays provide WSS endpoints. Do not assume they do. A production design must either verify the exact public relay endpoints or support a compatible relay configuration; it must also retain SMP server fingerprint verification.
