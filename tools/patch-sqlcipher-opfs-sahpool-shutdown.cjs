'use strict';

const fs = require('node:fs');

const CLASS_ANCHOR = `      return true;
    }


    //! Documented elsewhere in this file.
    exportFile(name){`;

const CLASS_REPLACEMENT = `      return true;
    }

    /* Releases the OPFS handles and VFS registration without deleting
       the persistent database files. This is intentionally distinct from
       removeVfs(), which recursively deletes the pool directory. */
    shutdown(){
      if(!this.#cVfs.pointer || !this.#dhOpaque) return false;
      if(this.#mapS3FileToOFile_.size){
        toss("Cannot shut down the OPFS SAH Pool while database files remain open.");
      }
      capi.sqlite3_vfs_unregister(this.#cVfs.pointer);
      this.#cVfs.dispose();
      this.releaseAccessHandles();
      delete initPromises[this.vfsName];
      this.#dhOpaque = undefined;
      this.#dhVfsRoot = this.#dhVfsParent = undefined;
      return true;
    }


    //! Documented elsewhere in this file.
    exportFile(name){`;

const UTIL_ANCHOR = '    async removeVfs(){ return this.#p.removeVfs() }';
const UTIL_REPLACEMENT = UTIL_ANCHOR + '\n\n    shutdown(){ return this.#p.shutdown() }';
const SENTINEL = 'Cannot shut down the OPFS SAH Pool while database files remain open.';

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
  let result = replaceExactlyOnce(source, CLASS_ANCHOR, CLASS_REPLACEMENT, 'pool shutdown insertion');
  result = replaceExactlyOnce(result, UTIL_ANCHOR, UTIL_REPLACEMENT, 'utility shutdown insertion');
  return result;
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
