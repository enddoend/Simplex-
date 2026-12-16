'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const api=require('../../assets/js/storage/smp-sqlcipher-wasmfs-opfs-files.js');

function notFound(){const error=new Error('missing');error.name='NotFoundError';return error;}
function fixture(initial={}){
 const files=new Map(Object.entries(initial).map(([name,bytes])=>[name,new Uint8Array(bytes)]));
 const removed=[];
 const root={
  async getFileHandle(name){
   if(!files.has(name))throw notFound();
   const bytes=files.get(name);
   return {async getFile(){return {size:bytes.byteLength,async arrayBuffer(){return bytes.slice().buffer;}};}};
  },
  async removeEntry(name){
   if(!files.has(name))throw notFound();
   files.delete(name);removed.push(name);
  }
 };
 const storage={async getDirectory(){return root;}};
 const adapter=api.create({scope:{navigator:{}},navigator:{storage}});
 return {adapter,files,removed};
}
const id='0123456789abcdef0123456789abcdef';

test('reads main database and all present SQLite sidecars from OPFS root',async()=>{
 const f=fixture({
  ['fixture-'+id+'.db']:[1,2,3],
  ['fixture-'+id+'.db-wal']:[4,5],
  ['fixture-'+id+'.db-shm']:[6]
 });
 const files=await f.adapter.readPersistedFiles(id);
 assert.equal(files.length,3);
 assert.deepEqual(Array.from(files[0]),[1,2,3]);
 assert.deepEqual(Array.from(files[1]),[4,5]);
 assert.deepEqual(Array.from(files[2]),[6]);
});

test('requires the main database file and rejects empty database',async()=>{
 const f=fixture();
 await assert.rejects(f.adapter.readPersistedFiles(id),/main SQLCipher database file is missing/);
 const empty=fixture({['fixture-'+id+'.db']:[]});
 await assert.rejects(empty.adapter.readPersistedFiles(id),/empty/);
});

test('bounds individual and aggregate persisted file reads',async()=>{
 const tooLarge=fixture({['fixture-'+id+'.db']:new Uint8Array(64*1024*1024+1)});
 await assert.rejects(tooLarge.adapter.readPersistedFiles(id),/inspection limit/);
 const aggregate=fixture({
  ['fixture-'+id+'.db']:new Uint8Array(64*1024*1024),
  ['fixture-'+id+'.db-wal']:new Uint8Array(64*1024*1024)
 });
 await assert.rejects(aggregate.adapter.readPersistedFiles(id),/aggregate inspection limit/);
});

test('cleanup removes only the fixture main file and known SQLite sidecars',async()=>{
 const f=fixture({
  ['fixture-'+id+'.db']:[1],
  ['fixture-'+id+'.db-wal']:[2],
  ['fixture-'+id+'.db-journal']:[3],
  ['fixture-'+id+'.db-shm']:[4],
  ['fixture-'+id+'.db-extra']:[5],
  ['other.db']:[6]
 });
 const result=await f.adapter.cleanup(id);
 assert.equal(result.removed.length,4);
 assert.deepEqual(f.removed.sort(),[
  'fixture-'+id+'.db',
  'fixture-'+id+'.db-journal',
  'fixture-'+id+'.db-shm',
  'fixture-'+id+'.db-wal'
 ].sort());
 assert.equal(f.files.has('fixture-'+id+'.db-extra'),true);
 assert.equal(f.files.has('other.db'),true);
});

test('rejects malformed IDs and non-worker contexts',async()=>{
 const f=fixture();
 await assert.rejects(f.adapter.readPersistedFiles('../escape'),/Database ID/);
 assert.throws(()=>api.create({scope:{document:{}},navigator:{storage:{getDirectory(){}}}}),/dedicated worker/);
});

test('requires own data properties for OPFS dependencies',()=>{
 const navigator={};
 Object.defineProperty(navigator,'storage',{get(){throw new Error('getter invoked');}});
 assert.throws(()=>api.create({scope:{},navigator}),/own data property/);
});

test('fails closed when OPFS root access or file reads fail',async()=>{
 const denied={async getDirectory(){throw new Error('permission denied');}};
 const deniedAdapter=api.create({scope:{},navigator:{storage:denied}});
 await assert.rejects(deniedAdapter.readPersistedFiles(id),/permission denied/);
 const brokenRoot={
  async getFileHandle(){return {async getFile(){return {size:2,async arrayBuffer(){return new Uint8Array([1]).buffer;}};}};},
  async removeEntry(){throw notFound();}
 };
 const broken=api.create({scope:{},navigator:{storage:{async getDirectory(){return brokenRoot;}}}});
 await assert.rejects(broken.readPersistedFiles(id),/truncated/);
});

test('cleanup is idempotent for absent fixture files',async()=>{
 const f=fixture();
 const first=await f.adapter.cleanup(id);
 const second=await f.adapter.cleanup(id);
 assert.deepEqual(first.removed,[]);
 assert.deepEqual(second.removed,[]);
});
