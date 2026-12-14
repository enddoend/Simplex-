# Assessment: andersaamodt/simplex-web

Review date: 2026-12-14

Upstream project reviewed: https://github.com/andersaamodt/simplex-web
Reviewed default-branch commit: 69b8142dba74b1d7ae1b2a35bed9ddf40694911e
License declared by upstream: AGPL-3.0-only

## Executive summary

This repository is directly relevant to the browser-only goal. It contains a substantial browser-side implementation of SMP wire primitives, queue/contact lifecycle, encrypted message envelopes, X448-based native-agent ratchet work, synchronous Storage-backed browser persistence, WebSocket transport, and an embeddable chat UI. It is much further along than the small official `simplexmq-js` transport/client slice reviewed earlier.

However, it is **not the official SimpleX agent implementation** and must not be described as one. Its own architecture document calls the SMP core handwritten, its README says it is independent of SimpleX while implementing the same protocol concepts, and its security review explicitly excludes upstream SimpleX cryptographic protocol correctness from the reviewed scope.

The repository reports a live Firefox-to-Owl Native path for browser-to-native text and file-invitation sending. Its live interop document separately says Owl-to-browser receive and receipt behavior are covered by deterministic protocol tests, not yet by the live Owl app pass. The committed interoperability vectors identify themselves as locally generated (`simplex-web local deterministic vectors`), not upstream-certified. This is meaningful progress, but it is not proof of full protocol parity, complete live two-way interoperability, PQDR, or production security.

## Additional source-level findings

The deeper source review identifies two hard blockers against the current pF CC requirements:

- `src/browser-simplex-store.mjs` is synchronous and writes JSON records through a caller-provided Storage-like API. Its own comments explicitly say browser deployments can pass `localStorage`. The records include queue, contact, ratchet and pending-task state; there is no encryption layer in this store.
- `src/session-store.js` stores drafts, recent message text and upload rows as JSON in browser storage. It explicitly says it does not store keys, but it does store message continuity data in plaintext. This must not be used for private chat history under our requirements.
- The default adapter creates `createBrowserSimplexStore()` without supplying an encrypted backend. The adapter therefore does not meet our encrypted-at-rest requirement by default.
- A simple wrapper around IndexedDB is not a drop-in fix: the current store API is synchronous, while IndexedDB and WebCrypto are asynchronous. Meeting our requirement likely needs an asynchronous encrypted repository contract and changes throughout the contact client, scheduler and adapter, or a carefully designed in-memory decrypted cache backed by an async encrypted persistence layer.
- `src/browser-simplex-agent.mjs` explicitly rejects native E2E versions >= 3 when PQ KEM parameters are supplied, with the error “native PQ ratchet params are not implemented yet”. This is direct source evidence that the current native path is not PQDR-complete.
- The README and `docs/LIVE_INTEROP.md` distinguish the live browser-to-Owl send path from deterministic tests for Owl-to-browser receive and receipt generation. Live two-way native interoperability is therefore not yet established.
- The Haskell/WASM status document says its WASM modules currently cover only a small chat-state core and smoke tests, not the SimpleX protocol or cryptographic agent. It cannot currently be used as an official Haskell agent compiled for the browser.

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


## Integration acceptance matrix (must pass before adoption)

| Gate | Required evidence | Current state |
|---|---|---|
| Native invitation interoperability | Official SimpleX client accepts browser-created invitation and browser accepts official invitation | Partial; one live browser-to-Owl contact/send path is reported |
| Two-way text | Live native-to-browser and browser-to-native messages across reconnect | Not established live |
| Receipts and ACK behavior | Live receipt generation, verification, duplicate/replay behavior and restart recovery | Deterministic tests reported; live proof incomplete |
| PQDR | Correct version negotiation, KEM setup, post-quantum ratchet transitions and native vectors | Blocked; source explicitly says native PQ ratchet params are not implemented |
| Protocol vectors | Independently sourced upstream fixtures with provenance and version pinning | Not met; current fixture file says locally generated |
| Local private state | All queues, contact keys, ratchets, skipped keys, pending sends and history encrypted at rest | Not met; Storage/localStorage JSON persistence is available by default |
| Browser transport | Reviewed WSS endpoint profile, identity proof, origin/session binding and downgrade resistance | Partial; custom browser transport profile and local/limited live evidence |
| Recovery and multi-tab | Atomic persistence, concurrent-tab safety, crash consistency, backup/restore | Not established by the reviewed docs |
| Supply chain | Reproducible pinned build, dependency audit, release provenance | Needs independent verification |
| Licensing | Written assessment of AGPL-3.0-only implications for plugin distribution and SaaS use | Not completed |
| Independent security review | External cryptographic and application security audit | Not completed |

### Specific implementation implication

Do not integrate the upstream adapter as-is. Its default adapter path constructs a synchronous Storage-backed store; it does not provide the encrypted IndexedDB vault required by pF CC. The existing pF CC vault is asynchronous and uses WebCrypto, so a secure integration needs an explicit async encrypted persistence interface and coordinated refactoring of every consumer. Do not create a plaintext mirror or keep decrypted durable state in localStorage as a shortcut.

The Haskell/WASM scaffolds are not a fallback for these gaps: the upstream status document limits them to a small local chat-state core and smoke module, not the SimpleX Agent Protocol implementation.
