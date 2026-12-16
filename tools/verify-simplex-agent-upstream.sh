#!/usr/bin/env bash
set -euo pipefail

# Reviewed upstream pin. Update only with a deliberate protocol/security review.
readonly UPSTREAM_REPOSITORY="https://github.com/simplex-chat/simplexmq.git"
readonly UPSTREAM_COMMIT="30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2"
readonly WORK_DIR="${RUNNER_TEMP:-$(mktemp -d)}/simplexmq-agent-upstream"

rm -rf "$WORK_DIR"
mkdir -p "$WORK_DIR"
git -C "$WORK_DIR" init --quiet
git -C "$WORK_DIR" remote add origin "$UPSTREAM_REPOSITORY"
git -C "$WORK_DIR" fetch --quiet --depth=1 origin "$UPSTREAM_COMMIT"
git -C "$WORK_DIR" checkout --quiet --detach FETCH_HEAD

actual_commit="$(git -C "$WORK_DIR" rev-parse HEAD)"
if [[ "$actual_commit" != "$UPSTREAM_COMMIT" ]]; then
  echo "Unexpected SimpleXMQ source revision: $actual_commit" >&2
  exit 1
fi

cabal_file="$WORK_DIR/simplexmq.cabal"
agent_module="$WORK_DIR/src/Simplex/Messaging/Agent.hs"
protocol_doc="$WORK_DIR/protocol/agent-protocol.md"
agent_protocol_module="$WORK_DIR/src/Simplex/Messaging/Agent/Protocol.hs"

for required in "$cabal_file" "$agent_module" "$protocol_doc" "$agent_protocol_module"; do
  if [[ ! -s "$required" ]]; then
    echo "Missing required upstream source file: $required" >&2
    exit 1
  fi
done

grep -Fq 'Simplex.Messaging.Agent' "$cabal_file"
grep -Fq 'module Simplex.Messaging.Agent' "$agent_module"
grep -Fq 'AgentClient' "$agent_module"
grep -Fq 'getSMPAgentClient' "$agent_module"

# The public client-to-Agent API spec and the SMP Agent wire protocol have
# separate version numbers. Check each against its authoritative source.
grep -Eiq '^Version 7,' "$protocol_doc"
grep -Fq 'ratchetOnConfSMPAgentVersion = VersionSMPA 7' "$agent_protocol_module"
grep -Fq 'rpcAddressSMPAgentVersion = VersionSMPA 8' "$agent_protocol_module"
grep -Fq 'currentSMPAgentVersion = VersionSMPA 8' "$agent_protocol_module"

for api_symbol in createConnection joinConnection allowConnection sendMessage ackMessage subscribeConnection synchronizeRatchet suspendConnection deleteConnection; do
  if ! grep -Fq "$api_symbol" "$agent_module"; then
    echo "Pinned upstream Agent API is missing expected symbol: $api_symbol" >&2
    exit 1
  fi
done

# Check the actual typed AgentClient function signatures, not just symbol names.
# Prefixes are kept deliberately stable while still detecting incompatible API drift.
for signature in \
  'createConnection :: ConnectionModeI c => AgentClient -> NetworkRequestMode' \
  'joinConnection :: AgentClient -> NetworkRequestMode -> UserId -> ConnId' \
  'allowConnection :: AgentClient -> ConnId -> ConfirmationId -> ConnInfo' \
  'sendMessage :: AgentClient -> ConnId -> PQEncryption -> MsgFlags -> MsgBody' \
  'ackMessage :: AgentClient -> ConnId -> AgentMsgId -> Maybe MsgReceiptInfo' \
  'subscribeConnection :: AgentClient -> ConnId -> AE ()' \
  'synchronizeRatchet :: AgentClient -> ConnId -> PQSupport -> Bool' \
  'suspendConnection :: AgentClient -> NetworkRequestMode -> ConnId' \
  'deleteConnection :: AgentClient -> NetworkRequestMode -> ConnId'; do
  if ! grep -Fq "$signature" "$agent_module"; then
    echo "Pinned upstream AgentClient signature changed or missing: $signature" >&2
    exit 1
  fi
done

