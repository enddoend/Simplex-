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
printf 'WASM GHC: %s\nWASM Cabal: %s\n' "$ghc_version" "$cabal_version"

# At the pinned upstream commit, simplexmq.cabal requires
# template-haskell ==2.20.* for GHC >=9.6.2. GHC 9.6 supplies TH 2.20.
# It also supplies ghc-prim 0.10, within the pinned aeson <0.12 bound.
if [[ "$ghc_version" != 9.6.* ]]; then
  echo "Expected the pinned GHC 9.6 WASM flavour, got $ghc_version" >&2
  exit 1
fi

cd "$WORK_DIR"
wasm32-wasi-cabal update

# basement-0.0.16 predates WASI detection. Its platform header treats WASI's
# POSIX-compatible libc as an unknown compiler. Build the exact Hackage
# release as a local, narrowly patched dependency; do not alter SimpleXMQ,
# crypto, network, or SQLCipher sources.
readonly PATCH_DIR="$WORK_DIR/wasm-patches"
mkdir -p "$PATCH_DIR"
curl --fail --location --silent --show-error \
  "https://hackage.haskell.org/package/basement-0.0.16/basement-0.0.16.tar.gz" \
  | tar -xz -C "$PATCH_DIR"
readonly BASEMENT_DIR="$PATCH_DIR/basement-0.0.16"
readonly SYSTEM_HEADER="$BASEMENT_DIR/cbits/foundation_system.h"
if [[ ! -f "$SYSTEM_HEADER" ]]; then
  echo "Expected basement platform header not found: $SYSTEM_HEADER" >&2
  exit 1
fi
python3 - "$SYSTEM_HEADER" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
needle = "#elif __unix__ // all unices not caught above"
patch = """#elif defined(__wasi__)
    #define FOUNDATION_SYSTEM_UNIX
    #define FOUNDATION_SYSTEM_WASI
    // WASI exposes a POSIX-compatible libc; keep it distinct from Linux.
#elif __unix__ // all unices not caught above"""
if "FOUNDATION_SYSTEM_WASI" not in source:
    if needle not in source:
        raise SystemExit("basement platform header changed; refusing an unverified patch")
    source = source.replace(needle, patch, 1)
path.write_text(source)
if "FOUNDATION_SYSTEM_WASI" not in path.read_text():
    raise SystemExit("WASI platform patch verification failed")
PY


# WASI's libc is POSIX-like, but it does not expose a terminal device or
# struct winsize. Keep the package's UNIX APIs enabled while excluding only
# the terminal-size ioctl implementation; its documented 80x24 fallback is
# used on unsupported systems. This does not stub networking or cryptography.
readonly SIZE_SOURCE="$BASEMENT_DIR/Basement/Terminal/Size.hsc"
if [[ ! -f "$SIZE_SOURCE" ]]; then
  echo "Expected basement terminal-size source not found: $SIZE_SOURCE" >&2
  exit 1
fi
python3 - "$SIZE_SOURCE" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
old_if = "#ifdef FOUNDATION_SYSTEM_UNIX"
new_if = "#if defined(FOUNDATION_SYSTEM_UNIX) && !defined(FOUNDATION_SYSTEM_WASI)"
old_elif = "#elif defined FOUNDATION_SYSTEM_UNIX"
new_elif = "#elif defined(FOUNDATION_SYSTEM_UNIX) && !defined(FOUNDATION_SYSTEM_WASI)"
if "FOUNDATION_SYSTEM_WASI" not in source:
    if old_if not in source or old_elif not in source:
        raise SystemExit("basement terminal-size guards changed; refusing an unverified patch")
    source = source.replace(old_if, new_if)
    source = source.replace(old_elif, new_elif)
path.write_text(source)
check = path.read_text()
if old_if in check or old_elif in check or check.count("!defined(FOUNDATION_SYSTEM_WASI)") < 2:
    raise SystemExit("WASI terminal-size guard verification failed")
PY

# basement 0.0.16 uses the removed GHC.IntWord64 module on 32-bit targets
# with modern GHC. Apply Debian's narrowly scoped upstream-package portability
# patch for GHC >= 9.4. It updates the affected primitive imports/conversions;
# it does not replace crypto, networking, or storage implementations.
readonly BASEMENT_PORTABILITY_PATCH="$PATCH_DIR/basement-ghc-9.4-32bit.patch"
curl --fail --location --silent --show-error \
  "https://sources.debian.org/data/main/h/haskell-basement/0.0.16-4/debian/patches/573.patch" \
  --output "$BASEMENT_PORTABILITY_PATCH"
if ! grep -q "Fix build on 32-bit architectures" "$BASEMENT_PORTABILITY_PATCH" ||
   ! grep -q "Basement/Numerical/Conversion.hs" "$BASEMENT_PORTABILITY_PATCH" ||
   ! grep -q "GHC.Exts" "$BASEMENT_PORTABILITY_PATCH"; then
  echo "Unexpected basement GHC 9.4 portability patch; refusing to apply it" >&2
  exit 1
fi
git -C "$BASEMENT_DIR" init --quiet
git -C "$BASEMENT_DIR" add .
git -C "$BASEMENT_DIR" -c user.name=CI -c user.email=ci@example.invalid commit --quiet -m "basement 0.0.16 pristine source"
if ! git -C "$BASEMENT_DIR" apply --check "$BASEMENT_PORTABILITY_PATCH"; then
  echo "basement portability patch no longer applies cleanly" >&2
  exit 1
fi
git -C "$BASEMENT_DIR" apply "$BASEMENT_PORTABILITY_PATCH"
for source in Basement/Bits.hs Basement/Numerical/Additive.hs Basement/Numerical/Conversion.hs Basement/PrimType.hs Basement/Types/OffsetSize.hs; do
  if ! grep -q "GHC.Exts" "$BASEMENT_DIR/$source"; then
    echo "Expected GHC.Exts compatibility import missing in $source" >&2
    exit 1
  fi
done

# Cabal project files are additive: this local package overrides the indexed
# basement package at the same version while leaving all other pins intact.
cat > cabal.project.local <<'EOF'
packages: ./wasm-patches/basement-0.0.16
EOF

# Compile the complete pinned upstream Agent client library. Do not substitute
# a JS protocol implementation or disable upstream crypto/network/storage code. Do not substitute
# a JS protocol implementation or disable upstream crypto/network/storage code.
wasm32-wasi-cabal build lib:simplexmq --flags=+client_library --jobs=2

echo "Pinned official SimpleX Agent WASM build: PASS"
echo "Repository: $UPSTREAM_REPOSITORY"
echo "Commit: $actual_commit"
echo "Target: wasm32-wasi (browser feasibility; runtime/interoperability not implied)"
