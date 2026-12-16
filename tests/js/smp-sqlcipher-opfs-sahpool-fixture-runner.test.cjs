const test = require('node:test');
const assert = require('node:assert/strict');
const runner = require('../../assets/js/storage/smp-sqlcipher-opfs-sahpool-fixture-runner.js');

function setup(options = {}) {
  const state = { closed: false, verifierCalled: false, adapterOptions: null };
  const scope = { crypto: {} };
  const adapterApi = {
    contract: 'pfcc-sqlcipher-opfs-sahpool-adapter-v1',
    create(adapterOptions) {
      state.adapterOptions = adapterOptions;
      return Object.freeze({
        async createDatabase() {},
        async openDatabase() {},
        async readPersistedFiles() { return [new Uint8Array(4096)]; },
        async cleanup() {},
        async close() {
          state.closed = true;
          if (options.closeFails) throw new Error('shutdown failure');
        }
      });
    }
  };
  const verifierApi = {
    contract: 'pfcc-sqlcipher-encrypted-fixture-verifier-v1',
    async run(args) {
      state.verifierCalled = true;
      assert.equal(args.scope, scope);
      assert.equal(typeof args.createDatabase, 'function');
      if (options.verifyFails) throw new Error('verification failure');
      return {
        status: 'fixture-verified',
        assurance: 'runtime-fixture-observed-not-production-attested',
        wrongKeyRejected: true,
        correctKeyAccepted: true,
        plaintextMarkerAbsent: true,
        allDatabaseHandlesClosed: true,
        cleanupCompleted: true
      };
    }
  };
  return {
    state,
    scope,
    args: {
      scope,
      sqlite3: {},
      lockProvider: {},
      adapterApi,
      verifierApi,
      admissionApi: { contract: 'pfcc-sqlcipher-sahpool-admission-v1' },
      secureContext: true
    }
  };
}

test('composes the verifier and always shuts down the SAH Pool adapter', async () => {
  const env = setup();
  const result = await runner.run(env.args);
  assert.equal(env.state.verifierCalled, true);
  assert.equal(env.state.closed, true);
  assert.equal(env.state.adapterOptions.admissionApi.contract, 'pfcc-sqlcipher-sahpool-admission-v1');
  assert.equal(env.state.adapterOptions.secureContext, true);
  assert.equal(result.vfsShutdownCompleted, true);
  assert.equal(result.productionReady, false);
});

test('shuts down the adapter after fixture verification fails', async () => {
  const env = setup({ verifyFails: true });
  await assert.rejects(runner.run(env.args), /fixture verification failed/);
  assert.equal(env.state.closed, true);
});

test('fails closed when non-destructive VFS shutdown cannot be confirmed', async () => {
  const env = setup({ closeFails: true });
  await assert.rejects(runner.run(env.args), /non-destructive shutdown/);
  assert.equal(env.state.closed, true);
});

test('rejects a window context before creating the adapter', async () => {
  const env = setup();
  env.args.scope.document = {};
  await assert.rejects(runner.run(env.args), /dedicated worker/);
  assert.equal(env.state.verifierCalled, false);
});
