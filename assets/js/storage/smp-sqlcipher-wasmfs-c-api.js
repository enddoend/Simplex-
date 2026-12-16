(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherWasmfsCApi=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-wasmfs-c-api-adapter-v1';
 const SQLITE_OK=0, SQLITE_ROW=100, SQLITE_DONE=101;
 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(object,key);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 function requireFunction(object,key){
  const value=own(object,key,'SQLCipher '+key);
  if(typeof value!=='function')throw new TypeError('SQLCipher '+key+' must be callable.');
  return value;
 }
 function create(options){
  const o=options||{};
  const scope=own(o,'scope','Worker scope');
  if(!scope||(typeof scope!=='object'&&typeof scope!=='function'))throw new TypeError('Worker scope must be an object.');
  if('document' in scope)throw new Error('SQLCipher WasmFS adapter requires a dedicated worker.');
  const moduleObject=own(o,'module','Emscripten module');
  const mount=own(o,'mount','WASMFS mount controller');
  if(!mount)throw new TypeError('WASMFS mount controller is required.');
  const mountFunction=own(mount,'mount','WASMFS mount method');
  if(typeof mountFunction!=='function')throw new TypeError('WASMFS mount method is required.');
  const sqlite={
   malloc:requireFunction(moduleObject,'_malloc'),
   free:requireFunction(moduleObject,'_free'),
   open:requireFunction(moduleObject,'_sqlite3_open'),
   close:requireFunction(moduleObject,'_sqlite3_close'),
   exec:requireFunction(moduleObject,'_sqlite3_exec'),
   prepare:requireFunction(moduleObject,'_sqlite3_prepare_v2'),
   step:requireFunction(moduleObject,'_sqlite3_step'),
   finalize:requireFunction(moduleObject,'_sqlite3_finalize'),
   columnText:requireFunction(moduleObject,'_sqlite3_column_text'),
   columnBytes:requireFunction(moduleObject,'_sqlite3_column_bytes'),
   errmsg:requireFunction(moduleObject,'_sqlite3_errmsg')
  };
  const allocateUTF8=requireFunction(moduleObject,'allocateUTF8');
  const utf8ToString=requireFunction(moduleObject,'UTF8ToString');
  const getValue=requireFunction(moduleObject,'getValue');
  const setValue=requireFunction(moduleObject,'setValue');
  const databaseRoot='/pfcc-simplex/';
  function cString(value){
   const ptr=allocateUTF8(value);
   if(!Number.isInteger(ptr)||ptr<=0)throw new Error('Unable to allocate SQLCipher string.');
   return ptr;
  }
  function readError(dbPtr){
   try{
    const ptr=sqlite.errmsg(dbPtr);
    return ptr?utf8ToString(ptr):'Unknown SQLCipher error';
   }catch(_){return 'Unknown SQLCipher error';}
  }
  function openDatabaseInternal(databaseId,keyBytes){
   if(typeof databaseId!=='string'||!/^[a-f0-9]{32}$/.test(databaseId))throw new TypeError('Database ID must be 32 lowercase hexadecimal characters.');
   if(!(keyBytes instanceof Uint8Array)||keyBytes.byteLength!==32)throw new TypeError('SQLCipher key must be exactly 32 raw bytes.');
   const keyCopy=new Uint8Array(keyBytes);
   let keyHex='',filenamePtr=0,dbOut=0,dbPtr=0,opened=false,closed=false;
   const path=databaseRoot+'fixture-'+databaseId+'.db';
   try{
    for(let i=0;i<keyCopy.length;i++)keyHex+=keyCopy[i].toString(16).padStart(2,'0');
    filenamePtr=cString(path);
    dbOut=sqlite.malloc(4);
    if(!Number.isInteger(dbOut)||dbOut<=0)throw new Error('Unable to allocate SQLCipher database pointer.');
    setValue(dbOut,0,'i32');
    const openResult=sqlite.open(filenamePtr,dbOut);
    dbPtr=getValue(dbOut,'i32');
    opened=Boolean(dbPtr);
    if(openResult!==SQLITE_OK||!dbPtr)throw new Error('SQLCipher database open failed ('+openResult+').');
    // This must remain the first SQL operation after sqlite3_open.
    const keySql='PRAGMA key = "x\''+keyHex+'\'"';
    const keyPtr=cString(keySql);
    try{
     const keyResult=sqlite.exec(dbPtr,keyPtr,0,0,0);
     if(keyResult!==SQLITE_OK)throw new Error('SQLCipher rejected the database key: '+readError(dbPtr));
    }finally{sqlite.free(keyPtr);}
    const version=selectValueInternal(dbPtr,'PRAGMA cipher_version');
    if(typeof version!=='string'||version.trim()==='')throw new Error('SQLCipher cipher_version is unavailable; refusing a non-SQLCipher runtime.');
    function assertOpen(){if(closed)throw new Error('SQLCipher database handle is closed.');}
    function exec(sql){
     assertOpen();
     if(typeof sql!=='string'||sql.length<1||sql.length>65536)throw new TypeError('SQL statement is invalid or exceeds the size limit.');
     const ptr=cString(sql);
     try{
      const rc=sqlite.exec(dbPtr,ptr,0,0,0);
      if(rc!==SQLITE_OK)throw new Error('SQLCipher execution failed: '+readError(dbPtr));
      return rc;
     }finally{sqlite.free(ptr);}
    }
    function selectValue(sql){
     assertOpen();
     return selectValueInternal(dbPtr,sql);
    }
    function close(){
     if(closed)return;
     const rc=sqlite.close(dbPtr);
     if(rc!==SQLITE_OK)throw new Error('SQLCipher close failed ('+rc+'): '+readError(dbPtr));
     closed=true;
    }
    return Object.freeze({exec,selectValue,close,get isClosed(){return closed;},databasePath:path});
   }catch(error){
    if(opened){try{sqlite.close(dbPtr);}catch(_){}}
    throw error;
   }finally{
    if(dbOut>0)sqlite.free(dbOut);
    if(filenamePtr>0)sqlite.free(filenamePtr);
    keyCopy.fill(0);
    keyHex='';
   }
  }
  function selectValueInternal(dbPtr,sql){
   if(typeof sql!=='string'||sql.length<1||sql.length>65536)throw new TypeError('SQL query is invalid or exceeds the size limit.');
   const sqlPtr=cString(sql);
   let stmtOut=0,stmt=0;
   try{
    stmtOut=sqlite.malloc(4);
    if(!Number.isInteger(stmtOut)||stmtOut<=0)throw new Error('Unable to allocate SQLCipher statement pointer.');
    setValue(stmtOut,0,'i32');
    const prepareResult=sqlite.prepare(dbPtr,sqlPtr,-1,stmtOut,0);
    stmt=getValue(stmtOut,'i32');
    if(prepareResult!==SQLITE_OK||!stmt)throw new Error('SQLCipher prepare failed: '+readError(dbPtr));
    const step=sqlite.step(stmt);
    if(step===SQLITE_DONE)return null;
    if(step!==SQLITE_ROW)throw new Error('SQLCipher read failed: '+readError(dbPtr));
    const valuePtr=sqlite.columnText(stmt,0);
    if(!valuePtr)return null;
    const byteLength=sqlite.columnBytes(stmt,0);
    if(!Number.isInteger(byteLength)||byteLength<0||byteLength>65536)throw new Error('SQLCipher returned an invalid text length.');
    return utf8ToString(valuePtr,byteLength);
   }finally{
    if(stmt)sqlite.finalize(stmt);
    if(stmtOut>0)sqlite.free(stmtOut);
    sqlite.free(sqlPtr);
   }
  }
  function normalizeInput(databaseIdOrOptions,keyBytes){
   let databaseId=databaseIdOrOptions,rawKey=keyBytes;
   if(databaseIdOrOptions&&typeof databaseIdOrOptions==='object'){
    const filename=own(databaseIdOrOptions,'filename','Fixture filename');
    const match=typeof filename==='string'&&/^\\/pfcc-simplex-fixtures\\/fixture-([a-f0-9]{32})\\.db$/.exec(filename);
    if(!match)throw new TypeError('Fixture filename is outside the SQLCipher allowlist.');
    if(own(databaseIdOrOptions,'keyMustBeAppliedBeforeSql','Key-first contract')!==true)throw new Error('SQLCipher key-first contract is required.');
    databaseId=match[1];
    rawKey=own(databaseIdOrOptions,'keyBytes','SQLCipher key bytes');
   }
   if(typeof databaseId!=='string'||!/^[a-f0-9]{32}$/.test(databaseId))throw new TypeError('Database ID must be 32 lowercase hexadecimal characters.');
   if(!(rawKey instanceof Uint8Array)||rawKey.byteLength!==32)throw new TypeError('SQLCipher key must be exactly 32 raw bytes.');
   return {databaseId,keyBytes:rawKey};
  }
  function open(databaseIdOrOptions,keyBytes){
   const input=normalizeInput(databaseIdOrOptions,keyBytes);
   mountFunction.call(mount);
   return openDatabaseInternal(input.databaseId,input.keyBytes);
  }
  return Object.freeze({contract:CONTRACT,openDatabase:open,createDatabase:open,databaseRoot});
 }
 return Object.freeze({contract:CONTRACT,create});
});
