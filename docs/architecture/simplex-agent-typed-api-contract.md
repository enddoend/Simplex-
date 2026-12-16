# SimpleX Agent v7 typed API contract

## Pinned source

- Repository: `simplex-chat/simplexmq`
- Commit: `30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`
- Module: `src/Simplex/Messaging/Agent.hs`
- Client API: version 7 (`protocol/agent-protocol.md`)
- SMP Agent wire protocol: version 8

The machine-readable source of truth for the nine operations currently exposed
by the browser session gateway is
`assets/js/protocol/simplex-agent-api-v7-signatures.json`. It records the
complete Haskell signatures, including argument and result types, the upstream
commit, and argument counts excluding the leading `AgentClient` handle.

CI compares each complete manifest signature byte-for-byte with the pinned
upstream module. A change in any argument or result type therefore fails the
source-contract job even if the number of arguments stays the same.

## Operations and typed boundaries

| Operation | Arguments after `AgentClient` | Result |
| --- | ---: | --- |
| `createConnection` | 10 | `AE (ConnId, CreatedConnLink c)` |
| `joinConnection` | 8 | `AE SndQueueSecured` |
| `allowConnection` | 3 | `AE ()` |
| `sendMessage` | 4 | `AE (AgentMsgId, PQEncryption)` |
| `ackMessage` | 3 | `AE ()` |
| `subscribeConnection` | 1 | `AE ()` |
| `synchronizeRatchet` | 3 | `AE ConnectionStats` |
| `suspendConnection` | 2 | `AE ()` |
| `deleteConnection` | 2 | `AE ()` |

The complete nested types are retained in the JSON manifest rather than
flattened into generic strings. In particular, connection creation and joining
are parameterized by the upstream connection mode, and message sending carries
the upstream ratchet/encryption and message flag types.

## What this contract does not do

This is a type-provenance and API-drift guard. It does not:

- encode/decode Haskell values as JSON;
- define a WebSocket request or response envelope;
- expose or serialize secret key material;
- start or host an Agent process;
- provide authentication for a remote client-to-Agent connection;
- stream or decode Agent events; or
- prove browser/WASM execution or cross-implementation interoperability.

The browser gateway's argument-count checks remain an admission guard only.
The adapter must not accept arbitrary JSON and pass it to Haskell as though
these Haskell types had already been validated.

## Next implementation gates

1. Define explicit, reviewed codecs for the supported subset of each Haskell
   input and output type. Reject unknown constructors, invalid encodings,
   oversized payloads, and unsupported connection modes.
2. Build a small native host harness around the official `AgentClient` API.
   Keep each user's Agent store and cryptographic identity isolated.
3. Add a mutually authenticated, encrypted client-to-Agent channel with
   replay protection, bounded messages, authorization on every operation,
   and deterministic shutdown on membership revocation or vault lock.
4. Stream the official Agent event type without inventing payload shapes;
   validate it against the pinned upstream definitions.
5. Run integration scenarios against an independent SimpleX implementation:
   invitation, join/confirmation, send/receive, acknowledgement, suspension,
   deletion, and ratchet synchronization.

Do not label the browser plugin as live SimpleX E2EE until those gates and
independent interoperability tests pass.