# Cross-check the browser gateway's argument counts against the pinned Haskell
# signatures. The AgentClient handle itself is not passed through the bridge.
session_module="assets/js/protocol/smp-agent-session.js"
if [[ ! -s "$session_module" ]]; then
  echo "Missing browser Agent session gateway: $session_module" >&2
  exit 1
fi

for operation in createConnection joinConnection allowConnection sendMessage ackMessage subscribeConnection synchronizeRatchet suspendConnection deleteConnection; do
  upstream_signature="$(grep -E "^${operation} ::" "$agent_module" | head -n 1)"
  if [[ -z "$upstream_signature" || "$upstream_signature" != *"AgentClient -> "* ]]; then
    echo "Cannot extract pinned AgentClient signature for $operation" >&2
    exit 1
  fi
  upstream_arguments="${upstream_signature#*AgentClient -> }"
  upstream_arity="$(grep -o ' -> ' <<< "$upstream_arguments" | wc -l | tr -d ' ')"
  browser_arity="$(sed -nE "s/^[[:space:]]*${operation}: ([0-9]+),?$/\\1/p" "$session_module")"
  if [[ -z "$browser_arity" || "$browser_arity" != "$upstream_arity" ]]; then
    echo "Agent operation arity mismatch for $operation: upstream=$upstream_arity browser=$browser_arity" >&2
    exit 1
  fi
  echo "Agent operation arity: $operation=$browser_arity"
done

# Pin the typed message-event payloads in the upstream protocol implementation.
for event_signature in \
  'MSG :: MsgMeta -> MsgFlags -> MsgBody' \
  'SENT :: AgentMsgId -> Maybe SMPServer' \
  'RCVD :: MsgMeta -> NonEmpty MsgReceipt' \
  'RSYNC :: RatchetSyncState -> Maybe AgentCryptoError -> ConnectionStats'; do
  if ! grep -Fq "$event_signature" "$agent_protocol_module"; then
    echo "Pinned upstream Agent event signature changed or missing: $event_signature" >&2
    exit 1
  fi
done


# Verify the complete typed signatures against a machine-readable contract used
# by the adapter implementation work. This intentionally validates provenance,
# not JSON serialization or a remote bridge wire format.
manifest_file="assets/js/protocol/simplex-agent-api-v7-signatures.json"
if [[ ! -s "$manifest_file" ]]; then
  echo "Missing typed SimpleX Agent API signature manifest: $manifest_file" >&2
  exit 1
fi
python3 - "$agent_module" "$manifest_file" "$UPSTREAM_COMMIT" <<'PY'
import json
import pathlib
import sys

agent_path, manifest_path, expected_commit = sys.argv[1:]
source_lines = pathlib.Path(agent_path).read_text(encoding="utf-8").splitlines()
manifest = json.loads(pathlib.Path(manifest_path).read_text(encoding="utf-8"))

if manifest.get("agentApiVersion") != 7 or manifest.get("smpAgentProtocolVersion") != 8:
    raise SystemExit("Typed signature manifest has an unexpected protocol version.")
if manifest.get("upstreamCommit") != expected_commit:
    raise SystemExit("Typed signature manifest is not pinned to the verified upstream commit.")

operations = manifest.get("operations")
expected_names = {
    "createConnection", "joinConnection", "allowConnection", "sendMessage",
    "ackMessage", "subscribeConnection", "synchronizeRatchet",
    "suspendConnection", "deleteConnection",
}
if not isinstance(operations, dict) or set(operations) != expected_names:
    raise SystemExit("Typed signature manifest operation set is incomplete or unexpected.")

for name in sorted(expected_names):
    entry = operations[name]
    if not isinstance(entry, dict) or not isinstance(entry.get("signature"), str):
        raise SystemExit(f"Invalid typed signature manifest entry: {name}")
    prefix = f"{name} :: "
    matching = [line[len(prefix):].strip() for line in source_lines if line.startswith(prefix)]
    if len(matching) != 1 or matching[0] != entry["signature"]:
        raise SystemExit(f"Full pinned Haskell signature mismatch for {name}")
    if "AgentClient -> " not in matching[0]:
        raise SystemExit(f"AgentClient handle missing from upstream signature for {name}")
    # createConnection has a leading typeclass constraint before AgentClient.
    argument_types = matching[0].split("AgentClient -> ", 1)[1]
    actual_arity = argument_types.count(" -> ")
    if entry.get("argumentCount") != actual_arity:
        raise SystemExit(
            f"Manifest arity mismatch for {name}: "
            f"manifest={entry.get('argumentCount')} upstream={actual_arity}"
        )
    print(f"Agent typed signature: {name} ({actual_arity} args)")

