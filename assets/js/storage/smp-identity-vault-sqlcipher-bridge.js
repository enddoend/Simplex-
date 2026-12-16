(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexIdentityVaultSqlCipherBridge=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-identity-vault-sqlcipher-bridge-v1';
 const INFO_PREFIX='pfcc-simplex/sqlcipher/database-key/v1/';
 const ID=/^[a-zA-Z0-9_-]{1,96}$/;
 function own(o,k,label){
  if(!o||(typeof o!=='object'&&typeof o!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(o,k);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 function method(o,k,label){
  let p=o;
  while(p){
   const d=Object.getOwnPropertyDescriptor(p,k);
   if(d){
    if(!Object.prototype.hasOwnProperty.call(d,'value')||typeof d.value!=='function')throw new TypeError(label+' must be a data method.');
    return d.value;
   }
   p=Object.getPrototypeOf(p);
  }
  throw new TypeError(label+' (withUnlockedSecret) is required.');
 }
 function bytes(value,length,label){
  if(!(value instanceof Uint8Array)||value.byteLength!==length)throw new TypeError(label+' must contain exactly '+length+' bytes.');
  return new Uint8Array(value);
 }
 function create(options){
  const o=options||{};
  const crypto=own(o,'crypto','Worker Web Crypto');
  const subtle=crypto.subtle;
  if(!subtle||(typeof subtle!=='object'&&typeof subtle!=='function'))throw new TypeError('Web Crypto subtle API is unavailable.');
  const importKey=method(subtle,'importKey','Web Crypto importKey');
  const deriveBits=method(subtle,'deriveBits','Web Crypto deriveBits');
  async function withDatabaseKey(input,operation){
   const a=input||{};
   const databaseId=own(a,'databaseId','Database identity');
   if(typeof databaseId!=='string'||!ID.test(databaseId))throw new TypeError('Database identity is invalid.');
   if(typeof operation!=='function')throw new TypeError('A database-key operation callback is required.');
   const vault=own(a,'vault','Identity vault');
   const withSecret=method(vault,'withUnlockedSecret','Identity vault unlocked-secret scope');
   const salt=bytes(own(a,'salt','Database key salt'),32,'Database key salt');
   let delivered=false;
   try{
    return await withSecret.call(vault,async secret=>{
     const source=bytes(secret,32,'Unlocked identity secret');
     let base=null,key=null;
     try{
      base=await importKey.call(subtle,'raw',source,'HKDF',false,['deriveBits']);
      const info=new TextEncoder().encode(INFO_PREFIX+databaseId);
      const params={name:'HKDF',hash:'SHA-256',salt,info};
      const derived=await deriveBits.call(subtle,params,base,256);
      key=new Uint8Array(derived);
      if(key.byteLength!==32)throw new Error('HKDF returned an invalid SQLCipher key length.');
      delivered=true;
      return await operation(key);
     }finally{
      source.fill(0);
      if(secret instanceof Uint8Array)secret.fill(0);
      if(key)key.fill(0);
      salt.fill(0);
     }
    });
   }finally{
    if(!delivered)salt.fill(0);
   }
  }
  return Object.freeze({contract:CONTRACT,withDatabaseKey});
 }
 return Object.freeze({contract:CONTRACT,create});
});
