'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const script = fs.readFileSync(
  path.join(__dirname, '../../tools/build-sqlcipher-wasm.sh'),
  'utf8'
);

const requiredLifecycleFlags = [
  '-DSQLITE_EXTRA_INIT=sqlcipher_extra_init',
  '-DSQLITE_EXTRA_INIT_MUTEXED=sqlcipher_extra_init',
  '-DSQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown'
];

test('SQLCipher lifecycle hooks are included in the primary WASM compiler flags', () => {
  const declaration = script.match(/SQLCIPHER_WASM_CFLAGS="([^"]+)"/);
  assert.ok(declaration, 'SQLCIPHER_WASM_CFLAGS must be declared');
  for (const flag of requiredLifecycleFlags) {
    assert.ok(declaration[1].includes(flag), 'Missing primary compiler flag: ' + flag);
  }
});

test('SQLCipher lifecycle hooks are also passed to SQLite WASM c-pp make recipes', () => {
  const patch = script.match(
    /replace_exact_count ext\/wasm\/GNUmakefile '([^']+)' '([^']+)' 2/
  );
  assert.ok(patch, 'GNUmakefile patch must target both upstream THREADSAFE definitions');
  for (const flag of requiredLifecycleFlags) {
    assert.ok(patch[2].includes(flag), 'Missing c-pp make recipe flag: ' + flag);
  }
  assert.equal(patch[2].includes('-DSQLITE_THREADSAFE=1'), true);
  assert.equal(patch[2].includes('-DSQLITE_HAS_CODEC'), true);
  assert.equal(patch[2].includes('-DSQLCIPHER_CRYPTO_OPENSSL'), true);
});

test('native c-pp helper links host OpenSSL separately from the pinned WASM archive', () => {
  assert.ok(script.includes("replace_exact_count ext/wasm/GNUmakefile '-DCMPP_OMIT_D_PIPE -lm' '-DCMPP_OMIT_D_PIPE -lm -lcrypto' 1"));
  assert.match(script, /Host OpenSSL libcrypto development files are required/);
  assert.match(script, /separately compiled pinned OpenSSL WASM archive/);
});

test('the build fails closed if upstream GNUmakefile patch anchors drift', () => {
  assert.match(script, /replace_exact_count ext\/wasm\/GNUmakefile/);
  assert.ok(script.includes('Expected {expected} patch anchors'));
});

test('the final Emscripten target receives the pinned OpenSSL WASM include path', () => {
  assert.ok(script.includes("replace_exact_count ext/wasm/GNUmakefile 'SQLITE_OPT.common ="));
  assert.ok(script.includes('$(sqlcipher.openssl.include)'));
  assert.ok(script.includes('"sqlcipher.openssl.include=-I$OPENSSL_PREFIX/include"'));
});

test('SQLCipher key and rekey APIs are explicitly exported from the WASM module', () => {
  assert.ok(script.includes("replace_exact_count ext/wasm/api/EXPORTED_FUNCTIONS.c-pp"));
  for (const api of ['_sqlite3_key', '_sqlite3_key_v2', '_sqlite3_rekey', '_sqlite3_rekey_v2']) {
    assert.ok(script.includes(api), 'Missing SQLCipher export: ' + api);
  }
  assert.ok(script.includes('WebAssembly.Module.exports(wasmModule)'));
  assert.ok(script.includes('keyApiExportsPresent'));
});

test('OpenSSL build omits unrelated command-line applications', () => {
  const configure = script.match(/\.\/Configure ([^\\\n]+)/);
  assert.ok(configure, 'OpenSSL Configure invocation must be present');
  assert.ok(configure[1].split(/\s+/).includes('no-apps'));
  assert.match(script, /emmake make -j2 build_libs/);
});
