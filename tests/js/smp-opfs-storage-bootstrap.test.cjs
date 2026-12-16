'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Bootstrap = require('../../assets/js/storage/smp-opfs-storage-bootstrap.js');
function harness(options) {
  const events = [];
  let failPrepare = false;
  let pendingPrepare;
  const provision = {
    async provision(id) {
      events.push('provision:' + id);
      return { databaseId: id, filenames: ['pfcc-' + id + '.sqlite', 'pfcc-' + id + '.sqlite-wal'], created: [], existing: [] };
    },
    close() { events.push('provision-close'); }
  };
  const store = {
    async prepare(names) {
      events.push('prepare:' + names.length);
      if (pendingPrepare) await pendingPrepare;
      if (failPrepare) throw new Error('prepare failed');
    },
    file(name) { return { name }; },
    close() { events.push('store-close'); }
  };
  const registry = {
    register(names) { events.push('register:' + names.length); },
    seal() { events.push('seal'); },
    open(path, flags) { events.push('open:' + path); return { result: 0 }; },
    access() { return true; },
    fullPathname(path) { return '/pfcc-simplex/' + path; },
    close() { events.push('registry-close'); }
  };
  const api = {
    provisioningApi: { create() { return provision; } },
    storeApi: { create() { return store; } },
    registryApi: { create() { return registry; } }
  };
  const instance = Bootstrap.create(Object.assign({}, api, options || {}));
  return { instance, events, setFailPrepare(v) { failPrepare = v; }, setPending(p) { pendingPrepare = p; } };
}
test('initializes components in strict provision-prepare-register-seal order', async () => {
  const h = harness();
  const result = await h.instance.initialize('creator01');
  assert.equal(result.databaseId, 'creator01');
  assert.deepEqual(h.events.slice(0, 4), ['provision:creator01', 'prepare:2', 'register:2', 'seal']);
  assert.equal(h.instance.status(), 'ready');
  assert.equal(h.instance.fullPathname('pfcc-creator01.sqlite'), '/pfcc-simplex/pfcc-creator01.sqlite');
  assert.equal(h.instance.open('pfcc-creator01.sqlite', 2).result, 0);
});
test('rejects concurrent or repeated initialization attempts', async () => {
  const h = harness();
  const first = h.instance.initialize('one');
  await assert.rejects(h.instance.initialize('two'), /already in progress/);
  await first;
  await assert.rejects(h.instance.initialize('three'), /already initialized/);
});
test('fails closed and closes partially initialized resources on prepare failure', async () => {
  const h = harness(); h.setFailPrepare(true);
  await assert.rejects(h.instance.initialize('broken'), /prepare failed/);
  assert.equal(h.instance.status(), 'failed');
  assert.ok(h.events.includes('store-close'));
  assert.throws(() => h.instance.open('db', 2), /not ready/);
});
test('close during asynchronous prepare prevents registry activation', async () => {
  const h = harness();
  let release;
  h.setPending(new Promise(resolve => { release = resolve; }));
  const initializing = h.instance.initialize('race');
  await Promise.resolve();
  const closing = h.instance.close();
  release();
  await assert.rejects(initializing, /closed during file preparation/);
  await closing;
  assert.equal(h.instance.status(), 'closed');
  assert.ok(!h.events.includes('seal'));
});
test('close is idempotent and blocks future initialization', async () => {
  const h = harness();
  const a = h.instance.close(); const b = h.instance.close();
  assert.equal(a, b);
  await a;
  await assert.rejects(h.instance.initialize('after'), /cannot initialize/);
});
