(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherOpfsFixtureRunner=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-opfs-fixture-runner-v1';
 const ADAPTER_CONTRACT='pfcc-sqlcipher-opfs-fixture-adapter-v1';
 const VERIFIER_CONTRACT='pfcc-sqlcipher-encrypted-fixture-verifier-v1';
 function ownData(object,key,label,required){
  if(!object||(typeof object!=='object'&&typeof object!=='function')){
   if(required)throw new TypeError(label+' is unavailable.');
   return undefined;
  }
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor){
   if(required)throw new TypeError(label+' is required.');
   return undefined;
  }
  if(!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function run(options){
  const o=options||{};
  const scope=ownData(o,'scope','Worker scope',false)||(typeof globalThis!=='undefined'?globalThis:null);
  if(!scope||('document' in scope))throw new Error('SQLCipher OPFS fixture runner requires a dedicated worker context.');
  const sqlite3=ownData(o,'sqlite3','SQLite WASM runtime',true);
  const navigatorObject=ownData(o,'navigator','Navigator',false)||(scope.navigator||null);
  const cryptoObject=ownData(o,'crypto','Crypto',false)||(scope.crypto||null);
  const adapterApi=ownData(o,'adapterApi','OPFS fixture adapter API',false)||(typeof globalThis!=='undefined'?globalThis.PFCCSimplexSqlCipherOpfsAdapter:null);
  const verifierApi=ownData(o,'verifierApi','Encrypted fixture verifier API',false)||(typeof globalThis!=='undefined'?globalThis.PFCCSimplexSqlCipherFixtureVerifier:null);
  if(!adapterApi||adapterApi.contract!==ADAPTER_CONTRACT||typeof adapterApi.create!=='function')throw new Error('A compatible SQLCipher OPFS fixture adapter is required.');
  if(!verifierApi||verifierApi.contract!==VERIFIER_CONTRACT||typeof verifierApi.run!=='function')throw new Error('A compatible SQLCipher encrypted-fixture verifier is required.');
  const adapter=adapterApi.create({sqlite3,scope,navigator:navigatorObject});
  if(!adapter||adapter.contract!==ADAPTER_CONTRACT)throw new Error('SQLCipher OPFS fixture adapter initialization failed.');
  return verifierApi.run({
   scope,
   crypto:cryptoObject,
   createDatabase:adapter.createDatabase,
   openDatabase:adapter.openDatabase,
   readPersistedFiles:adapter.readPersistedFiles,
   cleanup:adapter.cleanup
  });
 }
 return Object.freeze({contract:CONTRACT,run});
});
