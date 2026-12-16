#!/usr/bin/env bash
set -euo pipefail

readonly UPSTREAM_REPOSITORY="https://github.com/simplex-chat/simplexmq.git"
readonly UPSTREAM_COMMIT="30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2"
readonly WORK_DIR="${RUNNER_TEMP:-$(mktemp -d)}/simplexmq-agent-event-queue"
readonly BRIDGE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/native-agent-bridge"
readonly PROJECT_FILE="${RUNNER_TEMP:-$(mktemp -d)}/simplex-agent-event-queue.cabal.project"

rm -rf "$WORK_DIR"
git clone --quiet --filter=blob:none --no-checkout "$UPSTREAM_REPOSITORY" "$WORK_DIR"
git -C "$WORK_DIR" fetch --quiet --depth=1 origin "$UPSTREAM_COMMIT"
git -C "$WORK_DIR" checkout --quiet --detach FETCH_HEAD
git -C "$WORK_DIR" submodule sync --recursive
git -C "$WORK_DIR" submodule update --init --recursive

actual_commit="$(git -C "$WORK_DIR" rev-parse HEAD)"
if [[ "$actual_commit" != "$UPSTREAM_COMMIT" ]]; then
  echo "Unexpected SimpleXMQ revision: $actual_commit" >&2
  exit 1
fi

cat > "$PROJECT_FILE" <<EOF
import: $WORK_DIR/cabal.project
packages:
  $BRIDGE_DIR

package simplexmq
  flags: +client_library
EOF

cabal --version
ghc --version
cabal update
cabal test --project-file="$PROJECT_FILE" simplex-agent-event-queue --jobs=2

echo "Pinned SimpleX Agent event queue adapter build: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Target: native Linux; no bridge transport or JSON codec is implemented"
