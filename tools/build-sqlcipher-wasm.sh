#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="${ROOT_DIR}/.build/sqlcipher-wasm"
OUT_DIR="${ROOT_DIR}/build-artifacts/sqlcipher-wasm"
SQLCIPHER_REV="9c847bda1c2a24f1fdec634399529253163766fc"
SQLCIPHER_TAG="v4.22.0"
OPENSSL_REV="fb7fab9fa6f4869eaa8fbb97e0d593159f03ffe4"
OPENSSL_TAG="openssl-3.3.2"
EMSCRIPTEN_VERSION="4.0.12"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
require_command() { command -v "$1" >/dev/null 2>&1 || fail "Missing build tool: $1"; }
replace_exact_count() {
  local file="$1" old="$2" new="$3" expected="${4:-1}"
  OLD_TEXT="$old" NEW_TEXT="$new" EXPECTED_COUNT="$expected" python3 - "$file" <<'PY'
import os, pathlib, sys
p = pathlib.Path(sys.argv[1])
s = p.read_text()
old = os.environ["OLD_TEXT"]
new = os.environ["NEW_TEXT"]
expected = int(os.environ["EXPECTED_COUNT"])
count = s.count(old)
if count != expected:
    raise SystemExit(f"Expected {expected} patch anchors in {p}; found {count}")
p.write_text(s.replace(old, new))
PY
}

for cmd in git make cc emcc emar emranlib emmake python3 node sha256sum; do require_command "$cmd"; done
# SQLite WASM builds a native host-side c-pp helper with SQLCipher enabled.
# That helper must link against the host OpenSSL libcrypto; the final WASM
# target separately links the pinned WebAssembly libcrypto archive.
printf "int main(void){return 0;}\\n" | cc -x c - -o /tmp/pfcc-host-openssl-check -lcrypto || fail "Host OpenSSL libcrypto development files are required for SQLCipher c-pp." 
rm -f /tmp/pfcc-host-openssl-check
[[ -n "${EMSDK:-}" && -d "$EMSDK" ]] || fail "EMSDK must point to the activated Emscripten SDK."
EMCC_VERSION_LINE="$(emcc --version | head -n 1)"
[[ "$EMCC_VERSION_LINE" == *"$EMSCRIPTEN_VERSION"* ]] || fail "Expected Emscripten $EMSCRIPTEN_VERSION; found: $EMCC_VERSION_LINE"

rm -rf "$WORK_DIR" "$OUT_DIR"
mkdir -p "$WORK_DIR" "$OUT_DIR"

printf '%s\n' '[1/5] Fetching pinned official SQLCipher source'
git clone --filter=blob:none https://github.com/sqlcipher/sqlcipher.git "$WORK_DIR/sqlcipher"
git -C "$WORK_DIR/sqlcipher" checkout --detach "$SQLCIPHER_REV"
[[ "$(git -C "$WORK_DIR/sqlcipher" rev-parse HEAD)" == "$SQLCIPHER_REV" ]] || fail "SQLCipher source revision mismatch."
[[ "$(git -C "$WORK_DIR/sqlcipher" describe --tags --exact-match 2>/dev/null || true)" == "$SQLCIPHER_TAG" ]] || fail "SQLCipher release tag does not match the pinned commit."

printf '%s\n' '[2/5] Fetching pinned OpenSSL source'
git clone --filter=blob:none https://github.com/openssl/openssl.git "$WORK_DIR/openssl"
git -C "$WORK_DIR/openssl" checkout --detach "$OPENSSL_REV"
[[ "$(git -C "$WORK_DIR/openssl" rev-parse HEAD)" == "$OPENSSL_REV" ]] || fail "OpenSSL source revision mismatch."
[[ "$(git -C "$WORK_DIR/openssl" describe --tags --exact-match 2>/dev/null || true)" == "$OPENSSL_TAG" ]] || fail "OpenSSL release tag does not match the pinned commit."

OPENSSL_SRC="$WORK_DIR/openssl"
OPENSSL_PREFIX="$WORK_DIR/openssl-wasm"
mkdir -p "$OPENSSL_PREFIX"
printf '%s\n' '[3/5] Compiling OpenSSL 3.3.2 for WebAssembly'
(
  cd "$OPENSSL_SRC"
  # SQLCipher links libcrypto only; omitting OpenSSL command-line apps avoids
  # compiling unrelated app support while preserving the pinned crypto library.
  ./Configure linux-generic32 no-asm no-threads no-engine no-hw no-apps no-weak-ssl-ciphers no-dtls no-shared no-dso no-tests \
    --prefix="$OPENSSL_PREFIX" --openssldir="$OPENSSL_PREFIX" \
    CC=emcc AR=emar RANLIB=emranlib CFLAGS="-O2 -fPIC"
  emmake make -j2 build_libs
  mkdir -p "$OPENSSL_PREFIX/lib" "$OPENSSL_PREFIX/include"
  cp libcrypto.a "$OPENSSL_PREFIX/lib/"
  cp -R include/openssl "$OPENSSL_PREFIX/include/"
)
[[ -s "$OPENSSL_PREFIX/lib/libcrypto.a" ]] || fail "OpenSSL WebAssembly static library was not produced."

