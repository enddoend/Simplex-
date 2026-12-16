(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqliteWasmRuntimeAdmission=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlite-wasm-runtime-admission-v1';
 function data(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function nonEmpty(value,label){
  if(typeof value!=='string'||!value.trim())throw new Error(label+' did not return a non-empty string.');
  return value.trim();
 }
 async function inspect(options){
  const o=options||{};
  const scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
  if(!scope||('document' in scope))throw new Error('SQLite WASM admission requires a dedicated worker context.');
  const sqlite3=o.sqlite3;
  const capi=data(sqlite3,'capi','SQLite C API');
  const oo1=data(sqlite3,'oo1','SQLite OO API');
  const findVfs=data(capi,'sqlite3_vfs_find','sqlite3_vfs_find');
  const opfsDb=data(oo1,'OpfsDb','SQLite OPFS database constructor');
  const dbCtor=data(oo1,'DB','SQLite database constructor');
  const libversion=data(capi,'sqlite3_libversion_number','SQLite library version function');
  if(typeof findVfs!=='function'||typeof opfsDb!=='function'||typeof dbCtor!=='function'||typeof libversion!=='function'){
   throw new TypeError('SQLite runtime is missing required public API functions.');
  }
  let version;
  let vfs;
  try{version=libversion.call(capi);vfs=findVfs.call(capi,'opfs');}
  catch(_){throw new Error('SQLite runtime capability inspection failed.');}
  if(!Number.isSafeInteger(version)||version<=0)throw new Error('SQLite library version is invalid.');
  if(!vfs)throw new Error('The OPFS VFS is not registered in this SQLite runtime.');
  if(typeof o.probeCipherVersion!=='function')throw new TypeError('A live SQLCipher PRAGMA cipher_version probe is required.');
  let cipherVersion;
  try{cipherVersion=await o.probeCipherVersion(sqlite3);}
  catch(_){throw new Error('SQLCipher capability probe failed.');}
  cipherVersion=nonEmpty(cipherVersion,'PRAGMA cipher_version');
  return Object.freeze({
   contract:CONTRACT,
   status:'candidate-admitted',
   assurance:'adapter-asserted-not-verified',
   sqliteLibraryVersionNumber:version,
   opfsVfsRegistered:true,
   opfsDatabaseConstructorAvailable:true,
   sqlCipherVersion:cipherVersion,
   workerOnly:true,
   productionReady:false,
   limitations:Object.freeze([
    'The SQLCipher probe is supplied by the caller and must execute PRAGMA cipher_version against the loaded runtime.',
    'This gate does not verify encryption-at-rest with an encrypted fixture.',
    'This gate does not validate SimpleX schema compatibility, WAL recovery, or multi-tab behavior.',
    'The official SQLite OPFS VFS is not itself a SQLCipher build.'
   ])
  });
 }
 return Object.freeze({contract:CONTRACT,inspect});
});