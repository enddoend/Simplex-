/* global globalThis */
(function (root, factory) {
	'use strict';
	const api = factory();
	if (typeof module === 'object' && module.exports) {
		module.exports = api;
	}
	if (root) {
		root.PFCCChatProtocol = api;
	}
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	function encodeBase64Url(bytes) {
		const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
		let output = '';
		for (let i = 0; i < bytes.length; i += 3) {
			const a = bytes[i];
			const hasB = i + 1 < bytes.length;
			const hasC = i + 2 < bytes.length;
			const b = hasB ? bytes[i + 1] : 0;
			const c = hasC ? bytes[i + 2] : 0;
			output += alphabet[a >> 2];
			output += alphabet[((a & 3) << 4) | (b >> 4)];
			if (hasB) output += alphabet[((b & 15) << 2) | (c >> 6)];
			if (hasC) output += alphabet[c & 63];
		}
		return output;
	}

	function createMessageId(cryptoProvider) {
		if (!cryptoProvider || typeof cryptoProvider.getRandomValues !== 'function') {
			throw new Error('A cryptographically secure Web Crypto provider is required.');
		}
		const bytes = new Uint8Array(12);
		cryptoProvider.getRandomValues(bytes);
		return encodeBase64Url(bytes);
	}

	/**
	 * Construct a SimpleX Chat Protocol x.msg.new text event.
	 * This is a plaintext schema codec, not encryption or transport.
	 *
	 * @param {string} text Message text.
	 * @param {object} cryptoProvider Web Crypto provider (defaults to globalThis.crypto).
	 * @returns {{event: string, msgId: string, params: object}}
	 */
	function createNewTextMessage(text, cryptoProvider) {
		if (typeof text !== 'string' || text.length === 0) {
			throw new TypeError('Chat Protocol text content must be a non-empty string.');
		}
		const provider = arguments.length > 1 ? cryptoProvider : (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
		return {
			event: 'x.msg.new',
			msgId: createMessageId(provider),
			params: {
				content: {
					type: 'text',
					text: text
				}
			}
		};
	}

	function encodeMessage(message) {
		if (!message || message.event !== 'x.msg.new' || typeof message.msgId !== 'string' ||
			!message.params || !message.params.content || message.params.content.type !== 'text' ||
			typeof message.params.content.text !== 'string' || message.params.content.text.length === 0) {
			throw new TypeError('Invalid x.msg.new text message object.');
		}
		return JSON.stringify(message);
	}

	return Object.freeze({
		createNewTextMessage: createNewTextMessage,
		encodeMessage: encodeMessage
	});
});
