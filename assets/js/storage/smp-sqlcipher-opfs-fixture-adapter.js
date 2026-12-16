(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherOpfsAdapter=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-opfs-fixture-adapter-v1';
 const DIRECTORY='pfcc-simplex-fixtures';
 const FILE_PATTERN=/^\/pfcc-simplex-fixtures\/fixture-[a-f0-9]{32}\.db$/;
 const SUFFIXES=['','-wal','-journal','-shm'];
 function ownData(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function validateFilename(filename){
  if(typeof filename!=='string'||!FILE_PATTERN.test(filename))throw new TypeError('Fixture filename is outside the adapter allowlist.');
  return filename.slice(DIRECTORY.length+2);
 }
 function keyHex(keyBytes){
  if(!(keyBytes instanceof Uint8Array)||keyBytes.byteLength!==32)throw new TypeError('SQLCipher fixture keys must contain exactly 32 bytes.');
  const copy=new Uint8Array(keyBytes);
  let out='';
  try{
   for(const byte of copy)out+=byte.toString(16).padStart(2,'0');
   return out;
  }finally{copy.fill(0);}
 }
 function notFound(error){return !!error&&error.name==='NotFoundError';}
 function create(options){
  const o=options||{};
  const scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
  if(!scope||('document' in scope))throw new Error('SQLCipher OPFS adapter requires a dedicated worker context.');
  const sqlite3=o.sqlite3;
  const oo1=ownData(sqlite3,'oo1','SQLite OO API');
  const OpfsDb=ownData(oo1,'OpfsDb','SQLite OPFS database constructor');
  if(typeof OpfsDb!=='function')throw new TypeError('SQLite OPFS database constructor is invalid.');
  const navigatorObject=o.navigator||(scope.navigator||null);
  const storage=navigatorObject&&navigatorObject.storage;
  if(!storage||typeof storage.getDirectory!=='function')throw new Error('Origin Private File System is unavailable.');
  async function getDirectory(createDirectory){
   const rootDirectory=await storage.getDirectory();
   return rootDirectory.getDirectoryHandle(DIRECTORY,{create:!!createDirectory});
  }
  function openDatabase(args,createFile){
   const a=args||{};
   const filename=a.filename;
   validateFilename(filename);
   if(a.keyMustBeAppliedBeforeSql!==true)throw new Error('SQLCipher key-first contract is required.');
   const key=keyHex(a.keyBytes);
   let db=null;
   try{
    db=new OpfsDb(filename,createFile?'c':'w');
    if(!db||typeof db.exec!=='function'||typeof db.close!=='function')throw new TypeError('SQLite OPFS database handle is invalid.');
    // SQLCipher requires key application before any other SQL operation.
    // The exact-key blob literal avoids passphrase KDF and preserves all 256 key bits.
    db.exec("PRAGMA key = \"x'"+key+"'\";");
    let cipherVersion;
    let versionRows=0;
    db.exec({sql:'PRAGMA cipher_version',rowMode:'array',callback(row){
     versionRows++;
     if(Array.isArray(row))cipherVersion=row[0];
    }});
    if(versionRows!==1||typeof cipherVersion!=='string'||!cipherVersion.trim()||cipherVersion.length>128)throw new Error('SQLCipher runtime did not expose a valid cipher_version.');
    let closed=false;
    const handle={
     exec(sql){
      if(closed)throw new Error('Database handle is closed.');
      if(typeof sql!=='string'||sql.length>65536)throw new TypeError('SQL statement is invalid or exceeds the adapter limit.');
      return db.exec(sql);
     },
     selectValue(sql){
      if(closed)throw new Error('Database handle is closed.');
      if(typeof sql!=='string'||sql.length>4096)throw new TypeError('SQL query is invalid or exceeds the adapter limit.');
      let rows=0,value;
      db.exec({sql,rowMode:'array',callback(row){rows++;if(Array.isArray(row))value=row[0];}});
      if(rows!==1)throw new Error('SQLCipher query did not return exactly one row.');
      return value;
     },
     close(){
      if(closed)return;
      db.close();
      closed=true;
     }
    };
    return handle;
   }catch(_){
    if(db){try{db.close();}catch(__){}}
    throw new Error('SQLCipher OPFS database could not be opened with the supplied test key.');
   }
  }
  async function readPersistedFiles(filename){
   const leaf=validateFilename(filename);
   const directory=await getDirectory(false);
   const result=[];
   let mainDatabasePresent=false;
   for(const suffix of SUFFIXES){
    try{
     const handle=await directory.getFileHandle(leaf+suffix);
     const file=await handle.getFile();
     const bytes=new Uint8Array(await file.arrayBuffer());
     if(suffix===''){
      mainDatabasePresent=true;
      if(!bytes.byteLength)throw new Error('The main SQLCipher fixture database is empty.');
     }
     if(bytes.byteLength)result.push(bytes);
    }catch(error){
     if(!notFound(error))throw new Error('Could not inspect persisted SQLCipher fixture files.');
    }
   }
   if(!mainDatabasePresent)throw new Error('The main SQLCipher fixture database is missing.');
   return result;
  }
  async function cleanup(filename){
   const leaf=validateFilename(filename);
   const directory=await getDirectory(false);
   for(const suffix of SUFFIXES){
    try{await directory.removeEntry(leaf+suffix);}
    catch(error){if(!notFound(error))throw new Error('Could not remove SQLCipher fixture files.');}
   }
  }
  return Object.freeze({
   contract:CONTRACT,
   createDatabase:args=>openDatabase(args,true),
   openDatabase:args=>openDatabase(args,false),
   readPersistedFiles,
   cleanup
  });
 }
 return Object.freeze({contract:CONTRACT,create});
});
