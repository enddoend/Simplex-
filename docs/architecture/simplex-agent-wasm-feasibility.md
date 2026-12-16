# Official SimpleX Agent: native build baseline and browser feasibility

## Scope

The plugin pins the official `simplex-chat/simplexmq` source at
`30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`. The exposed
`Simplex.Messaging.Agent` module is the required Agent implementation; this
project must not replace it with a custom protocol or a direct browser-to-SMP
socket and call that SimpleX Agent.

This spike adds a reproducible **native Linux client-library build** of the
pinned upstream package using Cabal's `client_library` flag. It establishes
whether the upstream source and its declared native dependency graph can be
built from CI. It is not a WASM build, browser runtime, or interoperability
claim.

## What the pinned source tells us

The pinned `simplexmq.cabal` exposes `Simplex.Messaging.Agent` and related
Agent, transport, crypto, and store modules. Its library includes:

- Native networking and TLS dependencies, including `network`, `network-udp`,
  `network-transport`, `tls`, `socks`, and `http2`.
- SQLite persistence through `direct-sqlcipher` and `sqlcipher-simple`
  unless the client PostgreSQL flag is selected.
- A linked native `crypto` library, C sources for SHA-512 and SNTRUP761,
  BLS12-381 and BBS C sources, and an assembly source.
- Haskell concurrency/runtime facilities such as STM, async, and UnliftIO.

The `client_library` flag removes server-related code; it does not remove the
Agent's networking, persistent store, crypto, or native FFI requirements.

## Browser/WASM feasibility gates

| Gate | Evidence required before claiming support |
| --- | --- |
| Haskell target | Build the pinned library with a documented browser-compatible GHC/WASM toolchain and resolve all transitive package constraints. |
| C/assembly crypto | Compile and test every upstream C/assembly dependency for the chosen WASM target without replacing or weakening cryptography. |
| SQLCipher store | Provide a browser-compatible SQLite VFS/storage adapter and prove migrations, encrypted reads/writes, locking, and recovery in real browsers. |
| Network/TLS | Provide a supported browser transport boundary for Agent traffic. Browser WebSocket-to-SMP is not itself an Agent implementation. |
| Runtime/concurrency | Validate the required GHC runtime, threads/STM, timers, randomness, and interruption semantics in browser workers. |
| Interoperability | Run official Agent protocol scenarios against an independent SimpleX implementation, including invitations, message delivery, acknowledgements, and ratchet synchronization. |

## Browser deployment boundary

The selected product remains browser-only from the user's perspective. If the
native Agent cannot be compiled and operated inside browser constraints, the
next candidate is a separately deployed, trusted Agent host with an authenticated
WSS client bridge. That is an architecture option, not an implemented feature.
The bridge must preserve the official Agent API semantics, protect the
client-to-Agent channel, isolate each user's Agent store and keys, and prevent
WordPress membership checks from being mistaken for cryptographic identity.

The SimpleX Agent API assumes a trusted Agent environment; its API alone does
not secure the client-to-Agent channel. Any remote bridge therefore needs an
explicit authenticated and encrypted channel and a threat-model review.

## Current acceptance status

- [x] Exact upstream commit and Agent source contract verified by CI.
- [ ] Pinned native client-library build completed in CI.
- [ ] Browser/WASM build completed with upstream crypto and storage intact.
- [ ] Real browser Agent runtime and transport demonstrated.
- [ ] Cross-implementation SimpleX interoperability tests passed.

Do not mark the Agent integration, live messaging, or end-to-end encryption
complete until the remaining runtime and interoperability gates pass.
