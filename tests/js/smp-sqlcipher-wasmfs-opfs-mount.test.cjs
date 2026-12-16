'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const api=require('../../assets/js/storage/smp-sqlcipher-wasmfs-opfs-mount.js');

function fixture(overrides={}){
 const scope={};
 const storage={getDirectory:async()=>({})};
 const module={_pfcc_sqlcipher_opfs_mount:()=>0};
 return {scope,storage,module,...overrides};
}

test('requires a dedicated worker context',()=>{
 const f=fixture({scope:{document:{}},storage:{getDirectory:async()=>({})}});
 assert.throws(()=>api.create(f),/dedicated worker/);
});

test('requires OPFS capability and the compiled mount export',()=>{
 assert.throws(()=>api.create({scope:{},storage:{},module:{_pfcc_sqlcipher_opfs_mount:()=>0}}),/OPFS getDirectory API is required/);
 assert.throws(()=>api.create({scope:{},storage:{getDirectory(){}},module:{}}),/mount export/);
});

test('mounts once and returns a stable mount descriptor',()=>{
 let calls=0;
 const f=fixture({module:{_pfcc_sqlcipher_opfs_mount(){calls++;return 0;}}});
 const mount=api.create(f);
 const first=mount.mount();
 const second=mount.mount();
 assert.equal(first.status,'mounted');
 assert.equal(first.mountPath,'/pfcc-simplex');
 assert.equal(second,first);
 assert.equal(calls,1);
 assert.equal(mount.getStatus(),'mounted');
});

test('fails closed when the C mount bridge returns an error',()=>{
 const mount=api.create(fixture({module:{_pfcc_sqlcipher_opfs_mount:()=>-3}}));
 assert.throws(()=>mount.mount(),/non-zero result/);
 assert.equal(mount.getStatus(),'failed');
 assert.throws(()=>mount.mount(),/already in progress or has failed/);
});

test('fails closed when the C mount bridge throws',()=>{
 const mount=api.create(fixture({module:{_pfcc_sqlcipher_opfs_mount(){throw new Error('OPFS unavailable');}}}));
 assert.throws(()=>mount.mount(),/OPFS unavailable/);
 assert.equal(mount.getStatus(),'failed');
});

test('does not invoke getter-backed module exports',()=>{
 let invoked=false;
 const module={};
 Object.defineProperty(module,'_pfcc_sqlcipher_opfs_mount',{get(){invoked=true;return ()=>0;}});
 assert.throws(()=>api.create(fixture({module})),/own data property/);
 assert.equal(invoked,false);
});

test('requires a callable mount export',()=>{
 assert.throws(()=>api.create(fixture({module:{_pfcc_sqlcipher_opfs_mount:7}})),/must be callable/);
});

test('accepts inherited native OPFS data methods and rejects accessor overrides',()=>{
 class Storage { async getDirectory(){return {};} }
 const storage=new Storage();
 const mount=api.create({scope:{},storage,module:{_pfcc_sqlcipher_opfs_mount:()=>0}});
 assert.equal(mount.mount().status,'mounted');
 class AccessorStorage {}
 let invoked=false;
 Object.defineProperty(AccessorStorage.prototype,'getDirectory',{get(){invoked=true;return async()=>({});}});
 assert.throws(()=>api.create({scope:{},storage:new AccessorStorage(),module:{_pfcc_sqlcipher_opfs_mount:()=>0}}),/data method/);
 assert.equal(invoked,false);
});
