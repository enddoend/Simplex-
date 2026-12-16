'use strict';
const test=require('node:test'); const assert=require('node:assert/strict');
const {webcrypto,createPublicKey,verify}=require('node:crypto');
const Client=require('../../assets/js/security/device-client.js');
test('canonical request binds method, REST route, timestamp, nonce and body hash',()=>{
 const nonce='A'.repeat(32), hash='B'.repeat(43);
 assert.equal(Client.canonicalRequest('POST','/pfcc/v1/contacts',1700000000,nonce,hash),['PFCC1','POST','/pfcc/v1/contacts','1700000000',nonce,hash].join('\n'));
 assert.throws(()=>Client.canonicalRequest('POST','/route?x=1',1,nonce,hash),/Route/);
});
test('signed request verifies with registered P-256 public key and exact body',async()=>{
 const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const pkcs8=Buffer.from(await webcrypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64url');
 const jwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey);
 const store={async get(){return {version:1,pkcs8};}};
 const signed=await Client.signRequest({crypto:webcrypto,store,passphrase:'vault-pass',deviceUuid:'123e4567-e89b-42d3-a456-426614174000',method:'POST',route:'/pfcc/v1/contacts',body:'{"creator_id":42}',timestamp:1700000000});
 const publicKey=createPublicKey({key:jwk,format:'jwk'});
 assert.equal(verify('sha256',Buffer.from(signed.canonical),{key:publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(signed.headers['X-PFCC-Signature'],'base64url')),true);
 assert.equal(signed.body,'{"creator_id":42}'); assert.equal(signed.headers['X-PFCC-Body-SHA256'].length,43);
});

test('signed GET request supports server-authoritative chat access checks',async()=>{
 const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const pkcs8=Buffer.from(await webcrypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64url');
 const jwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey);
 const store={async get(){return {version:1,pkcs8};}};
 const route='/pfcc/v1/contacts/501/chat-access';
 const signed=await Client.signRequest({crypto:webcrypto,store,passphrase:'vault-pass',deviceUuid:'123e4567-e89b-42d3-a456-426614174000',method:'GET',route,body:'',timestamp:1700000000});
 const publicKey=createPublicKey({key:jwk,format:'jwk'});
 assert.equal(verify('sha256',Buffer.from(signed.canonical),{key:publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(signed.headers['X-PFCC-Signature'],'base64url')),true);
 assert.ok(signed.canonical.startsWith('PFCC1' + String.fromCharCode(10) + 'GET' + String.fromCharCode(10) + route));
 assert.ok(signed.canonical.startsWith('PFCC1' + String.fromCharCode(10) + 'GET' + String.fromCharCode(10) + route));
 assert.equal(signed.body,'');
 assert.equal(signed.headers['X-PFCC-Body-SHA256'].length,43);
});