print("Complete typed Agent API signature manifest: PASS")
PY


# Pin the complete upstream AEvent GADT constructor set and its entity scopes.
# The Agent event envelope is a typed Haskell tuple, not a JSON wire format.
event_manifest="assets/js/protocol/simplex-agent-v7-events.json"
if [[ ! -s "$event_manifest" ]]; then
  echo "Missing SimpleX Agent event type manifest: $event_manifest" >&2
  exit 1
fi
python3 - "$agent_protocol_module" "$event_manifest" "$UPSTREAM_COMMIT" <<'PY'
import json
import pathlib
import sys

protocol_path, manifest_path, expected_commit = sys.argv[1:]
lines = pathlib.Path(protocol_path).read_text(encoding="utf-8").splitlines()
manifest = json.loads(pathlib.Path(manifest_path).read_text(encoding="utf-8"))

if manifest.get("agentApiVersion") != 7 or manifest.get("smpAgentProtocolVersion") != 8:
    raise SystemExit("Event manifest has an unexpected protocol version.")
if manifest.get("upstreamCommit") != expected_commit:
    raise SystemExit("Event manifest is not pinned to the verified upstream commit.")
if manifest.get("eventType") != "AEvent" or manifest.get("envelopeType") != "ATransmission":
    raise SystemExit("Unexpected Agent event type/envelope in manifest.")

expected_envelope = "type ATransmission = (ACorrId, AEntityId, AEvt)"
if expected_envelope not in lines or manifest.get("envelopeSignature") != "(ACorrId, AEntityId, AEvt)":
    raise SystemExit("Pinned Agent event transmission envelope changed.")

try:
    start = next(i for i, line in enumerate(lines) if line.startswith("data AEvent (e :: AEntity) where"))
    end = next(i for i in range(start + 1, len(lines)) if lines[i].startswith("deriving instance Eq (AEvent e)"))
except StopIteration:
    raise SystemExit("Cannot locate the pinned AEvent GADT definition.")

source_constructors = {}
for line in lines[start + 1:end]:
    clean = line.split(" --", 1)[0].strip()
    if " :: " in clean:
        name, signature = clean.split(" :: ", 1)
        source_constructors[name] = signature

events = manifest.get("events")
if not isinstance(events, dict) or set(events) != set(source_constructors):
    missing = sorted(set(source_constructors) - set(events or {}))
    extra = sorted(set(events or {}) - set(source_constructors))
    raise SystemExit(f"AEvent constructor set mismatch; missing={missing}, extra={extra}")

entity_suffixes = {
    "connection": "AEvent AEConn",
    "none": "AEvent AENone",
    "receive-file": "AEvent AERcvFile",
    "send-file": "AEvent AESndFile",
}
for name, entry in sorted(events.items()):
    if not isinstance(entry, dict) or entry.get("signature") != source_constructors[name]:
        raise SystemExit(f"AEvent signature mismatch for constructor {name}")
    entity = entry.get("entity")
    if entity not in entity_suffixes or not entry["signature"].endswith(entity_suffixes[entity]):
        raise SystemExit(f"AEvent entity scope mismatch for constructor {name}")
    print(f"Agent event type: {name} ({entity})")

print(f"Complete AEvent GADT contract: PASS ({len(events)} constructors)")
PY

echo "SimpleX Agent upstream source contract: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Agent module: src/Simplex/Messaging/Agent.hs"
echo "Client API specification: protocol/agent-protocol.md (v7)"
echo "SMP Agent wire protocol: src/Simplex/Messaging/Agent/Protocol.hs (v8)"
echo "NOTE: source contract verification is not a WASM build or runtime interoperability test."
