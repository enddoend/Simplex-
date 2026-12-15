'use strict';

const fs = require('node:fs');

const wasmPath = process.argv[2];
const jsPath = process.argv[3];
if (!wasmPath || !jsPath) throw new Error('Expected WASM and generated JS paths.');

const bytes = fs.readFileSync(wasmPath);
if (bytes.length < 8 || bytes.subarray(0, 4).toString('hex') !== '0061736d') {
  throw new Error('Invalid WebAssembly module header.');
}

const wasmModule = new WebAssembly.Module(bytes);
const exportNames = WebAssembly.Module.exports(wasmModule).map((item) => item.name);
if (!exportNames.includes('simplex_smoke_add')) {
  throw new Error('Expected Haskell function export is missing: ' + exportNames.join(', '));
}

const ffiSections = WebAssembly.Module.customSections(wasmModule, 'ghc_wasm_jsffi');
if (ffiSections.length === 0) {
  throw new Error('Expected GHC JavaScript FFI custom section is missing.');
}

const generatedJs = fs.readFileSync(jsPath, 'utf8');
if (generatedJs.length === 0) throw new Error('Generated JSFFI loader is empty.');

console.log('WASM module exports:', exportNames.join(', '));
console.log('GHC JSFFI custom sections:', ffiSections.length);
console.log('Generated JSFFI loader bytes:', Buffer.byteLength(generatedJs));
