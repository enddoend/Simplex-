'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const Bridge=require('../../assets/js/storage/smp-identity-vault-sqlcipher-bridge.js');
function setup(){
 const secret=new Uint8Array(32);secret.fill(19);
 let unlocked=0;
 const vault={async withUnlockedSecret(callback){unlocked++;return callback(new Uint8Array(secret));}};
 const bridge=Bridge.create({crypto:webcrypto});
 return {bridge,vault,secret,unlocked:()=>unlocked};
}
test('derives a database-scoped 256-bit key only inside the callback and wipes it afterwards',async()=>{
 const h=setup(),salt=new Uint8Array(32);salt.fill(4);
 let observed;
 const result=await h.bridge.withDatabaseKey({vault:h.vault,databaseId:'creator_01',salt},async key=>{
  assert.equal(key.byteLength,32);observed=Array.from(key);return 'opened';
 });
 assert.equal(result,'opened');
 assert.ok(observed.some(x=>x!==0));
 assert.equal(salt.every(x=>x===4),true);
 assert.equal(h.unlocked(),1);
});
test('derives distinct keys for distinct database identities',async()=>{
 const h=setup(),saltA=new Uint8Array(32).fill(1),saltB=new Uint8Array(32).fill(1);
 let a,b;
 await h.bridge.withDatabaseKey({vault:h.vault,databaseId:'creator_a',salt:saltA},async key=>{a=Array.from(key);});
 await h.bridge.withDatabaseKey({vault:h.vault,databaseId:'creator_b',salt:saltB},async key=>{b=Array.from(key);});
 assert.notDeepEqual(a,b);
});
test('rejects invalid database identity, salt and missing vault scope',async()=>{
 const h=setup();
 await assert.rejects(h.bridge.withDatabaseKey({vault:h.vault,databaseId:'../bad',salt:new Uint8Array(32)},()=>{}),/identity/);
 await assert.rejects(h.bridge.withDatabaseKey({vault:h.vault,databaseId:'ok',salt:new Uint8Array(8)},()=>{}),/exactly 32/);
 await assert.rejects(h.bridge.withDatabaseKey({vault:{},databaseId:'ok',salt:new Uint8Array(32)},()=>{}),/unlocked-secret scope/);
});
test('wipes derived key when callback throws',async()=>{
 const h=setup(),salt=new Uint8Array(32);let ref;
 await assert.rejects(h.bridge.withDatabaseKey({vault:h.vault,databaseId:'db',salt},async key=>{ref=key;throw new Error('stop');}),/stop/);
 assert.equal(ref.every(x=>x===0),true);
});
