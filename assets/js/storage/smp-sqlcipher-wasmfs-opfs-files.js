(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherWasmfsOpfsFiles=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-wasmfs-opfs-files-v1';
 const PREFIX='fixture-';
 const SUFFIXES=['','-wal','-journal','-shm'];
 const MAX_FILE_BYTES=64*1024*1024;
 const MAX_TOTAL_BYTES=128*1024*1024;
 function ownData(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function isNotFound(error){return !!error&&error.name==='NotFoundError';}
 function create(options){
  const o=options||{};
  const scope=ownData(o,'scope','Worker scope');
  if(!scope||(typeof scope!=='object'&&typeof scope!=='function'))throw new TypeError('Worker scope must be an object.');
  if('document' in scope)throw new Error('SQLCipher OPFS file access requires a dedicated worker.');
  const navigatorObject=ownData(o,'navigator','Navigator');
  const storage=ownData(navigatorObject,'storage','Storage API');
  const getDirectory=ownData(storage,'getDirectory','OPFS getDirectory API');
  if(typeof getDirectory!=='function')throw new TypeError('OPFS getDirectory must be callable.');
  function filename(databaseId){
   if(typeof databaseId!=='string'||!/^[a-f0-9]{32}$/.test(databaseId))throw new TypeError('Database ID must be 32 lowercase hexadecimal characters.');
   return PREFIX+databaseId+'.db';
  }
  async function rootDirectory(){
   const rootHandle=await getDirectory.call(storage);
   if(!rootHandle||typeof rootHandle.getFileHandle!=='function'||typeof rootHandle.removeEntry!=='function')throw new Error('OPFS root directory handle is invalid.');
   return rootHandle;
  }
  async function readPersistedFiles(databaseId){
   const base=filename(databaseId);
   const directory=await rootDirectory();
   const files=[];
   let total=0,mainFound=false;
   for(const suffix of SUFFIXES){
    try{
     const fileHandle=await directory.getFileHandle(base+suffix);
     if(!fileHandle||typeof fileHandle.getFile!=='function')throw new Error('OPFS file handle is invalid.');
     const file=await fileHandle.getFile();
     if(!file||!Number.isSafeInteger(file.size)||file.size<0||file.size>MAX_FILE_BYTES)throw new Error('Persisted SQLCipher file exceeds the inspection limit.');
     if(suffix===''){
      mainFound=true;
      if(file.size===0)throw new Error('Main SQLCipher database file is empty.');
     }
     if(file.size){
      total+=file.size;
      if(total>MAX_TOTAL_BYTES)throw new Error('Persisted SQLCipher fixture exceeds the aggregate inspection limit.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(bytes.byteLength!==file.size)throw new Error('OPFS returned a truncated SQLCipher file.');
      files.push(bytes);
     }
    }catch(error){
     if(!isNotFound(error))throw error;
    }
   }
   if(!mainFound)throw new Error('Main SQLCipher database file is missing from OPFS.');
   return files;
  }
  async function cleanup(databaseId){
   const base=filename(databaseId);
   const directory=await rootDirectory();
   const removed=[];
   for(const suffix of SUFFIXES){
    try{
     await directory.removeEntry(base+suffix);
     removed.push(base+suffix);
    }catch(error){
     if(!isNotFound(error))throw new Error('Could not remove SQLCipher fixture file: '+base+suffix);
    }
   }
   return Object.freeze({removed:Object.freeze(removed)});
  }
  return Object.freeze({contract:CONTRACT,readPersistedFiles,cleanup,filename});
 }
 return Object.freeze({contract:CONTRACT,create});
});
