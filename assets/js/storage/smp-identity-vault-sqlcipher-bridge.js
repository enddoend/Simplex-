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
  throw new TypeError(label+' is required.');
 }
 function create(){
  async function withDatabaseKey(input,operation){
   const a=input||{};
   const databaseId=own(a,'databaseId','Database identity');
   if(typeof databaseId!=='string'||!ID.test(databaseId))throw new TypeError('Database identity is invalid.');
   if(typeof operation!=='function')throw new TypeError('A database-key operation callback is required.');
   const sessionStore=own(a,'sessionStore','Unlocked vault session');
   const withDerivedKey=method(sessionStore,'withDerivedKey','Unlocked vault derived-key capability');
   const salt=own(a,'salt','Database key salt');
   if(!(salt instanceof Uint8Array)||salt.byteLength!==32)throw new TypeError('Database key salt must contain exactly 32 bytes.');
   return withDerivedKey.call(sessionStore,new Uint8Array(salt),INFO_PREFIX+databaseId,operation);
  }
  return Object.freeze({contract:CONTRACT,withDatabaseKey});
 }
 return Object.freeze({contract:CONTRACT,create});
});
