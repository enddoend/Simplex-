(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherOpfsProbe=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-opfs-live-probe-v1';
 const PREFIX='/pfcc-simplex-probe/';
 function ownData(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(object,key);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 function tokenFrom(cryptoObject){
  if(!cryptoObject||typeof cryptoObject.getRandomValues!=='function')throw new Error('A cryptographically secure random source is required.');
  const bytes=new Uint8Array(16);
  cryptoObject.getRandomValues(bytes);
  let out='';
  for(const b of bytes)out+=b.toString(16).padStart(2,'0');
  return out;
 }
 async function run(options){
  const o=options||{};
  const scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
  if(!scope||('document' in scope))throw new Error('SQLCipher OPFS probe requires a dedicated worker context.');
  const sqlite3=o.sqlite3;
  const oo1=ownData(sqlite3,'oo1','SQLite OO API');
  const OpfsDb=ownData(oo1,'OpfsDb','SQLite OPFS database constructor');
  if(typeof OpfsDb!=='function')throw new TypeError('SQLite OPFS database constructor is invalid.');
  if(typeof o.cleanup!=='function')throw new TypeError('An OPFS probe-file cleanup callback is required.');
  const cryptoObject=o.crypto||(scope.crypto||(typeof globalThis!=='undefined'?globalThis.crypto:null));
  const filename=PREFIX+'cipher-probe-'+tokenFrom(cryptoObject)+'.db';
  let db=null;
  let opened=false;
  let closed=false;
  let cipherVersion=null;
  let failure=null;
  try{
   db=new OpfsDb(filename,'c');
   opened=true;
   if(!db||typeof db.selectValue!=='function'||typeof db.close!=='function')throw new Error('SQLite OPFS database instance is missing required methods.');
   cipherVersion=db.selectValue('PRAGMA cipher_version');
   if(typeof cipherVersion!=='string'||!cipherVersion.trim()||cipherVersion.length>128)throw new Error('PRAGMA cipher_version returned no valid version.');
   cipherVersion=cipherVersion.trim();
  }catch(_){failure=new Error('Live SQLCipher OPFS probe failed.');}
  finally{
   if(db&&opened){
    try{db.close();closed=true;}catch(_){failure=new Error('SQLCipher OPFS probe database could not be closed.');}
   }
   try{await o.cleanup(filename);}catch(_){failure=new Error('SQLCipher OPFS probe file cleanup failed.');}
  }
  if(failure)throw failure;
  if(!opened||!closed)throw new Error('SQLCipher OPFS probe did not complete its close lifecycle.');
  return Object.freeze({
   contract:CONTRACT,
   status:'candidate-admitted',
   assurance:'adapter-asserted-not-verified',
   filename,
   databaseOpened:true,
   pragmaExecuted:true,
   databaseClosed:true,
   fileCleanupCompleted:true,
   pragma:'PRAGMA cipher_version',
   cipherVersion,
   productionReady:false
  });
 }
 return Object.freeze({contract:CONTRACT,run});
});