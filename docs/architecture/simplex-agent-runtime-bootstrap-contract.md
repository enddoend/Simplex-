# Official SimpleX Agent runtime bootstrap contract

## Scope

This document records the verified construction and shutdown boundary for the
pinned SimpleXMQ Agent. It is an implementation contract for the next native
runtime module, not a claim that the plugin already hosts a live Agent.

Upstream source is pinned to
`simplex-chat/simplexmq@30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2`.

## Verified upstream construction sequence

The pinned implementation exposes these concrete boundaries:

1. `Simplex.Messaging.Agent.Store.SQLite.createDBStore` accepts
   `DBOpts`, a migration list, and `MigrationConfig`. It creates the parent
   directory, opens the encrypted SQLite store, runs schema migration, and
   closes the store if migration fails.
2. `DBOpts.dbKey` is `ScrubbedBytes`, not a passphrase or an arbitrary
   JavaScript string. The caller must supply key material from a separately
   reviewed vault/KDF boundary. This adapter must not invent a KDF.
3. `Simplex.Messaging.Agent.Env.SQLite.newSMPAgentEnv` creates the runtime
   environment from `AgentConfig` and an already-created `DBStore`.
4. `Simplex.Messaging.Agent.getSMPAgentClient_` takes a client ID,
   `AgentConfig`, `InitialAgentServers`, `DBStore`, and a background-mode
   flag. It checks configured SMP/XFTP server sets, constructs the client,
   and starts Agent threads. The normal mode also starts NTF supervision,
   cleanup, and server-statistics workers.
5. The returned `AgentClient` exposes its bounded typed transmission queue.
   The event-queue adapter in this package preserves the upstream
   `ATransmission` tuple and drains queued events before observing shutdown.
6. Upstream `disconnectAgentClient` closes the Agent client, NTF supervisor,
   and XFTP agent. `disposeAgentClient` additionally kills the Agent thread
   and closes the database store; upstream comments mark it as test-only.

## Required bootstrap invariants

- **No passphrase-to-SQLCipher shortcut.** A passphrase is not a
  `ScrubbedBytes` database key. KDF choice, parameters, salt format, key
  rotation, and recovery behavior require a separate reviewed design and
  test vectors before implementation.
- **No shared database identity.** Each WordPress identity must map to an
  isolated Agent store and isolated Agent client. File paths must be generated
  from opaque server-side identifiers, never supplied by the browser.
- **No guessed relay configuration.** `InitialAgentServers` includes
  per-user SMP and XFTP server maps, NTF servers, network configuration,
  entitlement state, and service flags. A bootstrapper must validate and
  explicitly construct these values; it must not silently fall back to
  guessed public relays.
- **No unsafe default certificates.** `defaultAgentConfig` contains paths
  for certificate files that upstream says are not generated during
  initialization. Production startup must explicitly resolve the TLS
  configuration and prove the required files and permissions are valid.
- **Fail closed.** Missing vault key, invalid server configuration, migration
  failure, duplicate active identity, or failed authorization prevents Agent
  startup and prevents browser access.
- **Deterministic teardown.** Startup is staged and every acquired resource
  has a reverse-order cleanup action. Shutdown first stops request admission,
  then drains or explicitly rejects queued events, disconnects the Agent,
  and closes the store. Do not use the upstream test-only
  `disposeAgentClient` as an undocumented production lifecycle contract.
- **No browser exposure of native objects.** Neither `AgentClient`,
  `DBStore`, `ScrubbedBytes`, nor upstream existential event values cross
  the browser boundary. Only a separately reviewed, versioned projection may
  be exposed.

## Bootstrap state machine

```text
LOCKED
  -> AUTHORIZED
  -> VAULT_KEY_AVAILABLE
  -> STORE_OPEN
  -> STORE_MIGRATED
  -> SERVER_CONFIG_VALIDATED
  -> AGENT_RUNNING
  -> EVENT_CONSUMER_RUNNING
  -> STOPPING
  -> LOCKED
```

Any failure before `AGENT_RUNNING` must close the store and clear transient
key material. Any failure after startup must stop event delivery, disconnect
the Agent, close the store, and return to `LOCKED`. The state machine must
be serialized per identity to prevent two concurrent unlocks from creating
two Agent clients over one database.

## Implementation gates

1. Specify and independently review the vault KDF and SQLCipher key lifecycle.
2. Implement typed configuration constructors for `InitialAgentServers`
   from validated administrator-managed relay records.
3. Implement a native runtime owner with per-identity single-flight startup,
   staged acquisition, and reverse-order cleanup.
4. Add tests for migration failure, missing key, invalid relay config,
   duplicate startup, startup cancellation, Agent thread termination,
   queue drain, and lock/revoke during active delivery.
5. Only then add the authenticated browser transport. The browser must never
   connect directly to an SMP router and call it an Agent.

## Explicit non-claims

This contract does not implement the KDF, provision relays, create an Agent
store, start a live Agent, expose WSS, serialize Agent events, or establish
browser-to-Agent authentication. Native Linux compilation is not evidence of
a browser/WASM runtime or end-to-end interoperability.
