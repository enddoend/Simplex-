# Browser SimpleX Agent integration architecture

## Decision status

The plugin remains browser-only. The reference SimpleX Agent is not a small
JavaScript WebSocket client: the official `simplexmq` repository implements
the Agent in Haskell, with a persistent store, SMP router sessions, connection
state, queue subscriptions, message buffering, and the cryptographic protocol
state. Its public Agent API is described separately from the wire protocol.

The upstream Agent protocol explicitly says that the Agent API provides no
security between the Agent and its client. It assumes the Agent executes in a
trusted environment; the documented preferred model is to include the Agent
library directly in the client application. Therefore, a remote shared Agent
service must not be treated as an acceptable substitute for a local trusted
browser engine.

## Browser delivery path

The viable browser-only integration target is a locally loaded, reviewed
WebAssembly build of the official Agent library, with a narrow JavaScript FFI.
This is a target architecture, not an implemented or verified build. The
current upstream `simplexmq` stable tree at
`30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2` did not expose an obvious WASM,
GHCJS, or WebAssembly build path in the repository tree scan. A dedicated
compiler/toolchain and dependency feasibility investigation is required before
claiming that the library can be built for browsers.

The browser integration must preserve the existing product constraints:

- Agent code executes locally in the user's browser; no server receives
  plaintext, identity secrets, ratchet state, or decrypted message bodies.
- SMP relay communication uses WSS, but the relay is not an Agent and must not
  receive Agent API calls or vault secrets.
- Agent persistent state must be encrypted and bound to the local identity
  vault. IndexedDB is the browser persistence target; the upstream Agent's
  SQLite assumptions must be adapted deliberately, not replaced with
  plaintext storage.
- The JavaScript FFI must expose explicit lifecycle, connection, send,
  receive/event, acknowledgement, and shutdown operations. It must preserve
  ordering and back-pressure; message acknowledgement must not be silently
  skipped.
- All cryptographic primitives and PQDR behavior must come from the reviewed
  upstream implementation or a separately audited compatible implementation.
  The existing JavaScript codecs and state guards are not a cryptographic
  engine.
- The WordPress/RCP layer remains an authorization gate only. It must never
  hold E2EE private keys or message plaintext.

## Upstream API implications

The upstream protocol's API appendix is expressly informative and non-
exhaustive. It describes operations including connection creation and joining,
connection approval, message sending, message acknowledgement, connection
subscription, ratchet synchronization, and connection deletion. It also
describes events such as `CONF`, `CON`, `MSG`, `SENT`, `RCVD`, `DOWN`,
`UP`, `RSYNC`, `ERR`, and `OK`. The browser FFI must be derived from the
actual pinned library API and its tests, not from an invented REST or
WebSocket schema.

## Release gates

Do not enable live chat until all of the following are true:

1. A specific upstream commit is pinned and its license obligations are
   reviewed. The reference repository is AGPL-3.0-only; distribution and
   network-use implications require legal review before bundling.
2. A reproducible browser/WASM build exists, with documented compiler,
   dependency, and cryptographic backend versions.
3. The loaded artifact is verified by a trusted manifest/digest mechanism;
   adapter-supplied metadata is not evidence of provenance.
4. The FFI passes upstream protocol tests plus browser-specific persistence,
   concurrency, cancellation, reconnect, and malformed-event tests.
5. IndexedDB persistence and vault lock/unlock behavior are tested across
   reloads, multiple tabs, quota errors, and interrupted writes.
6. Interoperability is demonstrated against an unmodified official SimpleX
   client and compatible SMP relays.
7. Security review confirms no plaintext or private key material crosses the
   WordPress REST API, relay, logging, analytics, or crash-reporting paths.

## Source references

- Agent protocol: https://github.com/simplex-chat/simplexmq/blob/30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2/protocol/agent-protocol.md
- Agent implementation: https://github.com/simplex-chat/simplexmq/tree/30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2/src/Simplex/Messaging
- Agent client API: https://github.com/simplex-chat/simplexmq/blob/30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2/src/Simplex/Messaging/Agent.hs
- Upstream license: https://github.com/simplex-chat/simplexmq/blob/30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2/LICENSE


## Updated compiler feasibility findings

GHC 9.14.1's official documentation describes the `wasm32-wasi` backend,
JavaScript FFI, and browser execution. The backend/toolchain is still a
specialized cross-compiler setup rather than a normal stock GHC target. The
official guide documents a post-link JavaScript module and WASI initialization
requirements.

A source inspection of the pinned SimpleXMQ revision found material browser
portability blockers that must be resolved rather than hidden behind an FFI:

- The Agent environment imports `Network.Socket`, TLS transports, and
  network client modules. Browser networking must be adapted to browser
  WebSocket APIs; raw TCP/socket access is not available to page JavaScript.
- The default Agent store is SQLite-backed and imports SQLite C bindings,
  filesystem operations, and file paths. A browser build needs a deliberate
  IndexedDB-backed store implementation through the Agent's storage
  abstraction, not a fake filesystem or plaintext fallback.
- The package includes native C sources for SHA-512, SNTRUP761, BLS12-381
  support, and BBS support. Their WASM compatibility, compiler flags, and
  cryptographic test vectors need separate verification.
- The package dependency set includes networking/TLS, filesystem, zstd,
  SQLite, and other packages whose browser/WASI support cannot be assumed.

Consequently, the next engineering step is a small isolated build spike against
the exact pinned upstream commit: first compile a minimal Agent dependency
slice, then replace transport and storage boundaries, and only then attempt
the complete Agent. Do not mark the browser engine as implemented until the
full build, browser runtime tests, and official-client interoperability pass.

References:
- GHC 9.14.1 WASM guide:
  https://downloads.haskell.org/ghc/9.14.1.20261110/docs/users_guide/wasm.html
- GHC 9.14.1 release notes:
  https://downloads.haskell.org/ghc/9.14.1.20261110/docs/users_guide/9.14.1-notes.html
- Pinned SimpleXMQ source:
  https://github.com/simplex-chat/simplexmq/tree/30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2


## Verified compiler spike (not the Agent build)

A manually scoped GitHub Actions workflow now pins the read-only
`ghc-wasm-meta` mirror at commit
`4890c0fd6025b961956f0371e25053c4d8500340` and successfully installs GHC
`9.14.1.20261206`. It compiles a basic Haskell WASM module and a separate
WASI reactor that uses `foreign export javascript`. The CI validator confirms:

- Both generated binaries have a valid WebAssembly module header.
- The reactor exports the expected `simplex_smoke_add` function.
- The binary contains the `ghc_wasm_jsffi` custom section.
- GHC's post-linker emits a non-empty JavaScript loader and the loader passes
  Node syntax validation.

This proves that the pinned compiler toolchain and a minimal Haskell-to-browser
JavaScript FFI build path work in CI. It does **not** prove that SimpleXMQ's
Agent, its cryptographic C dependencies, SQLite store, or network transports
compile or run in a browser. No production Agent binary is produced by this
spike.
