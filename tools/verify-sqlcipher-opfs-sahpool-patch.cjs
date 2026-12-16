'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { patch, sentinel } = require('./patch-sqlcipher-opfs-sahpool-shutdown.cjs');

function fail(message) {
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}

const target = process.argv[2];
if (!target) {
  fail('Usage: node verify-sqlcipher-opfs-sahpool-patch.cjs <pinned-upstream-source>');
} else {
  const source = fs.readFileSync(path.resolve(target), 'utf8');
  const patched = patch(source);
  if (!patched.includes(sentinel)) {
    fail('Patched SQLCipher source is missing the shutdown sentinel.');
  } else {
    const start = patched.indexOf('    shutdown(){');
    const end = patched.indexOf('\n    }', start);
    if (start < 0 || end < 0) {
      fail('Non-destructive SAH Pool shutdown method was not found.');
    } else {
      const method = patched.slice(start, end);
      const required = [
        'this.#mapS3FileToOFile_.size',
        'capi.sqlite3_vfs_unregister(this.#cVfs.pointer)',
        'this.#cVfs.dispose()',
        'this.releaseAccessHandles()',
        'delete initPromises[this.vfsName]'
      ];
      const missing = required.filter((token) => !method.includes(token));
      if (missing.length) {
        fail('Shutdown method is missing required lifecycle operations: ' + missing.join(', '));
      } else if (method.includes('removeEntry(') || method.includes('recursive: true')) {
        fail('Shutdown method must never delete persistent OPFS entries.');
      } else if (!/return true;/.test(method)) {
        fail('Shutdown method must explicitly confirm successful completion.');
      } else if (!patched.includes('shutdown(){ return this.#p.shutdown() }')) {
        fail('Public SAH Pool utility facade does not expose shutdown().');
      } else {
        process.stdout.write('Pinned SQLCipher source patch verified: exact anchors, safe shutdown, no persistent-file deletion.\n');
      }
    }
  }
}
