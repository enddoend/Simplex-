'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Runner=require('../../assets/js/storage/smp-sqlcipher-opfs-fixture-runner.js');
const Adapter=require('../../assets/js/storage/smp-sqlcipher-opfs-fixture-adapter.js');
const Verifier=require('../../assets/js/storage/smp-sqlcipher-encrypted-fixture.js');
function missing(){const e=new Error('missing');e.name='NotFoundError';return e;}
function harness(){
 const files=new Map(),records=new Map(),events=[];
 let randomCounter=1;
 const crypto={getRandomValues(bytes){for(let i=0;i<bytes.length;i++)bytes[i]=(randomCounter++*29+bytes.length)&255;return bytes;}};
 const directory={
  async getFileHandle(name){
   if(!files.has(name))throw missing();
   return {async getFile(){const bytes=files.get(name);return {async arrayBuffer(){return bytes.slice().buffer;}};}};
  },
  async removeEntry(name){if(!files.has(name))throw missing();files.delete(name);}
 };
 const navigator={storage:{async getDirectory(){return {async getDirectoryHandle(name,opts){events.push(['directory',name,opts.create]);return directory;}};}}};
 class OpfsDb{
  constructor(filename,flags){this.filename=filename;this.leaf=filename.split('/').pop();this.flags=flags;this.closed=false;this.key=null;events.push(['open',filename,flags]);}
  exec(input){
   assert.equal(this.closed,false);
   if(typeof input==='string'){
    events.push(['sql',input]);
    const m=input.match(/^PRAGMA key = "x'([a-f0-9]{64})'";$/);
    if(m)this.key=m[1];
    else if(input.startsWith('INSERT INTO pfcc_cipher_fixture'))records.set(this.leaf,input.match(/VALUES \('(.*)'\)/)[1]);
    return;
   }
   events.push(['query',input.sql]);
   if(input.sql==='PRAGMA cipher_version'){input.callback(['4.8.0']);return;}
   if(input.sql==='SELECT count(*) FROM sqlite_master'){
    const record=records.get(this.leaf);
    if(!record||this.key!==record.key)throw new Error('file is not a database');
    input.callback([1]);return;
   }
   if(input.sql==='SELECT payload FROM pfcc_cipher_fixture LIMIT 1'){
    const record=records.get(this.leaf);
    if(!record||this.key!==record.key)throw new Error('file is not a database');
    input.callback([record.payload]);return;
   }
  }
  close(){
   if(this.closed)return;
   this.closed=true;
   if(this.flags==='c'&&!files.has(this.leaf))files.set(this.leaf,new Uint8Array(8192));
   events.push(['close',this.filename]);
  }
 }
 // The fake persists a keyed record separately from file bytes. It tests composition only, not encryption.
 const originalExec=OpfsDb.prototype.exec;
 OpfsDb.prototype.exec=function(input){
  if(typeof input==='string'&&input.startsWith('INSERT INTO pfcc_cipher_fixture')){
   const m=input.match(/VALUES \('(.*)'\)/);
   if(m)records.set(this.leaf,{payload:m[1],key:this.key});
  }
  return originalExec.call(this,input);
 };
 const sqlite3={oo1:{OpfsDb}};
 const scope={navigator,crypto};
 return {files,records,events,crypto,navigator,sqlite3,scope};
}
test('composes the OPFS adapter with the encrypted fixture verifier in a worker',async()=>{
 const h=harness();
 const result=await Runner.run({sqlite3:h.sqlite3,scope:h.scope,navigator:h.navigator,crypto:h.crypto,adapterApi:Adapter,verifierApi:Verifier});
 assert.equal(result.status,'fixture-verified');
 assert.equal(result.wrongKeyRejected,true);
 assert.equal(result.correctKeyAccepted,true);
 assert.equal(result.plaintextMarkerAbsent,true);
 assert.equal(result.productionReady,false);
 assert.ok(h.events.some(e=>e[0]==='sql'&&e[1].startsWith('PRAGMA key')));
 assert.equal(h.files.size,0,'fixture cleanup should remove the database');
});
test('rejects a window before initializing the adapter',()=>{
 const h=harness();
 assert.throws(()=>Runner.run({sqlite3:h.sqlite3,scope:{document:{},navigator:h.navigator,crypto:h.crypto},adapterApi:Adapter,verifierApi:Verifier}),/dedicated worker/);
 assert.equal(h.events.length,0);
});
test('rejects a missing SQLite runtime',()=>{
 const h=harness();
 assert.throws(()=>Runner.run({scope:h.scope,adapterApi:Adapter,verifierApi:Verifier}),/SQLite WASM runtime is required/);
});
test('rejects incompatible adapter and verifier contracts',()=>{
 const h=harness();
 assert.throws(()=>Runner.run({sqlite3:h.sqlite3,scope:h.scope,adapterApi:{contract:'wrong',create(){}},verifierApi:Verifier}),/compatible SQLCipher OPFS fixture adapter/);
 assert.throws(()=>Runner.run({sqlite3:h.sqlite3,scope:h.scope,adapterApi:Adapter,verifierApi:{contract:'wrong',run(){}}}),/compatible SQLCipher encrypted-fixture verifier/);
});
test('does not invoke getter-backed dependency properties',()=>{
 const h=harness();
 const options={scope:h.scope,adapterApi:Adapter,verifierApi:Verifier};
 Object.defineProperty(options,'sqlite3',{get(){throw new Error('getter executed');}});
 assert.throws(()=>Runner.run(options),/own data property/);
});
