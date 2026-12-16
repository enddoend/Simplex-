'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const Adapter=require('../../assets/js/storage/smp-sqlite-wal-shm-connection.js');
const Regions=require('../../assets/js/storage/smp-sqlite-wal-shm-regions.js');
const Locks=require('../../assets/js/storage/smp-sqlite-wal-shm-locks.js');
const F=Locks.flags,R=Locks.resultCodes;
function setup(){const regions=Regions.create({scope:{}}),locks=Locks.create({scope:{}});return {regions,locks,adapter:Adapter.create({scope:{},regions,locks})};}
test('composes WAL region mapping and slot locking for one worker connection',()=>{const x=setup(),a=x.adapter.open('db'),b=x.adapter.open('db');const view=a.xShmMap(0,4096,true);assert.ok(view instanceof Uint8Array);assert.equal(b.xShmMap(0,4096,false),view);assert.equal(a.xShmLock(0,1,F.LOCK|F.EXCLUSIVE),R.OK);assert.equal(b.xShmLock(0,1,F.LOCK|F.SHARED),R.BUSY);assert.equal(a.xShmBarrier(),R.OK);});
test('unmap and close release both region and lock resources',()=>{const x=setup(),a=x.adapter.open('db'),b=x.adapter.open('db');a.xShmMap(0,4096,true);a.xShmLock(0,1,F.LOCK|F.EXCLUSIVE);assert.equal(a.xClose(),R.OK);assert.equal(a.xClose(),R.OK);assert.equal(b.xShmLock(0,1,F.LOCK|F.SHARED),R.OK);assert.ok(b.xShmMap(0,4096,false) instanceof Uint8Array);assert.equal(x.adapter.stats().connections,1);});
test('rolls back region handle if lock handle creation fails',()=>{const regions=Regions.create({scope:{}});const adapter=Adapter.create({scope:{},regions,locks:{open(){throw new Error('fail');}}});assert.throws(()=>adapter.open('db'),/fail/);assert.equal(regions.stats().handles,0);});
test('rejects window scope and operations after shutdown',()=>{const x=setup();assert.throws(()=>Adapter.create({scope:{document:{}},regions:x.regions,locks:x.locks}),/dedicated worker/);const a=x.adapter.open('db');x.adapter.close();assert.equal(a.xShmLock(0,1,F.LOCK|F.SHARED),R.MISUSE);assert.equal(a.xClose(),R.OK);assert.throws(()=>x.adapter.open('db'),/closed/);});