SQLCIPHER_SRC="$WORK_DIR/sqlcipher"
printf '%s\n' '[4/5] Configuring official SQLCipher WebAssembly build'
(
  cd "$SQLCIPHER_SRC"
  ./configure --with-emsdk="$EMSDK" --with-tempstore=yes
  # SQLCipher's amalgamation preprocessor (c-pp) enforces these lifecycle
  # hooks independently of the final Emscripten compile. Pass them to this
  # first make invocation as well as to the later sqlite3.mjs link.
  SQLCIPHER_WASM_CFLAGS="-D__wasm__ -DSQLITE_HAS_CODEC -DSQLCIPHER_CRYPTO_OPENSSL -DSQLITE_EXTRA_INIT=sqlcipher_extra_init -DSQLITE_EXTRA_INIT_MUTEXED=sqlcipher_extra_init -DSQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown -DSQLITE_THREADSAFE=1 -I$OPENSSL_PREFIX/include"
  make sqlite3.c "cflags.sqlite3=$SQLCIPHER_WASM_CFLAGS"
  [[ -s sqlite3.c && -s sqlite3.h ]] || fail "SQLCipher amalgamation generation failed."
  grep -q "#elif defined(__wasm__)" src/sqlcipher.c || fail "Pinned SQLCipher source lacks the WebAssembly finalizer guard."
  grep -q "WebAssembly objects cannot hold a .fini_array section" sqlite3.c || fail "Generated amalgamation does not include the WebAssembly shutdown fix."

  # The upstream WASM target does not inherit cflags.sqlite3 for its Emscripten
  # compilation. Add the pinned OpenSSL WASM include directory to SQLITE_OPT so
  # sqlite3-wasm.c can resolve OpenSSL headers in the final target.
  replace_exact_count ext/wasm/GNUmakefile 'SQLITE_OPT.common = \
  -DSQLITE_THREADSAFE=0 \
' 'SQLITE_OPT.common = \
  $(sqlcipher.openssl.include) \
  -DSQLITE_THREADSAFE=0 \
' 1

  # SQLCipher requires thread safety to remain enabled. The upstream
  # SQLite WASM makefile defaults this target to SQLITE_THREADSAFE=0.
  # The generated sqlite3.wasm target must compile the amalgamation with SQLCipher's codec enabled.
  # Supplying cflags.sqlite3 on the make command alone did not reach every generated recipe,
  # leaving the SQLCipher key APIs absent while the upstream export list still requested them.
  replace_exact_count ext/wasm/GNUmakefile '-DSQLITE_THREADSAFE=0' '-DSQLITE_THREADSAFE=1 -DSQLITE_HAS_CODEC -DSQLCIPHER_CRYPTO_OPENSSL -DSQLITE_EXTRA_INIT=sqlcipher_extra_init -DSQLITE_EXTRA_INIT_MUTEXED=sqlcipher_extra_init -DSQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown' 2

  # SQLCipher key/rekey entry points are not in the upstream SQLite WASM
  # export allow-list. Export them explicitly so the worker runtime can call
  # the codec API instead of merely shipping a codec-enabled but unusable module.
  replace_exact_count ext/wasm/api/EXPORTED_FUNCTIONS.c-pp '_sqlite3_vfs_unregister' '_sqlite3_vfs_unregister
_sqlite3_key
_sqlite3_key_v2
_sqlite3_rekey
_sqlite3_rekey_v2' 1

  # The c-pp helper is a native host executable, not a WASM binary. Enabling
  # SQLCIPHER_CRYPTO_OPENSSL makes its amalgamation reference libcrypto symbols;
  # link the host OpenSSL library here. The final Emscripten recipe below keeps
  # using the separately compiled pinned OpenSSL WASM archive.
  replace_exact_count ext/wasm/GNUmakefile '-DCMPP_OMIT_D_PIPE -lm' '-DCMPP_OMIT_D_PIPE -lm -lcrypto' 1

  # Keep the upstream sqlite3-wasm Emscripten glue and SAH Pool VFS,
  # but append the OpenSSL static archive after the C sources at link time.
  # Upstream changed its build generator after SQLCipher 4.9.0. Patch both
  # generated recipe templates so the OpenSSL archive is linked after C input.
  replace_exact_count ext/wasm/mkwasmbuilds.c '" $(cflags.wasm_extra_init) $(sqlite3-wasm.c.in)\n"' \
    '" $(cflags.wasm_extra_init) $(sqlite3-wasm.c.in) $(sqlcipher.extra.libs)\n"' 2

  node "$ROOT_DIR/tools/patch-sqlcipher-opfs-sahpool-shutdown.cjs" \
    "$SQLCIPHER_SRC/ext/wasm/api/sqlite3-vfs-opfs-sahpool.c-pp.js"

  # SQLCipher's source selects its WebAssembly-safe atexit lifecycle only
  # when __wasm__ is defined. Emscripten does not define that project macro
  # automatically; without it sqlcipher.c emits an unsupported .fini_array.
  # GNUmakefile exposes the generated file as jswasm/sqlite3.mjs;
  # sqlite3.mjs is a variable value, not a standalone make target.
  make -C ext/wasm jswasm/sqlite3.mjs \
    "cflags.sqlite3=$SQLCIPHER_WASM_CFLAGS" \
    "sqlcipher.openssl.include=-I$OPENSSL_PREFIX/include" \
    "sqlcipher.extra.libs=$OPENSSL_PREFIX/lib/libcrypto.a"
)

