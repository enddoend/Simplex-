#!/usr/bin/env bash
set -euo pipefail

readonly UPSTREAM_REPOSITORY="https://github.com/simplex-chat/simplexmq.git"
readonly UPSTREAM_COMMIT="30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2"
readonly WORK_DIR="${RUNNER_TEMP:-$(mktemp -d)}/simplexmq-agent-wasm"

rm -rf "$WORK_DIR"
git clone --quiet --filter=blob:none --no-checkout "$UPSTREAM_REPOSITORY" "$WORK_DIR"
git -C "$WORK_DIR" fetch --quiet --depth=1 origin "$UPSTREAM_COMMIT"
git -C "$WORK_DIR" checkout --quiet --detach FETCH_HEAD

actual_commit="$(git -C "$WORK_DIR" rev-parse HEAD)"
if [[ "$actual_commit" != "$UPSTREAM_COMMIT" ]]; then
  echo "Unexpected SimpleXMQ revision: $actual_commit" >&2
  exit 1
fi

ghc_version="$(wasm32-wasi-ghc --numeric-version)"
cabal_version="$(wasm32-wasi-cabal --numeric-version)"
cabal_minor="$(cut -d. -f1,2 <<< "$cabal_version")"
printf 'WASM GHC: %s\nWASM Cabal: %s\n' "$ghc_version" "$cabal_version"

# aeson in the pinned SimpleXMQ dependency graph rejects GHC 9.14's
# ghc-prim 0.13; GHC 9.10 provides the compatible base/ghc-prim generation.
if [[ "$ghc_version" != 9.10.* ]]; then
  echo "Expected the pinned GHC 9.10 WASM flavour, got $ghc_version" >&2
  exit 1
fi

# ghc-wasm-meta documents Cabal 3.14 or earlier.
if [[ "$(printf '%s\n' 3.14 "$cabal_minor" | sort -V | tail -n1)" != 3.14 ]]; then
  echo "Cabal $cabal_version is newer than the supported 3.14 line" >&2
  exit 1
fi

cd "$WORK_DIR"
wasm32-wasi-cabal update

# Compile the complete pinned upstream Agent client library. Do not substitute
# a JS protocol implementation or disable upstream crypto/network/storage code.
wasm32-wasi-cabal build lib:simplexmq --flags=+client_library --jobs=2

echo "Pinned official SimpleX Agent WASM build: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Target: wasm32-wasi (browser feasibility; runtime/interoperability not implied)"
