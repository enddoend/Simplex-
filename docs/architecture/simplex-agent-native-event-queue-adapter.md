# Native SimpleX Agent typed event queue adapter

## Purpose

The plugin now has a small native Haskell adapter that reads transmissions
directly from the official pinned Agent client's bounded `subQ` queue. It
uses the upstream types:

- `AgentClient` from `Simplex.Messaging.Agent.Client`;
- `ATransmission` from `Simplex.Messaging.Agent.Protocol`; and
- `ATransmission = (ACorrId, AEntityId, AEvt)`.

The adapter does not reimplement the Agent, talk directly to SMP, or replace
the SimpleX protocol.

## Implemented

- Blocking read of the next official Agent transmission.
- STM read for composition with caller-owned state.
- Non-blocking queue read for controlled drain/shutdown paths.
- Shutdown-aware blocking read that drains already-queued transmissions in FIFO order, then returns cleanly when the official AgentClient `active` flag becomes false.
- Preservation of correlation ID, entity ID, and the existential typed event.
- FIFO and empty-queue tests using real upstream event constructors.
- Reproducible native build/test against the pinned SimpleXMQ commit.

The bounded upstream queue provides backpressure at this boundary. The
shutdown-aware read observes the official `active` flag via STM: queued
transmissions are returned before termination, and an empty queue wakes when
the Agent closes. A caller must continue draining it and must not silently
discard security-relevant events.

## Typed event dispatch tags

The companion `SimplexAgentBridge.EventTag` module maps all 48 constructors
of the pinned upstream `AEvent` GADT to an explicit `AgentEventTag`. The
mapping is tag-only: the original existential event remains available to
trusted native code, while the tag does not include event payloads.

The tag DTO has an explicit schema version (`1`) and a stable, payload-free
text code for each constructor. This schema version is independent of Agent
API v7 and SMP Agent wire protocol v8. Tests assert representative stable codes.

The native library is compiled with `-Werror=incomplete-patterns` so an
upstream event constructor added or changed without updating this projection
fails the build rather than silently falling through. This mapping is tied to
the pinned Agent API source revision; it is not an SMP wire-protocol enum and
must not be reused as a wire-format identifier without a separately reviewed
versioned contract.

## Not implemented

This is not yet a daemon or remote bridge. It does not instantiate an
`AgentClient`, configure SMP servers, open an Agent database, serialize
events, authenticate a browser, expose WSS, or perform message delivery.
The helper intentionally returns the original typed Haskell value rather
than converting it to `show` text or guessing a JSON structure.

## Next gates

1. Instantiate the official Agent client with isolated per-user SQLCipher
   stores and reviewed server configuration.
2. Add explicit typed request codecs for the supported Agent API subset.
3. Add a mutually authenticated encrypted browser-to-Agent channel with
   replay protection, per-user isolation, and bounded frame sizes.
4. Project only reviewed event constructors into a versioned external format.
5. Enforce membership revocation, vault lock, and shutdown on both request
   admission and event delivery.
6. Run independent SimpleX interoperability tests before claiming live E2EE.
