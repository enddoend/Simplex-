'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Verifier=require('../../assets/js/storage/smp-sqlcipher-encrypted-fixture.js');
function harness(options){
 const calls=[];
 let storedMarker='';
 const files=[new Uint8Array(4096)];
 const adapterKeys=[];
 const crypto={getRandomValues(bytes){for(let i=0;i<bytes.length;i++)bytes[i]=(i*17+bytes.length*3)&255;return bytes;}};
 let counter=0;
 const makeDb=(kind,keyBytes)=>{
  let closed=false;
  return {
   exec(sql){assert.equal(closed,false);calls.push([kind,'exec',sql]);if(sql.startsWith('INSERT'))storedMarker=sql.match(/VALUES \('(.*)'\)/)[1];},
   selectValue(sql){assert.equal(closed,false);calls.push([kind,'select',sql]);if(kind==='wrong')throw new Error('not a database');if(sql.includes('sqlite_master'))return 1;return storedMarker;},
   close(){assert.equal(closed,false);closed=true;calls.push([kind,'close']);}
  };
 };
 return {
  calls,adapterKeys,crypto,scope:{crypto,postMessage(){}},
  createDatabase:async a=>{adapterKeys.push(a.keyBytes);calls.push(['create',a.filename,a.keyBytes instanceof Uint8Array,a.keyMustBeAppliedBeforeSql]);return makeDb('create',a.keyBytes);},
  openDatabase:async a=>{counter++;const kind=counter===1?'wrong':'correct';adapterKeys.push(a.keyBytes);calls.push(['open',kind,a.filename,a.keyBytes instanceof Uint8Array,a.keyMustBeAppliedBeforeSql]);return makeDb(kind,a.keyBytes);},
  readPersistedFiles:async filename=>{calls.push(['read',filename]);if(options&&options.plaintext){const bytes=new Uint8Array(4096);bytes.set(new TextEncoder().encode(storedMarker));return [bytes];}return files;},
  cleanup:async filename=>{calls.push(['cleanup',filename]);if(options&&options.cleanupFails)throw new Error('sensitive cleanup detail');}
 };
}
test('verifies wrong-key rejection, correct-key recovery and absence of plaintext marker',async()=>{
 const h=harness();
 const result=await Verifier.run(h);
 assert.equal(result.status,'fixture-verified');
 assert.equal(result.wrongKeyRejected,true);
 assert.equal(result.correctKeyAccepted,true);
 assert.equal(result.plaintextMarkerAbsent,true);
 assert.equal(result.productionReady,false);
 assert.deepEqual(h.calls.filter(c=>c[1]==='close').map(c=>c[0]),['create','wrong','correct']);
 assert.equal(h.calls.at(-1)[0],'cleanup');
 assert.equal(h.adapterKeys.length,3);
 assert.ok(h.adapterKeys.every(key=>key.every(byte=>byte===0)));
});
test('rejects a window context before callbacks',async()=>{
 const h=harness();
 await assert.rejects(Verifier.run({...h,scope:{document:{},crypto:h.crypto}}),/dedicated worker/);
 assert.equal(h.calls.length,0);
});
test('rejects missing callbacks',async()=>{
 const h=harness();await assert.rejects(Verifier.run({...h,cleanup:undefined}),/cleanup callback/);
});
test('rejects plaintext fixture bytes and still cleans up',async()=>{
 const h=harness({plaintext:true});
 await assert.rejects(Verifier.run(h),/verification failed/);
 assert.equal(h.calls.at(-1)[0],'cleanup');
});
test('rejects if wrong key can read schema',async()=>{
 const h=harness();
 h.openDatabase=async a=>{h.calls.push(['open','bad-wrong',a.filename]);return {exec(){},selectValue(){return 1;},close(){h.calls.push(['bad-wrong','close']);}};};
 await assert.rejects(Verifier.run(h),/verification failed/);
 assert.equal(h.calls.at(-1)[0],'cleanup');
});
test('fails closed on cleanup failure',async()=>{
 const h=harness({cleanupFails:true});
 await assert.rejects(Verifier.run(h),/cleanup failed/);
});
test('rejects absent persisted file bytes',async()=>{
 const h=harness();h.readPersistedFiles=async()=>[];
 await assert.rejects(Verifier.run(h),/verification failed/);
 assert.equal(h.calls.at(-1)[0],'cleanup');
});
test('does not disclose adapter exception details',async()=>{
 const h=harness();h.createDatabase=async()=>{throw new Error('secret filesystem path');};
 await assert.rejects(Verifier.run(h),e=>{assert.equal(e.message,'SQLCipher encrypted-fixture verification failed.');assert.equal(e.message.includes('secret'),false);return true;});
});
test('rejects a database handle without required synchronous methods',async()=>{
 const h=harness();h.createDatabase=async()=>({exec(){},close(){}});
 await assert.rejects(Verifier.run(h),/verification failed/);
 assert.equal(h.calls.at(-1)[0],'cleanup');
});
