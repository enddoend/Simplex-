# SimpleX Agent browser integration boundary

## Pinned upstream references reviewed

- `simplex-chat/simplexmq`, branch `stable`, reviewed commit `30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`.
- `protocol/agent-protocol.md`: Agent client API specification version 7 (document header dated 2025-01-24).
- `src/Simplex/Messaging/Agent/Protocol.hs`: the pinned implementation declares SMP Agent wire protocol version 8 as its current version.
- `simplex-chat/simplex-chat`, branch `master`, reviewed commit `f596a3cacd06cc4a4dd2e66973d0d368e9fcad65`.
- `docs/protocol/simplex-chat.md`: application-level SimpleX Chat message protocol, above SMP and the Agent protocol.
- `simplexmq/xftp-web`: official browser-compatible XFTP file-transfer client. Its README and package metadata describe XFTP file transfer, not the SMP messaging Agent.

These are reviewed commit pins, not a claim that the upstream branches will remain unchanged.

## Important protocol boundary

The SMP Agent protocol is a client-to-Agent API and an Agent-to-Agent messaging protocol over SMP queues. The specification says the Agent maintains persistent connection and queue state, performs queue authentication and E2E encryption, and manages duplex connection setup. It also explicitly says the Agent API itself provides no security between the client and Agent: the Agent is assumed to run in a trusted environment, commonly embedded as a library in the client.

The v7 specification describes client operations including:

- `createConnection`, `joinConnection`, and `allowConnection`
- `sendMessage` and `ackMessage`
- `subscribeConnection`
- `synchronizeRatchet`
- `suspendConnection` and `deleteConnection`

It describes events including `INV`, `CONF`, `REQ`, `CON`, `MSG`, `SENT`, `RCVD`, `DOWN`, `UP`, `ERR`, and `OK`. Appendix A states that its API and event lists are informative and non-exhaustive; the reference implementation is authoritative for exact behavior.

A browser WebSocket connection to an SMP router is **not** by itself a SimpleX Agent implementation. Nor is an adapter method-name match sufficient evidence that the v7 client API or v8 SMP Agent wire protocol, duplex handshake, queue authentication, double ratchet, PQDR, message integrity, and persistence are implemented.

## Browser deployment requirement

The browser-only product needs a trusted Agent runtime boundary. Viable engineering routes to evaluate are:

1. Compile and embed the actual upstream Agent implementation into a browser-compatible WASM/runtime, including its cryptographic and persistent-state dependencies; or
2. Operate a separately hardened Agent bridge and authenticate the browser-to-bridge channel, while ensuring the bridge does not become a plaintext or key-custody downgrade.

A remote bridge must not be described as a direct browser-to-SMP connection. The bridge API itself requires authentication, origin controls, tenant/contact isolation, rate limits, secure session binding, and a reviewed threat model. The current plugin has not implemented either route yet.

## Current code contract

The plugin adapter metadata now distinguishes:

- `agentApiVersion: 7`: the version of the client-to-Agent API specification in `protocol/agent-protocol.md`.
- `smpAgentProtocolVersion: 8`: the current SMP Agent wire-protocol version declared by the pinned `Agent.Protocol` implementation.
- `transport: wss` and `transportRole: agent-bridge`: WSS is explicitly identified as the browser-to-Agent-bridge transport, not the SMP router transport.
- `sourceRevision` and `buildId`: provenance identity for the reviewed Agent implementation/build.

These metadata checks and provenance-evidence snapshots are admission controls only. They do not prove that the claimed binary/source is authentic unless the injected verifier is backed by a pinned trust root and a real signature/digest verification implementation.

## Remaining implementation gates

- Select and implement the trusted browser Agent runtime (WASM or hardened bridge).
- Pin exact upstream source revision, build toolchain, dependencies, and reproducible build output.
- Verify signed provenance against an independently pinned upstream trust root.
- Map every v7 client API operation and event to the exact reference-implementation argument/result types; the current JavaScript adapter only exposes operation names and does not yet implement that mapping.
- Run interoperability tests against unmodified SimpleX clients and official SMP routers.
- Verify ratchet persistence, crash recovery, queue rotation, ACK behavior, and membership revocation under real transport conditions.
- Keep production messaging disabled until those gates pass.

## Upstream Agent library build implications

The pinned `simplexmq.cabal` manifest exposes `Simplex.Messaging.Agent` and related Agent modules as part of the `simplexmq` library. It also defines a `client_library` flag that disables server-related executables. This is a useful starting point for an embedded-client build investigation, but it is **not** a browser/WASM build target.

The same library manifest currently includes native/platform-sensitive dependencies and build inputs, including:

