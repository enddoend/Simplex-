'use strict';

const fs = require('node:fs');

const UTIL_ANCHOR = '    async removeVfs(){ return this.#p.removeVfs() }';
const UTIL_REPLACEMENT = UTIL_ANCHOR + '\n\n    /* Non-destructive shutdown: pauseVfs() unregisters the VFS and\n       releases SyncAccessHandles while preserving persistent OPFS files. */\n    shutdown(){ this.#p.pauseVfs(); if(!this.#p.isPaused()) throw new Error("SQLCipher SAH Pool did not enter the paused state."); return true }';
const SENTINEL = 'Non-destructive shutdown: pauseVfs() unregisters the VFS';

function replaceExactlyOnce(source, anchor, replacement, label) {
  const first = source.indexOf(anchor);
  if (first < 0 || source.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error('Pinned SQLCipher SAH Pool patch anchor mismatch: ' + label);
  }
  return source.slice(0, first) + replacement + source.slice(first + anchor.length);
}

function patch(source) {
  if (typeof source !== 'string' || source.length < 1000) {
    throw new TypeError('Pinned SQLCipher OPFS SAH Pool source text is required.');
  }
  if (source.includes(SENTINEL)) return source;
  return replaceExactlyOnce(source, UTIL_ANCHOR, UTIL_REPLACEMENT, 'utility shutdown insertion');
}

if (require.main === module) {
  const target = process.argv[2];
  if (!target) {
    process.stderr.write('Usage: node patch-sqlcipher-opfs-sahpool-shutdown.cjs <path-to-sqlite3-vfs-opfs-sahpool.c-pp.js>\n');
    process.exitCode = 2;
  } else {
    const source = fs.readFileSync(target, 'utf8');
    const output = patch(source);
    if (output !== source) fs.writeFileSync(target, output, 'utf8');
    process.stdout.write(output === source ? 'SAH Pool shutdown patch already applied.\n' : 'Applied non-destructive SAH Pool shutdown patch.\n');
  }
}

module.exports = Object.freeze({ patch, sentinel: SENTINEL });
