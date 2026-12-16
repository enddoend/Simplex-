const test = require('node:test');
const assert = require('node:assert/strict');
const { patch, sentinel } = require('../../tools/patch-sqlcipher-opfs-sahpool-shutdown.cjs');

const source = [
  '/* pinned SQLCipher 4.22 source fixture */',
  'x'.repeat(1200),
  '  class OpfsSAHPoolUtil {',
  '    #p;',
  '    constructor(pool){ this.#p = pool; }',
  '    async removeVfs(){ return this.#p.removeVfs() }',
  '    pauseVfs(){ this.#p.pauseVfs(); return this; }',
  '    async unpauseVfs(){ return this.#p.unpauseVfs().then(()=>this); }',
  '  }'
].join('\n');

test('exposes a non-destructive shutdown through upstream pauseVfs()', () => {
  const result = patch(source);
  assert.ok(result.includes(sentinel));
  assert.match(result, /shutdown\(\)\{ this\.\#p\.pauseVfs\(\); if\(!this\.\#p\.isPaused\(\)\) throw new Error\("SQLCipher SAH Pool did not enter the paused state\."\); return true \}/);
  assert.match(result, /async removeVfs\(\)\{ return this\.#p\.removeVfs\(\) \}/);
  assert.equal(result.includes('removeEntry(OPAQUE_DIR_NAME'), false);
});

test('is idempotent when the patch has already been applied', () => {
  const once = patch(source);
  assert.equal(patch(once), once);
});

test('fails closed when the pinned upstream source layout changes', () => {
  assert.throws(() => patch('unrecognized source '.repeat(100)), /anchor mismatch/);
});

test('shutdown verifies that upstream pauseVfs actually left the pool paused', () => {
  const result = patch(source);
  assert.match(result, /this\\.#p\\.pauseVfs\\(\\); if\\(!this\\.#p\\.isPaused\\(\\)\\)/);
});
