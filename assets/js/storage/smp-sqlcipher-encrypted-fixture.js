(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherFixtureVerifier=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-encrypted-fixture-verifier-v1';
 const PREFIX='/pfcc-simplex-fixtures/';
 function randomBytes(cryptoObject,length){
  if(!cryptoObject||typeof cryptoObject.getRandomValues!=='function')throw new Error('A cryptographically secure random source is required.');
  const bytes=new Uint8Array(length);
  cryptoObject.getRandomValues(bytes);
  return bytes;
 }
 function hex(bytes){
  let out='';
  for(const b of bytes)out+=b.toString(16).padStart(2,'0');
  return out;
 }
 function requireFn(o,key){
  if(typeof o[key]!=='function')throw new TypeError(key+' callback is required.');
  return o[key];
 }
 function requireDb(db,label){
  if(!db||typeof db.exec!=='function'||typeof db.selectValue!=='function'||typeof db.close!=='function')throw new TypeError(label+' must expose exec, selectValue and close.');
  return db;
 }
 function bytesList(value){
  if(!Array.isArray(value)||value.length===0)throw new Error('Persisted database file bytes are unavailable.');
  let total=0;
  const copies=[];
  for(const item of value){
   if(!(item instanceof Uint8Array)||item.byteLength===0)throw new TypeError('Each persisted database file must be a non-empty Uint8Array.');
   total+=item.byteLength;
   copies.push(new Uint8Array(item));
  }
  if(total<4096)throw new Error('Persisted database fixture is unexpectedly small.');
  return copies;
 }
 function contains(haystack,needle){
  outer:for(let i=0;i<=haystack.length-needle.length;i++){
   for(let j=0;j<needle.length;j++)if(haystack[i+j]!==needle[j])continue outer;
   return true;
  }
  return false;
 }
 async function run(options){
  const o=options||{};
  const scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
  if(!scope||('document' in scope))throw new Error('Encrypted fixture verification requires a dedicated worker context.');
  const cryptoObject=o.crypto||(scope.crypto||(typeof globalThis!=='undefined'?globalThis.crypto:null));
  const createDatabase=requireFn(o,'createDatabase');
  const openDatabase=requireFn(o,'openDatabase');
  const readPersistedFiles=requireFn(o,'readPersistedFiles');
  const cleanup=requireFn(o,'cleanup');
  const token=hex(randomBytes(cryptoObject,16));
  const filename=PREFIX+'fixture-'+token+'.db';
  const marker='PFCC-SQLCIPHER-FIXTURE-'+token;
  const markerBytes=new TextEncoder().encode(marker);
  const correctKey=randomBytes(cryptoObject,32);
  const wrongKey=randomBytes(cryptoObject,32);
  const adapterKeys=[];
  const keyCopy=source=>{const copy=new Uint8Array(source);adapterKeys.push(copy);return copy;};
  if(hex(correctKey)===hex(wrongKey)){wrongKey[0]^=0xff;}
  let created=null,wrong=null,verified=null;
  let createdClosed=false,wrongClosed=false,verifiedClosed=false;
  let wrongKeyRejected=false,correctKeyAccepted=false,plaintextAbsent=false;
  let failure=null;
  try{
   created=requireDb(await createDatabase({filename,keyBytes:keyCopy(correctKey),keyMustBeAppliedBeforeSql:true}),'createDatabase result');
   created.exec('CREATE TABLE pfcc_cipher_fixture (payload TEXT NOT NULL)');
   created.exec("INSERT INTO pfcc_cipher_fixture(payload) VALUES ('"+marker+"')");
   created.close();createdClosed=true;created=null;
   const persisted=bytesList(await readPersistedFiles(filename));
   plaintextAbsent=persisted.every(file=>!contains(file,markerBytes));
   if(!plaintextAbsent)throw new Error('Plaintext fixture marker was found in persisted database bytes.');
   wrong=requireDb(await openDatabase({filename,keyBytes:keyCopy(wrongKey),keyMustBeAppliedBeforeSql:true}),'wrong-key database result');
   try{wrong.selectValue('SELECT count(*) FROM sqlite_master');}
   catch(_){wrongKeyRejected=true;}
   wrong.close();wrongClosed=true;wrong=null;
   if(!wrongKeyRejected)throw new Error('Wrong key unexpectedly read the encrypted database schema.');
   verified=requireDb(await openDatabase({filename,keyBytes:keyCopy(correctKey),keyMustBeAppliedBeforeSql:true}),'correct-key database result');
   const actual=verified.selectValue('SELECT payload FROM pfcc_cipher_fixture LIMIT 1');
   correctKeyAccepted=actual===marker;
   if(!correctKeyAccepted)throw new Error('Correct key did not recover the encrypted fixture payload.');
   verified.close();verifiedClosed=true;verified=null;
  }catch(_){failure=new Error('SQLCipher encrypted-fixture verification failed.');}
  finally{
   for(const [db,which] of [[verified,'verified'],[wrong,'wrong'],[created,'created']]){
    if(db){try{db.close();if(which==='verified')verifiedClosed=true;if(which==='wrong')wrongClosed=true;if(which==='created')createdClosed=true;}catch(_){failure=new Error('A SQLCipher fixture database handle could not be closed.');}}
   }
   correctKey.fill(0);wrongKey.fill(0);
   for(const key of adapterKeys)key.fill(0);
   try{await cleanup(filename);}catch(_){failure=new Error('SQLCipher fixture cleanup failed.');}
  }
  if(failure)throw failure;
  if(!createdClosed||!wrongClosed||!verifiedClosed)throw new Error('SQLCipher fixture did not close every database handle.');
  return Object.freeze({
   contract:CONTRACT,
   status:'fixture-verified',
   assurance:'runtime-fixture-observed-not-production-attested',
   wrongKeyRejected,
   correctKeyAccepted,
   plaintextMarkerAbsent:plaintextAbsent,
   allDatabaseHandlesClosed:true,
   cleanupCompleted:true,
   productionReady:false
  });
 }
 return Object.freeze({contract:CONTRACT,run});
});