(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherOpfsSahPoolAdapter=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-opfs-sahpool-adapter-v1';
 const LOCK_RESOURCE='simplex-sqlcipher-opfs-sahpool-v1';
 const POOL_OPTIONS=Object.freeze({
  name:'pfcc-sqlcipher-v1',
  directory:'.pfcc-sqlcipher-v1',
  initialCapacity:8
 });
 const SUFFIXES=Object.freeze(['','-wal','-journal','-shm']);
 const FIXTURE_PATTERN=/^\/pfcc-simplex-fixtures\/fixture-([a-f0-9]{32})\.db$/;

 function data(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 // Worker platform APIs are commonly exposed as native accessors on
 // WorkerGlobalScope/Navigator prototypes, not own data properties.
 // Resolve only the requested platform capability; application dependencies
 // continue to use strict own-data-property validation.
 function platformValue(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  let current=object;
  while(current){
   const descriptor=Object.getOwnPropertyDescriptor(current,key);
   if(descriptor){
    if(Object.prototype.hasOwnProperty.call(descriptor,'value'))return descriptor.value;
    if(typeof descriptor.get!=='function')throw new TypeError(label+' is unavailable.');
    return descriptor.get.call(object);
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is unavailable.');
 }
 function method(object,key,label){
  let current=object;
  while(current){
   const descriptor=Object.getOwnPropertyDescriptor(current,key);
   if(descriptor){
    if(!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be a data method.');
    if(typeof descriptor.value!=='function')throw new TypeError(label+' must be callable.');
    return descriptor.value;
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is required.');
 }
 function fixtureName(value){
  if(typeof value!=='string')throw new TypeError('SQLCipher fixture filename is required.');
  const match=FIXTURE_PATTERN.exec(value);
  if(!match)throw new TypeError('SQLCipher fixture filename is outside the OPFS allowlist.');
  return {filename:value,databaseId:match[1]};
 }
 function keyInput(value){
  if(!(value instanceof Uint8Array)||value.byteLength!==32)throw new TypeError('SQLCipher key must be exactly 32 raw bytes.');
  return new Uint8Array(value);
 }
 function keyHex(bytes){
  let result='';
  for(let i=0;i<bytes.length;i++)result+=bytes[i].toString(16).padStart(2,'0');
  return result;
 }
 function normalize(input){
  const filename=data(input,'filename','Fixture filename');
  if(data(input,'keyMustBeAppliedBeforeSql','Key-first contract')!==true)throw new Error('SQLCipher key-first contract is required.');
  return { ...fixtureName(filename), keyBytes:keyInput(data(input,'keyBytes','SQLCipher key bytes')) };
 }

 function create(options){
  const o=options||{};
  const scope=data(o,'scope','Worker scope');
  if(!scope||(typeof scope!=='object'&&typeof scope!=='function'))throw new TypeError('Worker scope must be an object.');
  if('document' in scope)throw new Error('SQLCipher OPFS SAH Pool adapter requires a dedicated worker.');
  const admissionApi=data(o,'admissionApi','SQLCipher SAH Pool admission API');
  if(data(admissionApi,'contract','Admission contract')!=='pfcc-sqlcipher-sahpool-admission-v1')throw new TypeError('A supported SQLCipher SAH Pool admission API is required.');
  const inspect=method(admissionApi,'inspect','SQLCipher SAH Pool admission inspector');
  const secureContext=data(o,'secureContext','Secure-context assertion');
  const cryptoProvider=platformValue(scope,'crypto','Worker Web Crypto provider');
  const navigatorObject=platformValue(scope,'navigator','Worker navigator');
  const storage=platformValue(navigatorObject,'storage','OPFS storage');
  const fileHandleCtor=platformValue(scope,'FileSystemFileHandle','FileSystemFileHandle constructor');
  const sqlite3=data(o,'sqlite3','SQLCipher SQLite WASM API');
  const lockProvider=data(o,'lockProvider','Web Locks provider');
  const admissionReport=inspect.call(admissionApi,{
   scope,secureContext,crypto:cryptoProvider,storage,
   FileSystemFileHandle:fileHandleCtor,lockProvider,sqlite3
  });
  if(!admissionReport||data(admissionReport,'admitted','Admission decision')!==true){
   const failures=admissionReport&&Array.isArray(admissionReport.failures)?admissionReport.failures:[];
   throw new Error('SQLCipher OPFS SAH Pool admission rejected: '+failures.join(', '));
  }
  method(storage,'getDirectory','OPFS storage.getDirectory');
  if(typeof fileHandleCtor!=='function')throw new TypeError('FileSystemFileHandle constructor is unavailable.');
  const fileHandlePrototype=data(fileHandleCtor,'prototype','FileSystemFileHandle prototype');
  method(fileHandlePrototype,'createSyncAccessHandle','OPFS SyncAccessHandle API');
  const install=data(sqlite3,'installOpfsSAHPoolVfs','SQLCipher OPFS SAH Pool installer');
  if(typeof install!=='function')throw new TypeError('SQLCipher OPFS SAH Pool installer must be callable.');
  const acquire=method(lockProvider,'acquire','Web Locks lifetime lease API');
  let state='new';
  let initPromise=null;
  let closePromise=null;
  let closeRequested=false;
  let lease=null;
  let pool=null;
  let Db=null;
  const openHandles=new Set();

  function assertReady(){
   if(state!=='ready'||!pool||!Db)throw new Error('SQLCipher OPFS SAH Pool adapter is not ready.');
  }
  async function initialize(){
   if(state==='ready')return pool;
   if(state==='closed'||state==='closing')throw new Error('SQLCipher OPFS SAH Pool adapter is closed.');
   if(initPromise)return initPromise;
   state='initializing';
   initPromise=(async()=>{
    try{
     lease=await acquire.call(lockProvider,LOCK_RESOURCE);
     if(!lease||typeof data(lease,'release','Web Locks lease release')!=='function')throw new Error('A valid SQLCipher OPFS lifetime lock lease is required.');
     const installed=await install.call(sqlite3,POOL_OPTIONS);
     if(!installed)throw new Error('SQLCipher OPFS SAH Pool installation returned no pool.');
     pool=installed;
     Db=data(installed,'OpfsSAHPoolDb','SQLCipher SAH Pool database constructor');
     if(typeof Db!=='function')throw new TypeError('SQLCipher SAH Pool database constructor must be callable.');
     method(installed,'getFileNames','SQLCipher SAH Pool file listing');
     method(installed,'exportFile','SQLCipher SAH Pool file export');
     method(installed,'unlink','SQLCipher SAH Pool file unlink');
     method(installed,'shutdown','Non-destructive SQLCipher SAH Pool shutdown');
     if(closeRequested)throw new Error('SQLCipher OPFS SAH Pool adapter was closed during initialization.');
     state='ready';
     return pool;
    }catch(error){
     state='failed';
     let safeToRelease=!pool;
     if(pool){
      try{
       const shutdownResult=method(pool,'shutdown','SQLCipher SAH Pool shutdown').call(pool);
       if(shutdownResult!==true)throw new Error('SQLCipher SAH Pool shutdown was not confirmed.');
       pool=null;
       safeToRelease=true;
      }catch(_){safeToRelease=false;}
     }
     if(lease&&safeToRelease){
      try{await method(lease,'release','Web Locks lease release').call(lease);lease=null;}catch(_){}
     }
     state=closeRequested&&safeToRelease?'closed':'failed';
     throw error;
    }
   })();
   return initPromise;
  }

  function openInternal(input,createMode){
   assertReady();
   if(state!=='ready')throw new Error('SQLCipher OPFS SAH Pool adapter is not accepting database opens.');
   let db=null;
   let keyBytes=input.keyBytes;
   let hex='';
   let closed=false;
   let registered=false;
   try{
    db=new Db({filename:input.filename,flags:createMode?'c':'w'});
    hex=keyHex(keyBytes);
    // No SQL is executed by the OO1 constructor. This key pragma is the
    // first SQL statement and must precede every other pragma/query.
    method(db,'exec','SQLCipher database exec').call(db,'PRAGMA key = "x\''+hex+'\'"');
    const version=method(db,'selectValue','SQLCipher database selectValue').call(db,'PRAGMA cipher_version');
    if(typeof version!=='string'||version.trim()==='')throw new Error('SQLCipher cipher_version is unavailable; refusing a non-SQLCipher runtime.');
    const rawExec=method(db,'exec','SQLCipher database exec');
    const rawSelect=method(db,'selectValue','SQLCipher database selectValue');
    const rawClose=method(db,'close','SQLCipher database close');
    const handle={
     exec(sql){
      if(closed)throw new Error('SQLCipher database handle is closed.');
      if(typeof sql!=='string'||sql.length<1||sql.length>65536)throw new TypeError('SQL statement is invalid or exceeds the size limit.');
      return rawExec.call(db,sql);
     },
     selectValue(sql){
      if(closed)throw new Error('SQLCipher database handle is closed.');
      if(typeof sql!=='string'||sql.length<1||sql.length>65536)throw new TypeError('SQL query is invalid or exceeds the size limit.');
      return rawSelect.call(db,sql);
     },
     close(){
      if(closed)return;
      rawClose.call(db);
      closed=true;
      openHandles.delete(handle);
     },
     get isClosed(){return closed;},
     databasePath:input.filename
    };
    openHandles.add(handle);
    registered=true;
    return Object.freeze(handle);
   }catch(error){
    if(db){try{method(db,'close','SQLCipher database close').call(db);}catch(_){}}
    throw error;
   }finally{
    if(keyBytes)keyBytes.fill(0);
    keyBytes=null;
    hex='';
    if(!registered&&input.keyBytes)input.keyBytes.fill(0);
   }
  }

  async function createDatabase(input){
   const normalized=normalize(input);
   try{await initialize();return openInternal(normalized,true);}
   catch(error){normalized.keyBytes.fill(0);throw error;}
  }
  async function openDatabase(input){
   const normalized=normalize(input);
   try{await initialize();return openInternal(normalized,false);}
   catch(error){normalized.keyBytes.fill(0);throw error;}
  }
  async function readPersistedFiles(filename){
   const target=fixtureName(filename);
   await initialize();
   assertReady();
   const names=method(pool,'getFileNames','SQLCipher SAH Pool file listing').call(pool);
   if(!Array.isArray(names))throw new Error('SQLCipher SAH Pool returned an invalid file list.');
   const files=[];
   let mainFound=false,total=0;
   for(const suffix of SUFFIXES){
    const expected=target.filename+suffix;
    if(!names.includes(expected))continue;
    const bytes=method(pool,'exportFile','SQLCipher SAH Pool file export').call(pool,expected);
    if(!(bytes instanceof Uint8Array)||bytes.byteLength===0)throw new Error('SQLCipher SAH Pool returned an empty persisted file.');
    if(bytes.byteLength>64*1024*1024)throw new Error('Persisted SQLCipher file exceeds the inspection limit.');
    total+=bytes.byteLength;
    if(total>96*1024*1024)throw new Error('Persisted SQLCipher fixture exceeds the aggregate inspection limit.');
    if(suffix==='')mainFound=true;
    files.push(new Uint8Array(bytes));
   }
   if(!mainFound)throw new Error('Main SQLCipher database file is missing from the SAH Pool.');
   return files;
  }
  async function cleanup(filename){
   const target=fixtureName(filename);
   await initialize();
   assertReady();
   if(Array.from(openHandles).some((handle)=>!handle.isClosed&&handle.databasePath===target.filename)){
    throw new Error('Cannot clean up a SQLCipher fixture while its database handle is open.');
   }
   const names=method(pool,'getFileNames','SQLCipher SAH Pool file listing').call(pool);
   if(!Array.isArray(names))throw new Error('SQLCipher SAH Pool returned an invalid file list.');
   const removed=[];
   for(const suffix of SUFFIXES){
    const expected=target.filename+suffix;
    if(names.includes(expected)){
     const result=method(pool,'unlink','SQLCipher SAH Pool unlink').call(pool,expected);
     if(result!==true)throw new Error('SQLCipher SAH Pool refused to unlink an allowlisted fixture file.');
     removed.push(expected);
    }
   }
   return Object.freeze({removed:Object.freeze(removed)});
  }
  async function close(){
   if(closePromise)return closePromise;
   if(state==='closed')return false;
   closeRequested=true;
   closePromise=(async()=>{
    if(initPromise){try{await initPromise;}catch(_){}}
    if(state==='closed')return true;
    state='closing';
    for(const handle of Array.from(openHandles)){
    try{handle.close();}catch(_){throw new Error('An SQLCipher database handle could not be closed; OPFS lease remains held.');}
   }
   if(pool){
    const result=method(pool,'shutdown','Non-destructive SQLCipher SAH Pool shutdown').call(pool);
    if(result!==true)throw new Error('SQLCipher SAH Pool did not confirm non-destructive shutdown; OPFS lease remains held.');
    pool=null;
   }
   if(lease){
    await method(lease,'release','Web Locks lease release').call(lease);
    lease=null;
   }
    Db=null;
    state='closed';
    return true;
   })();
   return closePromise;
  }

  return Object.freeze({
   contract:CONTRACT,
   admission:admissionReport,
   initialize,
   createDatabase,
   openDatabase,
   readPersistedFiles,
   cleanup,
   close,
   get state(){return state;}
  });
 }
 return Object.freeze({contract:CONTRACT,create});
});
