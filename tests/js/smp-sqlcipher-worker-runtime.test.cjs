'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Runtime=require('../../assets/js/storage/smp-sqlcipher-worker-runtime.js');
function setup(){
 const calls=[];
 const scope={crypto:{getRandomValues(bytes){bytes.fill(7);return bytes;}},navigator:{locks:{request(){}}}};
 const lockProvider={close:async()=>{calls.push('lock-close');}};
 const adapter={state:'new',initialize:async()=>{calls.push('initialize');adapter.state='ready';},createDatabase:async()=>({}),openDatabase:async()=>({}),readPersistedFiles:async()=>[],cleanup:async()=>{},close:async()=>{calls.push('adapter-close');adapter.state='closed';}};
 const lockModule={create:opts=>{calls.push(['lock-create',opts.resource]);return lockProvider;}};
 const adapterModule={create:opts=>{calls.push(['adapter-create',opts.secureContext]);return adapter;}};
 const admissionModule={contract:'admission',inspect(){}};
 const verifierModule={run:async opts=>{calls.push('fixture-run');assert.equal(typeof opts.createDatabase,'function');return {status:'fixture-verified',productionReady:false};}};
 const identityBridgeModule={create:()=>({withDatabaseKey:async(input,operation)=>operation(new Uint8Array(32))})};
 const vaultSession={withDerivedKey:async(salt,info,operation)=>operation(new Uint8Array(32))};
 const messageRepository={contract:'messages',close:async()=>{calls.push('messages-close');}};
 const messageRepositoryModule={create:opts=>{calls.push(['messages-create',opts.sessionStore===vaultSession]);return messageRepository;}};
 const runtime=Runtime.create({scope,secureContext:true,lockModule,adapterModule,admissionModule,verifierModule,identityBridgeModule,messageRepositoryModule,vaultSession,sqlite3:{}});
 return {runtime,calls};
}
test('composes lock, adapter and fixture verifier in one worker runtime',async()=>{
 const h=setup();
 assert.equal(h.runtime.contract,'pfcc-simplex-sqlcipher-worker-runtime-v1');
 assert.equal(await h.runtime.initialize(),undefined);
 const result=await h.runtime.verifyEncryptedStorage();
 assert.equal(result.status,'fixture-verified');
 assert.deepEqual(h.calls.map(x=>Array.isArray(x)?x[0]:x),['messages-create','lock-create','adapter-create','initialize','fixture-run']);
});
test('coalesces concurrent initialization requests into one adapter initialization',async()=>{
 const h=setup();
 await Promise.all([h.runtime.initialize(),h.runtime.initialize(),h.runtime.initialize()]);
 assert.equal(h.calls.filter(x=>x==='initialize').length,1);
});
test('exposes the vault-scoped key operation through the runtime',async()=>{
 const h=setup();
 const result=await h.runtime.withDatabaseKey({databaseId:'db_1',salt:new Uint8Array(32)},async key=>key.byteLength);
 assert.equal(result,32);
 assert.equal(h.runtime.messages.contract,'messages');
});
test('closes adapter before releasing the Web Locks provider',async()=>{
 const h=setup();
 await h.runtime.initialize();
 assert.equal(await h.runtime.close(),true);
 assert.deepEqual(h.calls.slice(-3),['messages-close','adapter-close','lock-close']);
 assert.equal(h.runtime.state,'closed');
 assert.throws(()=>h.runtime.initialize(),/closed/);
});
test('fails closed outside a dedicated secure worker',()=>{
 const scope={document:{},crypto:{},navigator:{}};
 assert.throws(()=>Runtime.create({scope,secureContext:true}),/dedicated worker/);
 assert.throws(()=>Runtime.create({scope:{crypto:{},navigator:{}},secureContext:false}),/secure context/);
});
