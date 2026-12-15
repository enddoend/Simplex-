const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-handshake-coordinator.js');

function setup(options) {
  const events = [];
  let closes = 0;
  let verified = false;
  const evidence = Object.freeze({ token: 'verified' });
  const session = {
    beginConnect() { events.push('connecting'); },
    transportOpened() { events.push('transport_open'); },
    beginHandshake() { events.push('handshaking'); },
    authenticate(value) {
      if (value !== evidence) throw new Error('invalid evidence');
      events.push('authenticated');
    },
    fail(error) { events.push('failed:' + error.message); },
    beginClose() { events.push('closing'); },
    finishClose() { events.push('closed'); }
  };
  const trustGate = {
    async verify(input) { events.push('verify'); verified = true; return options?.evidence || evidence; },
    isEvidence(value) { return value === evidence && verified; }
  };
  const coordinator = create({
    session,
    trustGate,
    async openTransport() { events.push('open'); if (options?.openError) throw new Error('open failed'); },
    async exchangeHandshake() { events.push('exchange'); if (options?.handshakeError) throw new Error('handshake failed'); return { transcript: 'opaque' }; },
    async closeTransport() { closes += 1; events.push('transport_closed'); }
  });
  return { coordinator, events, get closes() { return closes; } };
}

test('runs transport, handshake and trust verification in strict order', async () => {
  const ctx = setup();
  const result = await ctx.coordinator.connect();
  assert.equal(result.authenticated, true);
  assert.deepEqual(ctx.events, ['connecting', 'open', 'transport_open', 'handshaking', 'exchange', 'verify', 'authenticated']);
});

test('fails closed and closes transport when handshake fails', async () => {
  const ctx = setup({ handshakeError: true });
  await assert.rejects(ctx.coordinator.connect(), /handshake failed/);
  assert.equal(ctx.events.includes('authenticated'), false);
  assert.equal(ctx.closes, 1);
});

test('fails closed when trust gate returns invalid evidence', async () => {
  const ctx = setup({ evidence: Object.freeze({ forged: true }) });
  await assert.rejects(ctx.coordinator.connect(), /invalid authentication evidence/);
  assert.equal(ctx.events.some((event) => event === 'authenticated'), false);
  assert.equal(ctx.closes, 1);
});

test('rejects overlapping handshakes and supports explicit close', async () => {
  let releaseOpen;
  const events = [];
  const evidence = Object.freeze({ token: 'verified' });
  const session = {
    beginConnect() { events.push('connecting'); },
    transportOpened() { events.push('transport_open'); },
    beginHandshake() { events.push('handshaking'); },
    authenticate(value) { if (value !== evidence) throw new Error('invalid evidence'); events.push('authenticated'); },
    fail(error) { events.push('failed:' + error.message); },
    beginClose() { events.push('closing'); },
    finishClose() { events.push('closed'); }
  };
  const coordinator = create({
    session,
    trustGate: { async verify() { return evidence; }, isEvidence(value) { return value === evidence; } },
    openTransport() { return new Promise((resolve) => { releaseOpen = resolve; }); },
    async exchangeHandshake() { return { transcript: 'opaque' }; },
    async closeTransport() { events.push('transport_closed'); }
  });
  const pending = coordinator.connect();
  assert.equal(coordinator.isConnecting, true);
  await assert.rejects(coordinator.connect(), /already in progress/);
  releaseOpen();
  await pending;
  await coordinator.close('test');
  assert.equal(events.includes('closed'), true);
});
