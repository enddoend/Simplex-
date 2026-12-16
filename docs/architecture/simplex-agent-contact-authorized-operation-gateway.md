# Contact-authorized SimpleX Agent v7 operation gateway

## Purpose

This layer applies the WordPress contact/membership authorization policy to
all nine Agent client operations exposed by the browser adapter. Every
operation requires a local SimpleX contact ID and a fresh server-authoritative
authorization decision immediately before dispatch. It never substitutes a
WordPress contact ID for a local SimpleX connection ID.

## Pinned upstream argument arities

The following counts exclude the leading Haskell `AgentClient` argument.
They are derived from `Simplex.Messaging.Agent.AgentClient` at pinned
SimpleXMQ commit `30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`.

| Agent operation | Upstream arguments after AgentClient |
| --- | ---: |
| `createConnection` | 10 |
| `joinConnection` | 8 |
| `allowConnection` | 3 |
| `sendMessage` | 4 |
| `ackMessage` | 3 |
| `subscribeConnection` | 1 |
| `synchronizeRatchet` | 3 |
| `suspendConnection` | 2 |
| `deleteConnection` | 2 |

The session gateway checks these arities and rejects sparse/accessor-backed
argument arrays. It forwards argument values unchanged to the trusted adapter.
It does **not** serialize them, infer their Haskell types, or define a bridge
wire format.

## Authorization and race handling

1. Require an unlocked encrypted vault and a registered Agent session.
2. Validate the operation name, local contact identifier and exact argument
   count before any authorization request.
3. Call the injected contact access provider for a fresh WordPress decision.
4. Reject if access is denied.
5. Re-check vault/session state after the asynchronous authorization call.
6. Dispatch only to the exact named operation on the registered Agent adapter.

This post-authorization state check prevents an operation from being dispatched
if the session is stopped or the vault is locked while the authorization request
is pending. Membership revocation is enforced by the server-side decision
provider; no cached grant is retained by this gateway.

## Important implementation boundary

The adapter still needs a real authenticated Agent bridge implementation that
maps each argument to the exact upstream Haskell type, returns typed results,
and streams the upstream Agent event model. These JavaScript arity checks do
not create that bridge. No live messaging, E2EE interoperability, or browser
Agent runtime is claimed by this change.

## Source of truth

- Upstream source: `simplex-chat/simplexmq`
- Pinned commit: `30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`
- Haskell API module: `src/Simplex/Messaging/Agent.hs`
- Public client API specification: `protocol/agent-protocol.md` (v7)
- Current SMP Agent wire protocol: `src/Simplex/Messaging/Agent/Protocol.hs` (v8)
