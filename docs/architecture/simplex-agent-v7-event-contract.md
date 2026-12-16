# SimpleX Agent v7 event contract

## Pinned upstream event model

- Repository: `simplex-chat/simplexmq`
- Commit: `30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`
- Module: `src/Simplex/Messaging/Agent/Protocol.hs`
- Client API: version 7
- SMP Agent wire protocol: version 8

The official upstream Agent event is a parameterized Haskell GADT:
`AEvent (e :: AEntity)`. Its transmission envelope is
`ATransmission = (ACorrId, AEntityId, AEvt)`. The existential `AEvt` wrapper
retains the entity witness and the typed event value.

The complete 48-constructor inventory, exact Haskell payload signatures, and
entity scopes are pinned in
`assets/js/protocol/simplex-agent-v7-events.json`. CI compares that inventory
against the GADT in the exact upstream commit. This prevents an event decoder
from silently omitting constructors or changing payload types while the
upstream pin remains fixed.

## Entity scopes

| Manifest entity | Upstream GADT entity | Purpose |
| --- | --- | --- |
| `connection` | `AEConn` | Connection lifecycle, requests, messages, receipts, ratchet and connection errors |
| `none` | `AENone` | Agent/server-level state and service events |
| `receive-file` | `AERcvFile` | Incoming file progress, completion and errors |
| `send-file` | `AESndFile` | Outgoing file progress, completion and errors |

Message delivery events retain their actual typed payloads:
- `MSG`: `MsgMeta -> MsgFlags -> MsgBody`
- `SENT`: `AgentMsgId -> Maybe SMPServer`
- `RCVD`: `MsgMeta -> NonEmpty MsgReceipt`
- `RSYNC`: `RatchetSyncState -> Maybe AgentCryptoError -> ConnectionStats`

These are Haskell type signatures, not a JSON schema. The GADT includes
constructors with complex nested, existential, parameterized, and sensitive
values. A bridge must not serialize values by simply calling `show`, by
guessing field names, or by forwarding arbitrary client-supplied JSON.

## Event-stream implementation requirements

1. Consume the actual Agent event source from the official Agent client
   implementation. Preserve the correlation ID and entity ID from the
   `ATransmission` envelope.
2. Define an explicit, versioned wire codec for each supported constructor.
   Unknown constructors or unsupported payload variants must fail closed.
3. Preserve event order per connection and apply bounded backpressure. Do not
   silently drop message, receipt, confirmation, or ratchet events.
4. Ensure each event stream is bound to one authenticated user/Agent instance.
   Never broadcast an event across users or contacts.
5. On vault lock, membership revocation, session shutdown, or transport loss,
   stop delivery and release the subscription deterministically.
6. Test malformed, duplicated, reordered, oversized, and unauthorized event
   frames, plus independent SimpleX interoperability.

## Explicit non-claims

This contract does not implement event streaming, JSON codecs, WSS framing,
Agent process hosting, browser/WASM execution, or live messaging. It is a
source-of-truth inventory for the next typed bridge stage. Production E2EE
must remain unclaimed until the official Agent runtime and independent
interoperability tests pass.
