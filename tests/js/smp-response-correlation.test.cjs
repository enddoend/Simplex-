const test = require('node:test');
const assert = require('node:assert/strict');
const ledgerApi = require('../../assets/js/protocol/smp-response-correlation.js');

const id = (n) => new Uint8Array(24).fill(n);
const bytes = (text) => new TextEncoder().encode(text);

test('registers a request and resolves exactly one matching response', () => {
  const ledger = ledgerApi.create();
  ledger.register({ correlationId: id(1), expectedTags: ['OK'], entityId: bytes('queue') });
  assert.equal(ledger.size(), 1);
  const match = ledger.resolve({ correlationId: id(1), tag: 'OK', entityId: bytes('queue') });
  assert.equal(match.kind, 'response');
  assert.equal(match.matched, true);
  assert.equal(ledger.size(), 0);
  assert.equal(ledger.resolve({ correlationId: id(1), tag: 'OK', entityId: bytes('queue') }).kind, 'unmatched');
});

test('does not consume pending request for wrong response tag or entity', () => {
  const ledger = ledgerApi.create();
  ledger.register({ correlationId: id(2), expectedTags: ['MSG'], entityId: bytes('queue-a') });
  assert.throws(() => ledger.resolve({ correlationId: id(2), tag: 'OK', entityId: bytes('queue-a') }), /tag does not match/);
  assert.throws(() => ledger.resolve({ correlationId: id(2), tag: 'MSG', entityId: bytes('queue-b') }), /entity ID does not match/);
  assert.equal(ledger.has(id(2)), true);
  assert.equal(ledger.size(), 1);
});

test('treats empty correlation IDs as notifications and unknown IDs as unmatched', () => {
  const ledger = ledgerApi.create();
  assert.equal(ledger.resolve({ correlationId: new Uint8Array(0), tag: 'MSG', entityId: bytes('queue') }).kind, 'notification');
  assert.equal(ledger.resolve({ correlationId: id(3), tag: 'PONG', entityId: new Uint8Array(0) }).kind, 'unmatched');
});

test('enforces unique IDs, bounded pending requests and valid response tags', () => {
  const ledger = ledgerApi.create({ maxPending: 1 });
  ledger.register({ correlationId: id(4), expectedTags: ['PONG'] });
  assert.throws(() => ledger.register({ correlationId: id(4), expectedTags: ['OK'] }), /already pending/);
  assert.throws(() => ledger.register({ correlationId: id(5), expectedTags: ['OK'] }), /limit reached/);
  assert.throws(() => ledger.register({ correlationId: id(6), expectedTags: ['SEND'] }), /known SMP router tags/);
  assert.throws(() => ledger.resolve({ correlationId: id(4), tag: 'SEND', entityId: new Uint8Array(0) }), /Unknown SMP router response tag/);
});

test('supports cancellation and rejects invalid correlation lengths', () => {
  const ledger = ledgerApi.create();
  ledger.register({ correlationId: id(7), expectedTags: ['OK'] });
  assert.equal(ledger.cancel(id(7)), true);
  assert.equal(ledger.cancel(id(7)), false);
  assert.throws(() => ledger.register({ correlationId: new Uint8Array(23), expectedTags: ['OK'] }), /exactly 24/);
  assert.throws(() => ledger.resolve({ correlationId: new Uint8Array(2), tag: 'OK', entityId: new Uint8Array(0) }), /empty or exactly 24/);
});

test('rejects accessor-backed request metadata without invoking getters', () => {
  const ledger = ledgerApi.create();
  let invoked = false;
  const request = { expectedTags: ['OK'] };
  Object.defineProperty(request, 'correlationId', {
    get() { invoked = true; throw new Error('getter must not run'); }
  });
  assert.throws(() => ledger.register(request), /accessor properties/);
  assert.equal(invoked, false);
});

test('rejects accessor-backed expected tag array entries without invoking getters', () => {
  const ledger = ledgerApi.create();
  let invoked = false;
  const tags = [];
  Object.defineProperty(tags, '0', {
    enumerable: true,
    get() { invoked = true; throw new Error('getter must not run'); }
  });
  tags.length = 1;
  assert.throws(() => ledger.register({ correlationId: id(8), expectedTags: tags }), /own data properties/);
  assert.equal(invoked, false);
});
