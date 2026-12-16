'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Probe=require('../../assets/js/storage/smp-sqlcipher-opfs-probe.js');
function setup(options){
 const calls=[];
 class OpfsDb{
  constructor(filename,flags){calls.push(['open',filename,flags]);this.filename=filename;}
  selectValue(sql){calls.push(['sql',sql]);return options&&options.version!==undefined?options.version:'4.8.0';}
  close(){calls.push(['close']);if(options&&options.closeFails)throw new Error('close');}
 }
 const crypto={getRandomValues(bytes){bytes.fill(0x2a);return bytes;}};
 return {calls,sqlite3:{oo1:{OpfsDb}},crypto,scope:{crypto,postMessage(){}},cleanup:async filename=>{calls.push(['cleanup',filename]);if(options&&options.cleanupFails)throw new Error('cleanup');}};
}
test('opens an actual OPFS database object, executes cipher_version, closes and cleans',async()=>{
 const x=setup();
 const result=await Probe.run(x);
 assert.equal(result.status,'candidate-admitted');
 assert.equal(result.cipherVersion,'4.8.0');
 assert.equal(result.databaseOpened,true);
 assert.equal(result.pragmaExecuted,true);
 assert.equal(result.databaseClosed,true);
 assert.equal(result.fileCleanupCompleted,true);
 assert.match(result.filename,/^\/pfcc-simplex-probe\/cipher-probe-[a-f0-9]{32}\.db$/);
 assert.deepEqual(x.calls.map(c=>c[0]),['open','sql','close','cleanup']);
 assert.equal(x.calls[1][1],'PRAGMA cipher_version');
});
test('rejects a window context before opening a database',async()=>{
 const x=setup();
 await assert.rejects(Probe.run({...x,scope:{document:{},crypto:x.crypto}}),/dedicated worker/);
 assert.equal(x.calls.length,0);
});
test('requires an explicit cleanup callback',async()=>{
 const x=setup();
 await assert.rejects(Probe.run({...x,cleanup:undefined}),/cleanup callback/);
 assert.equal(x.calls.length,0);
});
test('rejects getter-backed OpfsDb without invoking it',async()=>{
 const x=setup();let invoked=false;
 Object.defineProperty(x.sqlite3.oo1,'OpfsDb',{get(){invoked=true;return function(){};}});
 await assert.rejects(Probe.run(x),/own data property/);
 assert.equal(invoked,false);
});
test('rejects an empty cipher_version and still closes and cleans',async()=>{
 const x=setup({version:''});
 await assert.rejects(Probe.run(x),/probe failed/);
 assert.deepEqual(x.calls.map(c=>c[0]),['open','sql','close','cleanup']);
});
test('sanitizes database-open failures and still cleans the generated path',async()=>{
 const x=setup();
 x.sqlite3.oo1.OpfsDb=class{constructor(){throw new Error('sensitive path');}};
 await assert.rejects(Probe.run(x),/probe failed/);
 assert.deepEqual(x.calls.map(c=>c[0]),['cleanup']);
});
test('fails closed if database close fails and still attempts cleanup',async()=>{
 const x=setup({closeFails:true});
 await assert.rejects(Probe.run(x),/could not be closed/);
 assert.deepEqual(x.calls.map(c=>c[0]),['open','sql','close','cleanup']);
});
test('fails closed if OPFS cleanup fails',async()=>{
 const x=setup({cleanupFails:true});
 await assert.rejects(Probe.run(x),/cleanup failed/);
 assert.deepEqual(x.calls.map(c=>c[0]),['open','sql','close','cleanup']);
});
test('requires a cryptographically secure random source',async()=>{
 const x=setup();x.crypto={};
 await assert.rejects(Probe.run(x),/secure random source/);
 assert.equal(x.calls.length,0);
});
test('rejects non-string cipher version values',async()=>{
 const x=setup({version:4});
 await assert.rejects(Probe.run(x),/probe failed/);
 assert.deepEqual(x.calls.map(c=>c[0]),['open','sql','close','cleanup']);
});
