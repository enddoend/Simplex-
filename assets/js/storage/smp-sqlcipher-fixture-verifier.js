(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherFixtureVerifier=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-encrypted-storage-fixture-v1';
 const SECRET='pfcc-sqlcipher-fixture-secret-7d9a1f3c';
 const TABLE='pfcc_fixture_probe';
 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(object,key);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 function callable(object,key,label){
  let current=object;
  while(current){
   const d=Object.getOwnPropertyDescriptor(current,key);
   if(d){
    if(!Object.prototype.hasOwnProperty.call(d,'value')||typeof d.value!=='function')throw new TypeError(label+' must be a callable data method.');
    return d.value;
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is required.');
 }
 function hex(bytes){
  let out='';
  for(let i=0;i<bytes.length;i++)out+=bytes[i].toString(16).padStart(2,'0');
  return out;
 }
 function bytesContain(haystack,needle){
  const text=new TextEncoder().encode(needle);
  outer:for(let i=0;i<=haystack.length-text.length;i++){
   for(let j=0;j<text.length;j++)if(haystack[i+j]!==text[j])continue outer;
   return true;
  }
  return false;
 }
 async function run(options){
  const o=options||{};
  own(o,'scope','Dedicated worker scope');
  const crypto=own(o,'crypto','Worker Web Crypto');
  const getRandomValues=callable(crypto,'getRandomValues','Web Crypto random generator');
  const createDatabase=callable(o,'createDatabase','SQLCipher database creator');
  const openDatabase=callable(o,'openDatabase','SQLCipher database opener');
  const readPersistedFiles=callable(o,'readPersistedFiles','SQLCipher persisted-file reader');
  const cleanup=callable(o,'cleanup','SQLCipher fixture cleanup');
  const idBytes=new Uint8Array(16);
  const correctKey=new Uint8Array(32);
  const wrongKey=new Uint8Array(32);
  getRandomValues.call(crypto,idBytes);
  getRandomValues.call(crypto,correctKey);
  getRandomValues.call(crypto,wrongKey);
  // Avoid the astronomically unlikely equality case so the wrong-key probe is meaningful.
  if(hex(correctKey)===hex(wrongKey))wrongKey[0]^=1;
  const filename='/pfcc-simplex-fixtures/fixture-'+hex(idBytes)+'.db';
  async function withKey(operation,key){
   const keyBytes=new Uint8Array(key);
   try{return await operation({filename,keyBytes,keyMustBeAppliedBeforeSql:true});}
   finally{keyBytes.fill(0);}
  }
  let created=null,wrongHandle=null,correctHandle=null;
  let createdAndClosed=false,wrongKeyRejected=false,correctKeyReopened=false,ciphertextVerified=false,cleanupVerified=false;
  try{
   created=await withKey(createDatabase,correctKey);
   if(!created||typeof created.exec!=='function'||typeof created.close!=='function')throw new Error('SQLCipher fixture database handle is invalid.');
   created.exec('CREATE TABLE '+TABLE+' (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
   created.exec("INSERT INTO "+TABLE+" (id, value) VALUES (1, '"+SECRET+"')");
   created.close();
   created=null;
   createdAndClosed=true;

   const persisted=await readPersistedFiles(filename);
   if(!Array.isArray(persisted)||persisted.length===0)throw new Error('SQLCipher fixture has no persisted OPFS files.');
   const combined=[];
   let total=0;
   for(const file of persisted){
    if(!(file instanceof Uint8Array)||file.byteLength===0)throw new Error('SQLCipher fixture contains an invalid persisted file.');
    total+=file.byteLength;
    if(total>96*1024*1024)throw new Error('SQLCipher fixture exceeds the verifier inspection limit.');
    combined.push(file);
   }
   const all=new Uint8Array(total);
   let offset=0;
   for(const file of combined){all.set(file,offset);offset+=file.length;}
   if(bytesContain(all,'SQLite format 3'))throw new Error('Persisted database exposes the plaintext SQLite file header.');
   if(bytesContain(all,SECRET))throw new Error('Persisted SQLCipher database contains the plaintext fixture marker.');
   ciphertextVerified=true;

   let wrongOpenError=null;
   try{
    wrongHandle=await withKey(openDatabase,wrongKey);
    wrongHandle.selectValue('SELECT value FROM '+TABLE+' WHERE id = 1');
   }catch(error){wrongOpenError=error;}
   if(wrongHandle){try{wrongHandle.close();}catch(_){}wrongHandle=null;}
   if(!wrongOpenError)throw new Error('SQLCipher accepted a wrong key or returned readable fixture data.');
   wrongKeyRejected=true;

   correctHandle=await withKey(openDatabase,correctKey);
   const recovered=correctHandle.selectValue('SELECT value FROM '+TABLE+' WHERE id = 1');
   if(recovered!==SECRET)throw new Error('SQLCipher did not recover the fixture using the correct key.');
   correctHandle.close();
   correctHandle=null;
   correctKeyReopened=true;

   const result=await cleanup(filename);
   if(!result||!Array.isArray(result.removed)||result.removed.length===0)throw new Error('SQLCipher fixture cleanup did not remove persisted files.');
   cleanupVerified=true;
   return Object.freeze({
    contract:CONTRACT,
    passed:true,
    checks:Object.freeze({
     databaseCreatedAndClosed:createdAndClosed,
     ciphertextHasNoPlaintextMarker:ciphertextVerified,
     wrongKeyRejected,
     correctKeyReopened,
     persistedFixtureCleaned:cleanupVerified
    })
   });
  }finally{
   if(created){try{created.close();}catch(_){}}
   if(wrongHandle){try{wrongHandle.close();}catch(_){}}
   if(correctHandle){try{correctHandle.close();}catch(_){}}
   try{await cleanup(filename);}catch(_){}
   correctKey.fill(0);
   wrongKey.fill(0);
   idBytes.fill(0);
  }
 }
 return Object.freeze({contract:CONTRACT,run});
});
