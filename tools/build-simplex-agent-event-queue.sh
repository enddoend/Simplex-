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

# Preserve the upstream source-repository-package declarations for
# direct-sqlcipher, sqlcipher-simple, aeson, and the pinned transport forks.
# Add the adapter as a second local package without replacing that project.
python3 - "$WORK_DIR/cabal.project" "$BRIDGE_DIR" <<'PY'
import pathlib
import sys

project = pathlib.Path(sys.argv[1])
bridge = sys.argv[2]
content = project.read_text(encoding="utf-8")
import re

pattern = re.compile(r"(?m)^packages:\s*\.\s*$")
content, replacements = pattern.subn(lambda _: f"packages: . {bridge}", content, count=1)
if replacements != 1:
    raise SystemExit("Expected exactly one active upstream cabal.project package declaration")
content += chr(10) + "package simplexmq" + chr(10) + "  flags: +client_library" + chr(10)
project.write_text(content, encoding="utf-8")
if f"packages: . {bridge}" not in content.splitlines():
    raise SystemExit("Adapter package was not added to the upstream Cabal project")
if "  flags: +client_library" not in content.splitlines():
    raise SystemExit("Official simplexmq client_library flag was not enabled")
PY

cd "$WORK_DIR"
cabal --version
ghc --version
cabal update
cabal test --project-file="$WORK_DIR/cabal.project" simplex-agent-event-queue --jobs=2

echo "Pinned SimpleX Agent event queue adapter build: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Target: native Linux; no bridge transport or JSON codec is implemented"