- C sources for SHA-512, SNTRUP761, BLS12-381 (`blst`) and BBS cryptography, plus assembly sources.
- A linked `crypto` library.
- `direct-sqlcipher` and `sqlcipher-simple` for the default SQLite storage configuration.
- Haskell networking, TLS, sockets, HTTP/2, concurrency/STM and filesystem packages.

Therefore, the `client_library` flag only removes server-related code; it does not demonstrate that the Agent and its complete cryptographic/storage dependency graph can compile to WebAssembly or run inside browser workers. The correct next engineering experiment is a separate, minimal upstream build spike that proves the Agent module, cryptography, persistent store and browser networking/storage abstractions together. No custom crypto substitutions or weakened storage backend are acceptable as a shortcut.


## Adapter surface alignment

The JavaScript adapter surface now uses the documented v7 operation vocabulary:
`createConnection`, `joinConnection`, `allowConnection`, `sendMessage`,
`ackMessage`, `subscribeConnection`, `synchronizeRatchet`,
`suspendConnection`, and `deleteConnection`. This avoids presenting a
made-up encrypted-byte `sendEncrypted/receive/acknowledge` abstraction as if
it were the upstream Agent API.

This is still an interface boundary only. It does not yet encode the precise
Haskell function signatures, event stream, error algebra, or command payload
schemas. Those must be taken from the pinned reference implementation and
verified by integration tests before the adapter can be considered functional.


## Version distinction verified against the pinned source

The phrase "Agent protocol version" is overloaded in the upstream project and
must not be represented by one ambiguous integer:

- The public client-to-Agent API specification file is headed **Version 7**.
- The pinned Haskell implementation's `Simplex.Messaging.Agent.Protocol`
  declares `ratchetOnConfSMPAgentVersion = VersionSMPA 7`,
  `rpcAddressSMPAgentVersion = VersionSMPA 8`, and
  `currentSMPAgentVersion = VersionSMPA 8`.

The browser adapter therefore records both `agentApiVersion: 7` and
`smpAgentProtocolVersion: 8`. CI checks both against the pinned source.
This is a metadata/provenance distinction only; it does not implement either
protocol or prove runtime interoperability.


## Pinned reference implementation API signatures

The following signatures are copied from `src/Simplex/Messaging/Agent.hs`
at the reviewed upstream commit. They are the typed reference for a future
native Agent binding; a JavaScript bridge must define a deliberate serialization
mapping for these Haskell types rather than pass guessed packet formats.

```haskell
createConnection
  :: ConnectionModeI c
  => AgentClient -> NetworkRequestMode -> UserId -> Bool -> Bool
  -> SConnectionMode c -> Maybe (UserConnLinkData c) -> Maybe CRClientData
  -> CR.InitialKeys -> UseRatchetKeys -> SubscriptionMode
  -> AE (ConnId, CreatedConnLink c)

joinConnection
  :: AgentClient -> NetworkRequestMode -> UserId -> ConnId -> Bool
  -> ConnectionRequestUri c -> ConnInfo -> PQSupport -> SubscriptionMode
  -> AE SndQueueSecured

allowConnection
  :: AgentClient -> ConnId -> ConfirmationId -> ConnInfo -> AE ()

sendMessage
  :: AgentClient -> ConnId -> PQEncryption -> MsgFlags -> MsgBody
  -> AE (AgentMsgId, PQEncryption)

ackMessage
  :: AgentClient -> ConnId -> AgentMsgId -> Maybe MsgReceiptInfo -> AE ()

subscribeConnection
  :: AgentClient -> ConnId -> AE ()

synchronizeRatchet
  :: AgentClient -> ConnId -> PQSupport -> Bool -> AE ConnectionStats

suspendConnection
  :: AgentClient -> NetworkRequestMode -> ConnId -> AE ()

deleteConnection
  :: AgentClient -> NetworkRequestMode -> ConnId -> AE ()
```

The implementation's event constructors also carry typed payloads. Relevant
connection events include:

- `MSG MsgMeta MsgFlags MsgBody`: delivered message body and metadata.
- `SENT AgentMsgId (Maybe SMPServer)`: message accepted/sent event.
- `RCVD MsgMeta (NonEmpty MsgReceipt)`: delivery receipts.
- `MSGERR MsgMeta`, `MWARN AgentMsgId AgentErrorType`, and
  `MERR AgentMsgId AgentErrorType`: message-level errors/warnings.
- `RSYNC RatchetSyncState (Maybe AgentCryptoError) ConnectionStats`:
  ratchet synchronization state.
- `CONF`, `REQ`, `CON`, `JOINED`, `ERR`, and `OK`: connection
  establishment and operation lifecycle events.

The source type declarations are in
`Simplex.Messaging.Agent.Protocol`; the bridge must preserve their entity
scope, correlation ID, entity ID, typed payload, and error semantics. No
browser JSON envelope or field layout is inferred here. That serialization
contract must be designed and tested against the actual Agent runtime.
