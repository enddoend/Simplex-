'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Runtime=require('../../assets/js/storage/smp-sqlcipher-worker-runtime.js');
function setup(options={}){
 const calls=[];
 const crypto={getRandomValues(bytes){bytes.fill(7);return bytes;}};
 const locks={request(){}};
 const scope=options.platformAccessors?Object.create(Object.create(Object.prototype,{
  crypto:{get(){return crypto;},configurable:true},
  navigator:{get(){return Object.create(Object.prototype,{locks:{get(){return locks;},configurable:true}});},configurable:true}
 })): {crypto,navigator:{locks}};
 const lockProvider={close:async()=>{calls.push('lock-close');}};
 const adapter={state:'new',initialize:async()=>{calls.push('initialize');adapter.state='ready';},createDatabase:async()=>({}),openDatabase:async()=>({}),readPersistedFiles:async()=>[],cleanup:async()=>{},close:async()=>{calls.push('adapter-close');adapter.state='closed';}};
 const lockModule={create:opts=>{calls.push(['lock-create',opts.resource]);return lockProvider;}};
 const adapterModule={create:opts=>{calls.push(['adapter-create',opts.secureContext]);return adapter;}};
 const admissionModule={contract:'admission',inspect(){}};
 const verifierModule={run:async opts=>{calls.push('fixture-run');assert.equal(typeof opts.createDatabase,'function');return options.verifierRun?options.verifierRun(opts):{status:'fixture-verified',productionReady:false};}};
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

test('coalesces concurrent encrypted-storage fixture requests',async()=>{
 let resolveFixture;
 let invocations=0;
 const pending=new Promise(resolve=>{resolveFixture=resolve;});
 const h=setup({verifierRun:async()=>{invocations++;return pending;}});
 const first=h.runtime.verifyEncryptedStorage();
 const second=h.runtime.verifyEncryptedStorage();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(invocations,1);
 resolveFixture({passed:true});
 const results=await Promise.all([first,second]);
 assert.equal(results[0].passed,true);
 assert.equal(results[1].passed,true);
});

test('waits for the encrypted-storage fixture before closing the adapter and releasing OPFS',async()=>{
 let resolveFixture;
 const pending=new Promise(resolve=>{resolveFixture=resolve;});
 const h=setup({verifierRun:async()=>pending});
 const verification=h.runtime.verifyEncryptedStorage();
 for(let i=0;i<10&&!h.calls.includes('fixture-run');i++)await Promise.resolve();
 assert.ok(h.calls.includes('fixture-run'));
 const closing=h.runtime.close();
 await Promise.resolve();
 await Promise.resolve();
 assert.equal(h.calls.includes('adapter-close'),false);
 resolveFixture({passed:true});
 await verification;
 assert.equal(await closing,true);
 assert.deepEqual(h.calls.slice(-3),['messages-close','adapter-close','lock-close']);
});

test('allows a failed encrypted-storage fixture to be retried',async()=>{
 let attempts=0;
 const h=setup({verifierRun:async()=>{attempts++;if(attempts===1)throw new Error('fixture failed');return {passed:true};}});
 await assert.rejects(h.runtime.verifyEncryptedStorage(),/fixture failed/);
 const result=await h.runtime.verifyEncryptedStorage();
 assert.equal(result.passed,true);
 assert.equal(attempts,2);
});


test('resolves native-style inherited worker crypto, navigator and locks getters',async()=>{
 const h=setup({platformAccessors:true});
 await h.runtime.initialize();
 assert.ok(h.calls.some(x=>Array.isArray(x)&&x[0]==='lock-create'));
 await h.runtime.close();
});
