# Assessment: andersaamodt/simplex-web

Review date: 2026-12-14

Upstream project reviewed: https://github.com/andersaamodt/simplex-web
Reviewed default-branch commit: 69b8142dba74b1d7ae1b2a35bed9ddf40694911e
License declared by upstream: AGPL-3.0-only

## Executive summary

This repository is directly relevant to the browser-only goal. It contains a substantial browser-side implementation of SMP wire primitives, queue/contact lifecycle, encrypted message envelopes, X448-based native-agent ratchet work, IndexedDB-like durable browser state, WebSocket transport, and an embeddable chat UI. It is much further along than the small official `simplexmq-js` transport/client slice reviewed earlier.

However, it is **not the official SimpleX agent implementation** and must not be described as one. Its own architecture document calls the SMP core handwritten, its README says it is independent of SimpleX while implementing the same protocol concepts, and its security review explicitly excludes upstream SimpleX cryptographic protocol correctness from the reviewed scope.

The repository reports a live Firefox-to-Owl Native path for browser-to-native text and file-invitation sending. That is meaningful interoperability evidence, but it is not proof of full protocol parity, complete two-way interoperability, PQDR, or production security. The project's own docs list remaining live receive/receipt/file-receive coverage and upstream-certified protocol vectors as outstanding.

## What appears useful

- Framework-free browser UI and embeddable integration surface.
- Browser-local durable contact, queue, ratchet, and pending-task storage.
- SMP binary encoding, signed transmissions, handshakes, and WebSocket transport profile.
- Contact invitation/acceptance and queue lifecycle helpers.
- A native-oriented X448 ratchet module using HKDF-SHA512 and AES-GCM with upstream-style labels.
- Reported live browser-to-Owl text delivery and file-invitation sending.
- Extensive unit, fuzz, loopback, browser, and Haskell/WASM scaffold tests.

## Important limitations and risks

1. **Not upstream agent code.** The implementation is handwritten JavaScript, not the official Haskell Agent implementation compiled to WASM. It is an independent compatibility implementation.
2. **Protocol correctness is not independently established.** The upstream repo's own `SECURITY_REVIEW.md` explicitly says upstream SimpleX cryptographic protocol correctness was not reviewed. The project calls its own security review a Codex Desktop simulation, not an independent third-party audit.
3. **PQDR is not demonstrated.** The native ratchet source describes the non-PQ header form used by current invitation links. The separate browser-profile ratchet is a custom implementation. Do not claim PQDR support without a source-level implementation review and native interop tests for the relevant PQDR protocol versions.
4. **Partial native interop only.** The project reports live Firefox-to-Owl Native text and file-invitation sending. It also says live Owl-to-browser receive, receipts, and file attachment receive still need coverage. Deterministic simulated tests do not replace live interoperability.
5. **Special browser transport profile required.** The WebSocket transport is not the native raw TCP/TLS SMP transport. It expects a compatible browser-profile SMP server; this is an additional server/transport compatibility requirement.
6. **Licensing.** The repo declares AGPL-3.0-only. Copying or bundling it into a distributed WordPress plugin may impose material licensing obligations, including for network use. Obtain a proper legal review before adopting or modifying it.
7. **Supply-chain and maintenance.** The default branch's latest commit at review time is from 2026-08-14, despite repository metadata showing a recent update. Verify release tags, maintenance, reproducible builds, dependency provenance, and issue response before relying on it.

## Recommendation for pF CC Encrypted Chat

Treat `simplex-web` as a **high-value research and interoperability candidate**, not as an approved production dependency and not as the official SimpleX agent.

Do not copy its code into this plugin yet. First perform a controlled compatibility proof in a separate test harness:

1. Pin an exact commit and preserve its license and provenance.
2. Build a test matrix against official SimpleX clients for invitation creation, native acceptance, both-direction text, ACKs, reconnect/retry, duplicate delivery, read receipts, contact deletion, and state restore.
3. Explicitly test the applicable native ratchet versions and PQDR behavior; if unsupported, document that limitation and do not label the system full SimpleX E2EE parity.
4. Validate the browser SMP WebSocket server profile, endpoint identity verification, origin/session binding, downgrade resistance, and reconnect behavior.
5. Review IndexedDB key protection, passphrase lifecycle, multi-tab concurrency, XSS/origin compromise exposure, and backup/restore.
6. Obtain an independent cryptographic/security review and legal assessment of AGPL-3.0-only before production integration.

The WordPress/RCP separation remains compatible with this direction: WordPress should authorize access only; all identity, ratchet, plaintext, and durable private chat state must remain in the browser.

## Sources reviewed

- README: https://github.com/andersaamodt/simplex-web/blob/main/README.md
- Architecture: https://github.com/andersaamodt/simplex-web/blob/main/docs/ARCHITECTURE.md
- Security review: https://github.com/andersaamodt/simplex-web/blob/main/docs/SECURITY_REVIEW.md
- Live interop status: https://github.com/andersaamodt/simplex-web/blob/main/docs/LIVE_INTEROP.md
- Native ratchet source: https://github.com/andersaamodt/simplex-web/blob/main/src/browser-simplex-native-ratchet.mjs
- Browser SMP WebSocket transport: https://github.com/andersaamodt/simplex-web/blob/main/src/browser-smp-websocket-transport.mjs
