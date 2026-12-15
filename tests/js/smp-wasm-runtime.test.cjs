const test = require('node:test');
const assert = require('node:assert/strict');
const runtimeApi = require('../../assets/js/protocol/smp-wasm-runtime.js');

function setup(overrides = {}) {
  const events = [];
  const fakeInstance = { exports: { simplex_agent_init() {}, simplex_agent_shutdown() {} } };
  const module = {};
  const wasm = {
    Module: { imports: () => [{ module: 'env', name: 'clock', kind: 'function' }] },
    async compile(bytes) { events.push('compile'); assert.equal(bytes[0], 0); return module; },
    async instantiate(compiled, imports) {
      events.push('instantiate');
      assert.equal(compiled, module);
      assert.equal(typeof imports.env.clock, 'function');
      return { module, instance: fakeInstance };
    }
  };
  const artifactGate = {
    async verify() { events.push('verify'); return {
      protocolFamily: 'simplex-agent',
      sourceRevision: 'a'.repeat(40),
      buildId: 'simplex-wasm-0001',
      format: 'wasm32-wasi',
      artifactSha256: 'b'.repeat(64),
      bytes: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])
    }; }
  };
  const runtime = runtimeApi.create({
    artifactGate,
    webAssembly: wasm,
    async resolveImports() { events.push('resolve'); return { env: { clock() { return 0; } } }; },
    ...overrides
  });
  return { runtime, events, fakeInstance };
}

test('verifies artifact before compiling, resolving imports or instantiating WASM', async () => {
  const { runtime, events, fakeInstance } = setup();
  assert.equal(runtime.getInstance(), null);
  const result = await runtime.start({}, ['simplex_agent_init', 'simplex_agent_shutdown']);
  assert.deepEqual(events, ['verify', 'compile', 'resolve', 'instantiate']);
  assert.equal(result.instance, fakeInstance);
  assert.equal(runtime.getState(), 'ready');
  assert.equal(runtime.getMetadata().sourceRevision, 'a'.repeat(40));
});

test('does not compile or instantiate when artifact verification fails', async () => {
  const { runtime, events } = setup({
    artifactGate: { async verify() { events.push('verify'); throw new Error('signature invalid'); } }
  });
  await assert.rejects(runtime.start({}, ['simplex_agent_init']), /signature invalid/);
  assert.deepEqual(events, ['verify']);
  assert.equal(runtime.getInstance(), null);
  assert.equal(runtime.getState(), 'faulted');
});

test('rejects an import resolver that supplies an accessor instead of a data property', async () => {
  const { runtime, events } = setup({
    async resolveImports() {
      events.push('resolve');
      const env = {};
      Object.defineProperty(env, 'clock', { get() { throw new Error('getter executed'); } });
      return { env };
    }
  });
  await assert.rejects(runtime.start({}, ['simplex_agent_init']), /own data property/);
  assert.deepEqual(events, ['verify', 'compile', 'resolve']);
  assert.equal(runtime.getInstance(), null);
});

test('rejects missing required exports and never publishes a partial instance', async () => {
  const { runtime } = setup({
    webAssembly: {
      Module: { imports: () => [] },
      async compile() { return {}; },
      async instantiate() { return { exports: { simplex_agent_init() {} } }; }
    }
  });
  await assert.rejects(runtime.start({}, ['simplex_agent_init', 'simplex_agent_shutdown']), /Required WASM export is missing/);
  assert.equal(runtime.getInstance(), null);
  assert.equal(runtime.getState(), 'faulted');
});

test('requires unique valid export names before starting verification', async () => {
  const { runtime, events } = setup();
  await assert.rejects(runtime.start({}, ['init', 'init']), /unique non-empty list/);
  assert.deepEqual(events, []);
});

test('reset clears a ready instance and metadata', async () => {
  const { runtime } = setup();
  await runtime.start({}, ['simplex_agent_init']);
  assert.equal(await runtime.reset(), true);
  assert.equal(runtime.getState(), 'empty');
  assert.equal(runtime.getInstance(), null);
  assert.equal(runtime.getMetadata(), null);
});

test('rejects callable imports that are not functions', async () => {
  const { runtime, events } = setup({
    async resolveImports() { events.push('resolve'); return { env: { clock: 42 } }; }
  });
  await assert.rejects(runtime.start({}, ['simplex_agent_init']), /must be callable/);
  assert.deepEqual(events, ['verify', 'compile', 'resolve']);
  assert.equal(runtime.getInstance(), null);
});
