'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const Bridge=require('../../assets/js/storage/smp-identity-vault-sqlcipher-bridge.js');
function setup(){
 const root=new Uint8Array(32).fill(19);
 let calls=0;
 const sessionStore={
  async withDerivedKey(salt,info,operation){
   calls++;
   const key=await webcrypto.subtle.importKey('raw',root,'HKDF',false,['deriveBits']);
   const bytes=new Uint8Array(await webcrypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info:new TextEncoder().encode(info)},key,256));
   try{return await operation(bytes);}finally{bytes.fill(0);}
  }
 };
 return {bridge:Bridge.create(),sessionStore,calls:()=>calls};
}
test('derives a database-scoped 256-bit key through the unlocked vault session',async()=>{
 const h=setup(),salt=new Uint8Array(32).fill(4);
 let observed;
 const result=await h.bridge.withDatabaseKey({sessionStore:h.sessionStore,databaseId:'creator_01',salt},async key=>{
  assert.equal(key.byteLength,32);observed=Array.from(key);return 'opened';
 });
 assert.equal(result,'opened');
 assert.ok(observed.some(x=>x!==0));
 assert.equal(salt.every(x=>x===4),true);
 assert.equal(h.calls(),1);
});
test('derives distinct keys for distinct database identities',async()=>{
 const h=setup(),salt=new Uint8Array(32).fill(1);
 let a,b;
 await h.bridge.withDatabaseKey({sessionStore:h.sessionStore,databaseId:'creator_a',salt},async key=>{a=Array.from(key);});
 await h.bridge.withDatabaseKey({sessionStore:h.sessionStore,databaseId:'creator_b',salt},async key=>{b=Array.from(key);});
 assert.notDeepEqual(a,b);
});
test('rejects invalid database identity, salt and missing unlocked session capability',async()=>{
 const h=setup();
 await assert.rejects(h.bridge.withDatabaseKey({sessionStore:h.sessionStore,databaseId:'../bad',salt:new Uint8Array(32)},()=>{}),/identity/);
 await assert.rejects(h.bridge.withDatabaseKey({sessionStore:h.sessionStore,databaseId:'ok',salt:new Uint8Array(8)},()=>{}),/exactly 32/);
 await assert.rejects(h.bridge.withDatabaseKey({sessionStore:{},databaseId:'ok',salt:new Uint8Array(32)},()=>{}),/derived-key capability/);
});
test('wipes derived key when callback throws',async()=>{
 const h=setup(),salt=new Uint8Array(32);let ref;
 await assert.rejects(h.bridge.withDatabaseKey({sessionStore:h.sessionStore,databaseId:'db',salt},async key=>{ref=key;throw new Error('stop');}),/stop/);
 assert.equal(ref.every(x=>x===0),true);
});
