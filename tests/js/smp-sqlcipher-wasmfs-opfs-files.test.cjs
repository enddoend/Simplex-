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
 const adapter=api.create({scope:{},storage});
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
 await assert.rejects(f.adapter.readPersistedFiles(id),/Main SQLCipher database file is missing/);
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
 assert.throws(()=>api.create({scope:{document:{}},storage:{getDirectory(){}}}),/dedicated worker/);
});

test('accepts inherited native OPFS methods but rejects accessor-backed methods',()=>{
 class Storage { async getDirectory(){return {};} }
 const storage=new Storage();
 const adapter=api.create({scope:{},storage});
 assert.equal(typeof adapter.readPersistedFiles,'function');
 class AccessorStorage {}
 let invoked=false;
 Object.defineProperty(AccessorStorage.prototype,'getDirectory',{get(){invoked=true;return async()=>({});}});
 assert.throws(()=>api.create({scope:{},storage:new AccessorStorage()}),/data method/);
 assert.equal(invoked,false);
});

test('inspector supports browser-style inherited OPFS handles',async()=>{
 class FileHandle { async getFile(){return {size:1,async arrayBuffer(){return new Uint8Array([9]).buffer;}};} }
 class DirectoryHandle {
  async getFileHandle(name){if(name!=='fixture-'+id+'.db')throw notFound();return new FileHandle();}
  async removeEntry(){}
 }
 class StorageManager { async getDirectory(){return new DirectoryHandle();} }
 const inspector=api.create({scope:{},storage:new StorageManager()});
 const result=await inspector.readPersistedFiles(id);
 assert.equal(result.length,1);
 assert.deepEqual(Array.from(result[0]),[9]);
});

test('accepts the encrypted fixture verifier filename contract',async()=>{
 const filename='/pfcc-simplex-fixtures/fixture-'+id+'.db';
 const f=fixture({['fixture-'+id+'.db']:[7,8]});
 const result=await f.adapter.readPersistedFiles(filename);
 assert.deepEqual(Array.from(result[0]),[7,8]);
 const removed=await f.adapter.cleanup(filename);
 assert.deepEqual(removed.removed,['fixture-'+id+'.db']);
});
