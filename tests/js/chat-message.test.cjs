const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../../assets/js/protocol/chat-message.js');

test('creates a schema-shaped x.msg.new text event', () => {
	const message = protocol.createNewTextMessage('hello');
	assert.equal(message.event, 'x.msg.new');
	assert.match(message.msgId, /^[A-Za-z0-9_-]{16}$/);
	assert.deepEqual(message.params, { content: { type: 'text', text: 'hello' } });
	assert.equal(Buffer.from(message.msgId.replace(/-/g, '+').replace(/_/g, '/') + '==', 'base64').length, 12);
});

test('preserves message text and serializes compact JSON', () => {
	const message = protocol.createNewTextMessage('  hello\nworld  ');
	const encoded = protocol.encodeMessage(message);
	assert.equal(encoded, JSON.stringify(message));
	assert.equal(JSON.parse(encoded).params.content.text, '  hello\nworld  ');
	assert.equal(encoded.includes(': '), false);
});

test('rejects empty or non-string text', () => {
	assert.throws(() => protocol.createNewTextMessage(''), TypeError);
	assert.throws(() => protocol.createNewTextMessage(null), TypeError);
});

test('rejects a missing cryptographic random provider', () => {
	assert.throws(() => protocol.createNewTextMessage('hello', null), /Web Crypto/);
});

test('rejects malformed message objects before encoding', () => {
	assert.throws(() => protocol.encodeMessage({ event: 'x.msg.new' }), TypeError);
});
