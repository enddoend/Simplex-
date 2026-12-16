'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Provider=require('../../assets/js/storage/smp-web-locks-lifetime-lease.js');
function mockLocks(){
 const calls=[],held=new Set();
 return {calls,held,locks:{request(name,options,callback){
  calls.push([name,options.mode]);
  if(held.has(name))return Promise.reject(new Error('busy'));
  held.add(name);
  return Promise.resolve().then(()=>callback({name})).finally(()=>held.delete(name));
 }}};
}
test('holds the exclusive Web Lock until the returned lease is released',async()=>{
 const h=mockLocks(),provider=Provider.create({locks:h.locks,resource:'simplex-sqlcipher-test'});
 const lease=await provider.acquire();
 assert.equal(lease.resource,'simplex-sqlcipher-test');
 assert.equal(provider.activeCount,1);
 assert.equal(h.held.has('simplex-sqlcipher-test'),true);
 assert.equal(lease.release(),true);
 assert.equal(lease.release(),false);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(provider.activeCount,0);
 assert.equal(h.held.has('simplex-sqlcipher-test'),false);
 assert.deepEqual(h.calls,[['simplex-sqlcipher-test','exclusive']]);
});
test('rejects lock contention without granting a lease',async()=>{
 const h=mockLocks();h.held.add('simplex-sqlcipher-test');
 const provider=Provider.create({locks:h.locks,resource:'simplex-sqlcipher-test'});
 await assert.rejects(provider.acquire(),/lease request failed/);
 assert.equal(provider.activeCount,0);
});
test('close releases every active lease and rejects later acquisitions',async()=>{
 const h=mockLocks(),provider=Provider.create({locks:h.locks,resource:'simplex-sqlcipher-test'});
 const lease=await provider.acquire();
 assert.equal(await provider.close(),true);
 assert.equal(lease.released,true);
 assert.equal(provider.activeCount,0);
 assert.equal(await provider.close(),false);
 await assert.rejects(provider.acquire(),/provider is closed/);
});
test('validates resource names and requires the native request method',()=>{
 assert.throws(()=>Provider.create({locks:{request(){}},resource:'x'}),/resource name/);
 assert.throws(()=>Provider.create({locks:{}}),/request API/);
});
test('does not accept an accessor masquerading as the Web Locks method',()=>{
 const locks={};Object.defineProperty(locks,'request',{get(){return()=>Promise.resolve();}});
 assert.throws(()=>Provider.create({locks}),/data method/);
});
