const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../../assets/js/ui/thread-view.js');

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.textContent = '';
    this.className = '';
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
}
class FakeDocument {
  createElement(tag) { return new FakeElement(tag, this); }
}
function container() {
  const doc = new FakeDocument();
  return new FakeElement('section', doc);
}
function record(overrides) {
  return {
    messageId: 'abcdefghijklmnop',
    direction: 'inbound',
    ciphertext: new Uint8Array([0, 1, 2]),
    createdAt: 100,
    deliveryState: 'received',
    ...(overrides || {})
  };
}

test('fails closed when no SimpleX decryptor is connected and never displays ciphertext', async () => {
  const root = container();
  const result = await render(root, [record()], null);
  assert.deepEqual(result, { rendered: 0, blocked: true });
  assert.match(root.children[0].textContent, /decryption engine is not connected/);
  assert.equal(root.children[0].textContent.includes('0,1,2'), false);
});

test('renders only decryptor output using textContent, not HTML interpretation', async () => {
  const root = container();
  const payload = '<img src=x onerror=alert(1)>';
  const result = await render(root, [record()], async (ciphertext) => {
    assert.deepEqual([...ciphertext], [0, 1, 2]);
    return payload;
  });
  assert.equal(result.rendered, 1);
  const article = root.children[0];
  assert.equal(article.children[0].textContent, payload);
  assert.equal(article.children[0].children.length, 0);
  assert.equal(article.children[1].textContent, 'Received');
});

test('rejects malformed records and invalid decryptor output', async () => {
  await assert.rejects(render(container(), [record({ ciphertext: 'plaintext' })], async () => 'x'), /record is invalid/);
  await assert.rejects(render(container(), [record()], async () => ({ html: '<b>fake</b>' })), /valid message string/);
});

test('limits presentation to the newest 100 records', async () => {
  const root = container();
  const rows = Array.from({ length: 120 }, (_, index) => record({
    messageId: 'message_id_' + String(index).padStart(4, '0'),
    createdAt: index
  }));
  const result = await render(root, rows, async (_bytes, metadata) => String(metadata.createdAt));
  assert.equal(result.rendered, 100);
  assert.equal(root.children[0].children[0].textContent, '20');
  assert.equal(root.children[99].children[0].textContent, '119');
});

test('does not leave a partially rendered thread when decryption fails mid-batch', async () => {
  const root = container();
  const rows = [record(), record({ messageId: 'qrstuvwxyzABCDEF', createdAt: 200 })];
  let calls = 0;
  await assert.rejects(render(root, rows, async () => {
    calls += 1;
    if (calls === 2) throw new Error('Authentication tag mismatch');
    return 'first message';
  }), /Authentication tag mismatch/);
  assert.equal(root.children.length, 0);
});
