'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Adapter=require('../../assets/js/storage/smp-sqlcipher-opfs-fixture-adapter.js');
function notFound(){const e=new Error('missing');e.name='NotFoundError';return e;}
function harness(options){
 const calls=[],files=new Map(),dbs=[];
 const directory={
  async getFileHandle(name){
   if(!files.has(name))throw notFound();
   return {async getFile(){const bytes=files.get(name);return {async arrayBuffer(){return bytes.slice().buffer;}};}};
  },
  async removeEntry(name){if(!files.has(name))throw notFound();files.delete(name);}
 };
 const navigator={storage:{async getDirectory(){return {async getDirectoryHandle(name,opts){calls.push(['directory',name,opts.create]);return directory;}};}}};
 class OpfsDb{
  constructor(filename,flags){this.filename=filename;this.flags=flags;this.closed=false;this.sql=[];this.cipherKey=null;dbs.push(this);calls.push(['open',filename,flags]);}
  exec(input){
   assert.equal(this.closed,false);
   if(typeof input==='string'){
    this.sql.push(input);calls.push(['sql',input]);
    const match=input.match(/^PRAGMA key = "x'([a-f0-9]{64})'";$/);
    if(match)this.cipherKey=match[1];
    return;
   }
   calls.push(['query',input.sql]);
   if(options&&options.noCipherVersion)return;
   if(input.sql==='PRAGMA cipher_version')input.callback(['4.8.0']);
   else if(input.sql==='SELECT value')input.callback(['fixture-value']);
  }
  close(){assert.equal(this.closed,false);this.closed=true;calls.push(['close',this.filename]);}
 }
 const sqlite3={oo1:{OpfsDb}},scope={navigator};
 return {calls,files,dbs,navigator,sqlite3,scope,adapter:Adapter.create({scope,sqlite3,navigator})};
}
const filename='/pfcc-simplex-fixtures/fixture-0123456789abcdef0123456789abcdef.db';
test('applies the exact 256-bit key as the first SQL operation and validates cipher_version',async()=>{
 const h=harness();const key=new Uint8Array(32);key.fill(0xab);
 const db=await h.adapter.createDatabase({filename,keyBytes:key,keyMustBeAppliedBeforeSql:true});
 assert.equal(h.dbs[0].flags,'c');
 assert.match(h.dbs[0].sql[0],/^PRAGMA key = "x'[a-f0-9]{64}'";$/);
 assert.deepEqual(h.calls.filter(c=>c[0]==='sql'||c[0]==='query').map(c=>c[0]),['sql','query']);
 assert.equal(db.selectValue('SELECT value'),'fixture-value');
 db.close();db.close();
 assert.equal(h.dbs[0].closed,true);
});
test('opens an existing database without create flags and applies its key first',async()=>{
 const h=harness();const key=new Uint8Array(32);key.fill(7);
 const db=await h.adapter.openDatabase({filename,keyBytes:key,keyMustBeAppliedBeforeSql:true});
 assert.equal(h.dbs[0].flags,'w');
 assert.match(h.dbs[0].sql[0],/^PRAGMA key/);
 db.close();
});
test('rejects non-32-byte keys and does not open a database',async()=>{
 const h=harness();
 assert.throws(()=>h.adapter.createDatabase({filename,keyBytes:new Uint8Array(31),keyMustBeAppliedBeforeSql:true}),/exactly 32 bytes/);
 assert.equal(h.dbs.length,0);
});
test('rejects a missing key-first assertion',async()=>{
 const h=harness();
 assert.throws(()=>h.adapter.createDatabase({filename,keyBytes:new Uint8Array(32)}),/key-first/);
 assert.equal(h.dbs.length,0);
});
test('rejects filenames outside the fixture directory allowlist',async()=>{
 const h=harness();
 assert.throws(()=>h.adapter.createDatabase({filename:'/other/file.db',keyBytes:new Uint8Array(32),keyMustBeAppliedBeforeSql:true}),/allowlist/);
 await assert.rejects(h.adapter.cleanup('../fixture.db'),/allowlist/);
});
test('fails closed if the loaded runtime does not expose cipher_version and closes its handle',async()=>{
 const h=harness({noCipherVersion:true});
 assert.throws(()=>h.adapter.createDatabase({filename,keyBytes:new Uint8Array(32),keyMustBeAppliedBeforeSql:true}),/could not be opened/);
 assert.equal(h.dbs[0].closed,true);
});
test('reads main database and every present persistent sidecar',async()=>{
 const h=harness(),leaf=filename.split('/').pop();
 h.files.set(leaf,new Uint8Array([1,2,3]));
 h.files.set(leaf+'-wal',new Uint8Array([4,5]));
 h.files.set(leaf+'-journal',new Uint8Array([6]));
 const result=await h.adapter.readPersistedFiles(filename);
 assert.equal(result.length,3);
 assert.deepEqual([...result[0]],[1,2,3]);
 assert.deepEqual([...result[1]],[4,5]);
 assert.deepEqual([...result[2]],[6]);
});
test('rejects a WAL-only fixture when the main database file is missing',async()=>{
 const h=harness(),leaf=filename.split('/').pop();
 h.files.set(leaf+'-wal',new Uint8Array([1,2,3]));
 await assert.rejects(h.adapter.readPersistedFiles(filename),/main SQLCipher fixture database is missing/);
});
test('cleanup removes main database and WAL, journal and SHM sidecars',async()=>{
 const h=harness(),leaf=filename.split('/').pop();
 for(const suffix of ['','-wal','-journal','-shm'])h.files.set(leaf+suffix,new Uint8Array([1]));
 await h.adapter.cleanup(filename);
 assert.equal(h.files.size,0);
});
test('rejects use from a window context',()=>{
 const h=harness();
 assert.throws(()=>Adapter.create({scope:{document:{},navigator:h.navigator},sqlite3:h.sqlite3,navigator:h.navigator}),/dedicated worker/);
});
