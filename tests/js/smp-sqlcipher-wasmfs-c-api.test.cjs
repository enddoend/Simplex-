'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const api=require('../../assets/js/storage/smp-sqlcipher-wasmfs-c-api.js');

function fixture(options={}){
 let next=10,mountCalls=0,sql=[],closed=0;
 const strings=new Map(),ints=new Map();
 const module={
  allocateUTF8(value){const p=next++;strings.set(p,String(value));return p;},
  _malloc(){return next++;},
  _free(){},
  setValue(p,v){ints.set(p,v);},
  getValue(p){return ints.get(p)||0;},
  UTF8ToString(p){return strings.get(p)||'4.9.0';},
  _sqlite3_open(_filename,out){ints.set(out,101);return options.openError?1:0;},
  _sqlite3_close(){closed++;return 0;},
  _sqlite3_exec(_db,sqlPtr){const statement=strings.get(sqlPtr);sql.push(statement);return options.keyError&&statement.startsWith('PRAGMA key')?1:0;},
  _sqlite3_prepare_v2(_db,sqlPtr,_length,out){sql.push(strings.get(sqlPtr));ints.set(out,202);return 0;},
  _sqlite3_step(){return options.cipherMissing?101:100;},
  _sqlite3_column_text(){return 303;},
  _sqlite3_column_bytes(){return 5;},
  _sqlite3_finalize(){return 0;},
  _sqlite3_errmsg(){return 404;}
 };
 const mount={mount(){mountCalls++;}};
 const adapter=api.create({scope:{navigator:{}},module,mount});
 return {adapter,module,sql,get mountCalls(){return mountCalls;},get closed(){return closed;}};
}
const key=Uint8Array.from({length:32},(_,i)=>i);

test('mounts WasmFS and applies a raw 32-byte key before cipher_version',()=>{
 const f=fixture();
 const db=f.adapter.openDatabase('0123456789abcdef0123456789abcdef',key);
 assert.equal(f.mountCalls,1);
 assert.match(f.sql[0],/^PRAGMA key = "x'[0-9a-f]{64}'"$/);
 assert.equal(f.sql[0],'PRAGMA key = "x\'000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f\'"');
 assert.equal(f.sql[1],'PRAGMA cipher_version');
 assert.equal(db.databasePath,'/pfcc-simplex/fixture-0123456789abcdef0123456789abcdef.db');
 db.close();
 assert.equal(f.closed,1);
});

test('rejects non-worker contexts and malformed database IDs',()=>{
 const f=fixture();
 assert.throws(()=>api.create({scope:{document:{}},module:f.module,mount:{mount(){}}}),/dedicated worker/);
 assert.throws(()=>f.adapter.openDatabase('../escape',key),/Database ID/);
 assert.equal(f.mountCalls,0);
});

test('requires exactly 32 raw key bytes',()=>{
 const f=fixture();
 assert.throws(()=>f.adapter.openDatabase('0123456789abcdef0123456789abcdef',new Uint8Array(31)),/exactly 32 raw bytes/);
});

test('fails closed when SQLCipher rejects the key',()=>{
 const f=fixture({keyError:true});
 assert.throws(()=>f.adapter.openDatabase('0123456789abcdef0123456789abcdef',key),/rejected the database key/);
 assert.equal(f.closed,1);
});

test('database handle rejects use after close and close is idempotent',()=>{
 const f=fixture();
 const db=f.adapter.openDatabase('0123456789abcdef0123456789abcdef',key);
 db.close();db.close();
 assert.throws(()=>db.exec('SELECT 1'),/closed/);
 assert.equal(f.closed,1);
});

test('requires the low-level SQLCipher C API exports',()=>{
 assert.throws(()=>api.create({scope:{},module:{},mount:{mount(){}}}),/SQLCipher _malloc/);
});

test('fails closed when cipher_version is absent',()=>{
 const f=fixture({cipherMissing:true});
 assert.throws(()=>f.adapter.openDatabase('0123456789abcdef0123456789abcdef',key),/cipher_version/);
 assert.equal(f.closed,1);
});

test('closes a partially opened handle when sqlite3_open reports an error',()=>{
 const f=fixture({openError:true});
 assert.throws(()=>f.adapter.openDatabase('0123456789abcdef0123456789abcdef',key),/open failed/);
 assert.equal(f.closed,1);
});

test('accepts the encrypted fixture verifier argument contract',()=>{
 const f=fixture();
 const filename='/pfcc-simplex-fixtures/fixture-0123456789abcdef0123456789abcdef.db';
 const db=f.adapter.createDatabase({filename,keyBytes:key,keyMustBeAppliedBeforeSql:true});
 assert.equal(db.databasePath,'/pfcc-simplex/fixture-0123456789abcdef0123456789abcdef.db');
 db.close();
 assert.throws(()=>f.adapter.openDatabase({filename,keyBytes:key,keyMustBeAppliedBeforeSql:false}),/key-first contract/);
 assert.throws(()=>f.adapter.openDatabase({filename:'/escape.db',keyBytes:key,keyMustBeAppliedBeforeSql:true}),/allowlist/);
});

test('rejects accessor-backed fixture arguments without invoking them',()=>{
 const f=fixture();
 let invoked=false;
 const options={keyBytes:key,keyMustBeAppliedBeforeSql:true};
 Object.defineProperty(options,'filename',{get(){invoked=true;return '/pfcc-simplex-fixtures/fixture-0123456789abcdef0123456789abcdef.db';}});
 assert.throws(()=>f.adapter.openDatabase(options),/own data property/);
 assert.equal(invoked,false);
 assert.equal(f.mountCalls,0);
});
