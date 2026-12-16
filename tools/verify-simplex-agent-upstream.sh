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

for required in "$cabal_file" "$agent_module" "$protocol_doc"; do
  if [[ ! -s "$required" ]]; then
    echo "Missing required upstream source file: $required" >&2
    exit 1
  fi
done

grep -Fq 'Simplex.Messaging.Agent' "$cabal_file"
grep -Fq 'module Simplex.Messaging.Agent' "$agent_module"
grep -Fq 'AgentClient' "$agent_module"
grep -Fq 'getSMPAgentClient' "$agent_module"

# Ensure the protocol document is the expected v7 specification.
grep -Eiq 'Agent protocol version[[:space:]]*7|version[[:space:]]*7' "$protocol_doc"

for api_symbol in createConnection joinConnection allowConnection sendMessage ackMessage subscribeConnection synchronizeRatchet suspendConnection deleteConnection; do
  if ! grep -Fq "$api_symbol" "$agent_module"; then
    echo "Pinned upstream Agent API is missing expected symbol: $api_symbol" >&2
    exit 1
  fi
done

echo "SimpleX Agent upstream source contract: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Agent module: src/Simplex/Messaging/Agent.hs"
echo "Protocol specification: protocol/agent-protocol.md"
echo "NOTE: source contract verification is not a WASM build or runtime interoperability test."
