(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherWorkerRuntime=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-sqlcipher-worker-runtime-v1';
 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(object,key);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 // Browser worker capabilities such as crypto, navigator and locks are
 // often native prototype accessors. Resolve those platform properties
 // without weakening validation of injected application modules.
 function platformValue(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  let current=object;
  while(current){
   const d=Object.getOwnPropertyDescriptor(current,key);
   if(d){
    if(Object.prototype.hasOwnProperty.call(d,'value'))return d.value;
    if(typeof d.get!=='function')throw new TypeError(label+' is unavailable.');
    return d.get.call(object);
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is unavailable.');
 }
 function callable(object,key,label){
  const fn=own(object,key,label);
  if(typeof fn!=='function')throw new TypeError(label+' must be callable.');
  return fn;
 }
 function create(options){
  const o=options||{};
  const scope=own(o,'scope','Dedicated worker scope');
  if(!scope||typeof scope!=='object'||'document' in scope)throw new Error('SQLCipher runtime requires a dedicated worker.');
  const secureContext=own(o,'secureContext','Secure-context assertion');
  if(secureContext!==true)throw new Error('SQLCipher runtime requires a secure context.');
  const crypto=platformValue(scope,'crypto','Worker Web Crypto');
  const navigatorObject=platformValue(scope,'navigator','Worker navigator');
  const locks=platformValue(navigatorObject,'locks','Worker Web Locks');
  const lockModule=own(o,'lockModule','Web Locks lifetime lease module');
  const adapterModule=own(o,'adapterModule','SQLCipher SAH Pool adapter module');
  const admissionModule=own(o,'admissionModule','SQLCipher admission module');
  const verifierModule=own(o,'verifierModule','SQLCipher fixture verifier module');
  const sqlite3=own(o,'sqlite3','SQLCipher WASM module');
  const identityBridgeModule=own(o,'identityBridgeModule','Identity vault SQLCipher bridge module');
  const messageRepositoryModule=own(o,'messageRepositoryModule','Encrypted message repository module');
  const vaultSession=own(o,'vaultSession','Unlocked worker-local vault session');
  const identityBridgeCreate=callable(identityBridgeModule,'create','Identity vault bridge factory');
  const identityBridge=identityBridgeCreate.call(identityBridgeModule,{crypto});
  const repositoryCreate=callable(messageRepositoryModule,'create','Encrypted message repository factory');
  const messageRepository=repositoryCreate.call(messageRepositoryModule,{sessionStore:vaultSession,crypto});
  const lockCreate=callable(lockModule,'create','Web Locks lease factory');
  const adapterCreate=callable(adapterModule,'create','SQLCipher adapter factory');
  const inspect=callable(admissionModule,'inspect','SQLCipher admission inspector');
  const runVerifier=callable(verifierModule,'run','SQLCipher fixture verifier');
  const lockProvider=lockCreate.call(lockModule,{locks,resource:'simplex-sqlcipher-opfs-sahpool-v1'});
  let adapter=null,closed=false,initializePromise=null,fixturePromise=null,closePromise=null;
  function assertOpen(){if(closed)throw new Error('SQLCipher worker runtime is closed.');}
  function initialize(){
   assertOpen();
   if(initializePromise)return initializePromise;
   const admissionApi={contract:admissionModule.contract,inspect};
   if(!adapter)adapter=adapterCreate.call(adapterModule,{
    scope,secureContext,admissionApi,sqlite3,lockProvider
   });
   initializePromise=Promise.resolve().then(()=>adapter.initialize()).catch(error=>{
    initializePromise=null;
    throw error;
   });
   return initializePromise;
  }
  async function verifyEncryptedStorage(){
   assertOpen();
   if(fixturePromise)return fixturePromise;
   fixturePromise=(async()=>{
    await initialize();
    return runVerifier.call(verifierModule,{
     scope,crypto,
     createDatabase:args=>adapter.createDatabase(args),
     openDatabase:args=>adapter.openDatabase(args),
     readPersistedFiles:filename=>adapter.readPersistedFiles(filename),
     cleanup:filename=>adapter.cleanup(filename)
    });
   })();
   try{return await fixturePromise;}
   catch(error){fixturePromise=null;throw error;}
  }
  async function close(){
   if(closePromise)return closePromise;
   if(closed)return false;
   closed=true;
   closePromise=(async()=>{
    let adapterClosed=true;
    await messageRepository.close();
    if(initializePromise){try{await initializePromise;}catch(_error){}}
    // A runtime fixture owns live database handles and OPFS exports. Never
    // pause the VFS or release its Web Lock until that operation has settled.
    if(fixturePromise){try{await fixturePromise;}catch(_error){}}
    if(adapter){
     try{await adapter.close();}
     catch(error){adapterClosed=false;throw error;}
    }
    if(adapterClosed)await callable(lockProvider,'close','Web Locks provider close').call(lockProvider);
    return true;
   })();
   return closePromise;
  }
  return Object.freeze({
   contract:CONTRACT,
   initialize,
   withDatabaseKey:(input,operation)=>{assertOpen();const args=input||{};return identityBridge.withDatabaseKey({sessionStore:vaultSession,databaseId:own(args,'databaseId','Database identity'),salt:own(args,'salt','Database key salt')},operation);},
   messages:messageRepository,
   verifyEncryptedStorage,
   close,
   get state(){return closed?'closed':adapter?adapter.state:'new';}
  });
 }
 return Object.freeze({contract:CONTRACT,create});
});
