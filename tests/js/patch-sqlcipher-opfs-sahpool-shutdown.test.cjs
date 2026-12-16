const test = require('node:test');
const assert = require('node:assert/strict');
const { patch, sentinel } = require('../../tools/patch-sqlcipher-opfs-sahpool-shutdown.cjs');

const source = [
  '/* pinned source fixture */',
  'x'.repeat(1200),
  '      return true;',
  '    }',
  '',
  '',
  '    //! Documented elsewhere in this file.',
  '    exportFile(name){',
  '      return name;',
  '    }',
  '    async removeVfs(){ return this.#p.removeVfs() }',
  '  }'
].join('\n');

test('adds a non-destructive shutdown which refuses to close live database files', () => {
  const result = patch(source);
  assert.ok(result.includes(sentinel));
  assert.match(result, /shutdown\(\)\{[\s\S]*releaseAccessHandles\(\);[\s\S]*return true;/);
  assert.match(result, /shutdown\(\)\{ return this\.#p\.shutdown\(\) \}/);
  assert.equal(result.includes('removeEntry(OPAQUE_DIR_NAME'), false);
});

test('is idempotent when the patch has already been applied', () => {
  const once = patch(source);
  assert.equal(patch(once), once);
});

test('fails closed when the pinned upstream source layout changes', () => {
  assert.throws(() => patch('unrecognized source '.repeat(100)), /anchor mismatch/);
});