printf '%s\n' '[5/5] Verifying and packaging SQLCipher WASM outputs'
JS_FILE="$SQLCIPHER_SRC/ext/wasm/jswasm/esm/sqlite3.mjs"
WASM_FILE="$SQLCIPHER_SRC/ext/wasm/jswasm/esm/sqlite3.wasm"
[[ -s "$JS_FILE" ]] || fail "The ESM JavaScript loader was not generated."
[[ -s "$WASM_FILE" ]] || fail "The WebAssembly binary was not generated."

cp "$JS_FILE" "$OUT_DIR/sqlite3.mjs"
cp "$WASM_FILE" "$OUT_DIR/sqlite3.wasm"
node - "$OUT_DIR/sqlite3.wasm" "$OUT_DIR/sqlite3.mjs" <<'NODE'
const fs = require('node:fs');
const wasmPath = process.argv[2];
const jsPath = process.argv[3];
const bytes = fs.readFileSync(wasmPath);
if (bytes.length < 8 || !WebAssembly.validate(bytes)) {
  throw new Error('Generated SQLCipher artifact is not a valid WebAssembly module.');
}
const js = fs.readFileSync(jsPath, 'utf8');
for (const marker of ['sqlite3InitModule', 'installOpfsSAHPoolVfs', 'OpfsSAHPoolDb']) {
  if (!js.includes(marker)) throw new Error('Generated loader is missing required upstream API: ' + marker);
}
if (!bytes.includes(Buffer.from('cipher_version'))) {
  throw new Error('Generated WebAssembly module does not contain the SQLCipher cipher_version implementation marker.');
}
const wasmModule = new WebAssembly.Module(bytes);
const exports = new Set(WebAssembly.Module.exports(wasmModule).map(entry => entry.name));
for (const api of ['sqlite3_key', 'sqlite3_key_v2', 'sqlite3_rekey', 'sqlite3_rekey_v2']) {
  if (!exports.has(api) && !exports.has('_' + api)) {
    throw new Error('Generated WebAssembly module is missing the SQLCipher codec export: ' + api);
  }
}
NODE

EMCC_VERSION="$(emcc --version | head -n 1)"
WASM_SHA256="$(sha256sum "$OUT_DIR/sqlite3.wasm" | awk '{print $1}')"
JS_SHA256="$(sha256sum "$OUT_DIR/sqlite3.mjs" | awk '{print $1}')"
cat > "$OUT_DIR/manifest.json" <<EOF
{
  "engine": "SQLCipher",
  "sqlcipherSourceRevision": "$SQLCIPHER_REV",
  "sqlcipherReleaseTag": "$SQLCIPHER_TAG",
  "opensslSourceRevision": "$OPENSSL_REV",
  "opensslReleaseTag": "$OPENSSL_TAG",
  "emscripten": "$EMCC_VERSION",
  "format": "wasm32-emscripten",
  "vfs": "opfs-sahpool",
  "shutdownPatch": "non-destructive-v1",
  "wasm": { "file": "sqlite3.wasm", "sha256": "$WASM_SHA256" },
  "loader": { "file": "sqlite3.mjs", "sha256": "$JS_SHA256" },
  "verification": {
    "wasmValidate": true,
    "loaderExportsSahPoolApi": true,
    "cipherVersionMarkerPresent": true,
    "keyApiExportsPresent": true,
    "runtimeEncryptionFixture": false
  }
}
EOF
(
  cd "$OUT_DIR"
  zip -9 -q sqlcipher-wasm-engine.zip sqlite3.mjs sqlite3.wasm manifest.json
)
printf 'SQLCipher WASM build produced: %s\n' "$OUT_DIR"
ls -lh "$OUT_DIR"
