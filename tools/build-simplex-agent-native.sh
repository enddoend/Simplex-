#!/usr/bin/env bash
set -euo pipefail

readonly UPSTREAM_REPOSITORY="https://github.com/simplex-chat/simplexmq.git"
readonly UPSTREAM_COMMIT="30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2"
readonly WORK_DIR="${RUNNER_TEMP:-$(mktemp -d)}/simplexmq-agent-native"

rm -rf "$WORK_DIR"
git clone --quiet --filter=blob:none --no-checkout "$UPSTREAM_REPOSITORY" "$WORK_DIR"
git -C "$WORK_DIR" fetch --quiet --depth=1 origin "$UPSTREAM_COMMIT"
git -C "$WORK_DIR" checkout --quiet --detach FETCH_HEAD
# The pinned Cabal manifest compiles sources from blst and libbbs submodules.
# Initialize the exact gitlink revisions recorded by the pinned SimpleXMQ commit.
git -C "$WORK_DIR" submodule sync --recursive
git -C "$WORK_DIR" submodule update --init --recursive

actual_commit="$(git -C "$WORK_DIR" rev-parse HEAD)"
if [[ "$actual_commit" != "$UPSTREAM_COMMIT" ]]; then
  echo "Unexpected SimpleXMQ revision: $actual_commit" >&2
  exit 1
fi

cd "$WORK_DIR"
cabal --version
ghc --version
cabal update

# This builds the official upstream client library, including the Agent module,
# against the pinned source and its declared native crypto/storage/network stack.
# It is deliberately a native Linux baseline, not a browser/WASM build.
cabal build lib:simplexmq --flags=+client_library --jobs=2

echo "Pinned SimpleX Agent native client-library build: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Target: native Linux (not WASM)"
