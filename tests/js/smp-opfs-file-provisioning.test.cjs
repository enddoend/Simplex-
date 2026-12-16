'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Provisioning = require('../../assets/js/storage/smp-opfs-file-provisioning.js');
function fakeScope(options) {
  const files = new Set((options && options.files) || []);
  const calls = [];
  const storage = {
    async getDirectory() {
      return { async getFileHandle(name, opts) {
        calls.push([name, opts.create]);
        if (files.has(name)) return { name };
        if (opts.create) { files.add(name); return { name }; }
        const error = new Error('missing'); error.name = 'NotFoundError'; throw error;
      } };
    },
    async estimate() { return options && options.estimate || { quota: 10000000, usage: 1000 }; }
  };
  return { scope: { navigator: { storage } }, files, calls };
}
test('provisions bounded database files and preserves existing files', async () => {
  const fake = fakeScope({ files: ['pfcc-main.sqlite'] });
  const manager = Provisioning.create({ scope: fake.scope });
  const result = await manager.provision('main');
  assert.deepEqual(result.filenames, ['pfcc-main.sqlite','pfcc-main.sqlite-journal','pfcc-main.sqlite-wal','pfcc-main.sqlite-shm']);
  assert.deepEqual(result.existing, ['pfcc-main.sqlite']);
  assert.equal(result.created.length, 3);
  assert.equal(result.destructiveCleanupPerformed, false);
  assert.equal(fake.files.size, 4);
});
test('rejects unsafe identifiers before touching OPFS', async () => {
  const fake = fakeScope(); const manager = Provisioning.create({ scope: fake.scope });
  for (const id of ['../db','a/b','','db.sqlite','a'.repeat(49)]) await assert.rejects(manager.provision(id), /Database ID/);
  assert.equal(fake.calls.length, 0);
});
test('fails closed when estimated quota is below reserve', async () => {
  const fake = fakeScope({ estimate: { quota: 1000, usage: 900 } });
  const manager = Provisioning.create({ scope: fake.scope, minimumFreeBytes: 500 });
  await assert.rejects(manager.provision('low-space'), /Insufficient estimated OPFS quota/);
  assert.equal(fake.calls.length, 0);
});
test('reports partial creation without destructive rollback', async () => {
  const files = new Set(); let n = 0;
  const scope = { navigator: { storage: { async getDirectory() {
    return { async getFileHandle(name, opts) {
      if (files.has(name)) return { name };
      if (!opts.create) { const e = new Error('missing'); e.name = 'NotFoundError'; throw e; }
      if (++n === 3) throw new Error('quota');
      files.add(name); return { name };
    } };
  } } } };
  const manager = Provisioning.create({ scope });
  await assert.rejects(manager.provision('partial'), (error) => {
    assert.match(error.message, /existing files were preserved/);
    assert.equal(error.createdFiles.length, 2);
    assert.equal(error.remainingFiles.length, 2);
    return true;
  });
  assert.equal(files.size, 2);
});
test('provisioning session is single-use and closable', async () => {
  const fake = fakeScope(); const manager = Provisioning.create({ scope: fake.scope });
  await manager.provision('once');
  await assert.rejects(manager.provision('twice'), /already completed/);
  manager.close();
  await assert.rejects(manager.provision('after-close'), /closed/);
});
