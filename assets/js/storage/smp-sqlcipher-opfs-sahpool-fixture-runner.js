(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherOpfsSahPoolFixtureRunner=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-opfs-sahpool-fixture-runner-v1';
 const ADAPTER='pfcc-sqlcipher-opfs-sahpool-adapter-v1';
 const VERIFIER='pfcc-sqlcipher-encrypted-fixture-verifier-v1';

 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function createApi(value,contract,label){
  if(!value||own(value,'contract',label+' contract')!==contract)throw new Error('A compatible '+label+' is required.');
  return value;
 }
 async function run(options){
  const o=options||{};
  const scope=own(o,'scope','Worker scope');
  if('document' in scope)throw new Error('SQLCipher SAH Pool fixture runner requires a dedicated worker.');
  const sqlite3=own(o,'sqlite3','SQLCipher SQLite WASM API');
  const lockProvider=own(o,'lockProvider','Web Locks provider');
  const admissionApi=own(o,'admissionApi','SQLCipher SAH Pool admission API');
  const secureContext=own(o,'secureContext','Secure-context assertion');
  const adapterApi=createApi(own(o,'adapterApi','SAH Pool adapter API'),ADAPTER,'SQLCipher SAH Pool adapter API');
  const verifierApi=createApi(own(o,'verifierApi','Encrypted fixture verifier API'),VERIFIER,'SQLCipher fixture verifier API');
  const adapter=methodCreate(adapterApi,scope,sqlite3,lockProvider,admissionApi,secureContext);
  let result;
  let failure=null;
  try{
   result=await verifierApi.run({
    scope,
    crypto:scope.crypto,
    createDatabase:adapter.createDatabase,
    openDatabase:adapter.openDatabase,
    readPersistedFiles:adapter.readPersistedFiles,
    cleanup:adapter.cleanup
   });
  }catch(_){
   failure=new Error('SQLCipher OPFS SAH Pool fixture verification failed.');
  }
  try{
   await adapter.close();
  }catch(_){
   failure=new Error('SQLCipher OPFS SAH Pool could not confirm a non-destructive shutdown.');
  }
  if(failure)throw failure;
  return Object.freeze({
   contract:CONTRACT,
   status:result.status,
   assurance:result.assurance,
   wrongKeyRejected:result.wrongKeyRejected,
   correctKeyAccepted:result.correctKeyAccepted,
   plaintextMarkerAbsent:result.plaintextMarkerAbsent,
   allDatabaseHandlesClosed:result.allDatabaseHandlesClosed,
   cleanupCompleted:result.cleanupCompleted,
   vfsShutdownCompleted:true,
   productionReady:false
  });
 }
 function methodCreate(api,scope,sqlite3,lockProvider,admissionApi,secureContext){
  const descriptor=Object.getOwnPropertyDescriptor(api,'create');
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value')||typeof descriptor.value!=='function'){
   throw new TypeError('SQLCipher SAH Pool adapter create method must be an own data function.');
  }
  const adapter=descriptor.value.call(api,{scope,sqlite3,lockProvider,admissionApi,secureContext});
  if(!adapter||typeof adapter!=='object')throw new Error('SQLCipher SAH Pool adapter initialization failed.');
  for(const name of ['createDatabase','openDatabase','readPersistedFiles','cleanup','close']){
   const methodDescriptor=Object.getOwnPropertyDescriptor(adapter,name);
   if(!methodDescriptor||!Object.prototype.hasOwnProperty.call(methodDescriptor,'value')||typeof methodDescriptor.value!=='function'){
    throw new TypeError('SQLCipher SAH Pool adapter is missing '+name+'.');
   }
  }
  return adapter;
 }
 return Object.freeze({contract:CONTRACT,run});
});
