'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Admission=require('../../assets/js/storage/smp-sqlite-wasm-runtime-admission.js');
function runtime(overrides){
 const capi={sqlite3_vfs_find(name){return name==='opfs'?{name:'opfs'}:null;},sqlite3_libversion_number(){return 3046000;}};
 const oo1={DB:function DB(){},OpfsDb:function OpfsDb(){}};
 const sqlite3={capi,oo1};
 if(overrides&&overrides.capi)sqlite3.capi=overrides.capi;
 if(overrides&&overrides.oo1)sqlite3.oo1=overrides.oo1;
 return sqlite3;
}
const worker={postMessage(){}};
const cipherProbe=async()=> '4.8.0';
test('admits a worker runtime with OPFS VFS and live SQLCipher version probe',async()=>{
 const result=await Admission.inspect({scope:worker,sqlite3:runtime(),probeCipherVersion:cipherProbe});
 assert.equal(result.contract,Admission.contract);
 assert.equal(result.status,'candidate-admitted');
 assert.equal(result.assurance,'adapter-asserted-not-verified');
 assert.equal(result.opfsVfsRegistered,true);
 assert.equal(result.sqlCipherVersion,'4.8.0');
 assert.equal(result.productionReady,false);
});
test('rejects main-window context',async()=>{
 await assert.rejects(Admission.inspect({scope:{document:{}},sqlite3:runtime(),probeCipherVersion:cipherProbe}),/dedicated worker/);
});
test('rejects missing OPFS VFS',async()=>{
 const r=runtime({capi:{sqlite3_vfs_find(){return null;},sqlite3_libversion_number(){return 3046000;}}});
 await assert.rejects(Admission.inspect({scope:worker,sqlite3:r,probeCipherVersion:cipherProbe}),/OPFS VFS/);
});
test('rejects missing SQLCipher probe',async()=>{
 await assert.rejects(Admission.inspect({scope:worker,sqlite3:runtime()}),/PRAGMA cipher_version/);
});
test('rejects empty SQLCipher version',async()=>{
 await assert.rejects(Admission.inspect({scope:worker,sqlite3:runtime(),probeCipherVersion:async()=>''}),/non-empty string/);
});
test('rejects a failed SQLCipher probe without leaking its error',async()=>{
 await assert.rejects(Admission.inspect({scope:worker,sqlite3:runtime(),probeCipherVersion:async()=>{throw new Error('private detail');}}),/SQLCipher capability probe failed/);
});
test('rejects getter-backed runtime API properties without invoking them',async()=>{
 let invoked=false;
 const capi={sqlite3_vfs_find(){return {name:'opfs'};},sqlite3_libversion_number(){return 3046000;}};
 Object.defineProperty(capi,'sqlite3_vfs_find',{get(){invoked=true;return function(){return {name:'opfs'};};}});
 await assert.rejects(Admission.inspect({scope:worker,sqlite3:runtime({capi}),probeCipherVersion:cipherProbe}),/own data property/);
 assert.equal(invoked,false);
});
test('rejects invalid SQLite library version',async()=>{
 const r=runtime({capi:{sqlite3_vfs_find(){return {name:'opfs'};},sqlite3_libversion_number(){return 0;}}});
 await assert.rejects(Admission.inspect({scope:worker,sqlite3:r,probeCipherVersion:cipherProbe}),/version is invalid/);
});
