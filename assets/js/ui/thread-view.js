(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCThreadView = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_VISIBLE_MESSAGES = 100;
  const DELIVERY_LABELS = Object.freeze({
    queued: 'Queued locally',
    sent: 'Accepted by relay',
    received: 'Received',
    acknowledged: 'Acknowledged',
    failed: 'Not sent'
  });

  function validateRecord(record) {
    if (!record || typeof record !== 'object' ||
        typeof record.messageId !== 'string' ||
        !(record.ciphertext instanceof Uint8Array) ||
        !record.ciphertext.length ||
        !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
        (record.direction !== 'inbound' && record.direction !== 'outbound') ||
        !Object.prototype.hasOwnProperty.call(DELIVERY_LABELS, record.deliveryState)) {
      throw new TypeError('Encrypted thread record is invalid.');
    }
  }

  async function render(container, records, decrypt) {
    if (!container || typeof container.replaceChildren !== 'function' ||
        typeof container.ownerDocument?.createElement !== 'function') {
      throw new TypeError('A valid thread container is required.');
    }
    container.replaceChildren();
    const document = container.ownerDocument;
    if (typeof decrypt !== 'function') {
      const notice = document.createElement('p');
      notice.className = 'pfcc-notice pfcc-notice-error';
      notice.textContent = 'Secure message display is unavailable: the SimpleX decryption engine is not connected.';
      container.append(notice);
      return { rendered: 0, blocked: true };
    }
    if (!Array.isArray(records) || records.length > 500) {
      throw new TypeError('Thread records must be a bounded array.');
    }
    const visible = records.slice(-MAX_VISIBLE_MESSAGES);
    let rendered = 0;
    const staged = [];
    for (const record of visible) {
      validateRecord(record);
      const plaintext = await decrypt(record.ciphertext, Object.freeze({
        messageId: record.messageId,
        direction: record.direction,
        createdAt: record.createdAt
      }));
      if (typeof plaintext !== 'string' || plaintext.length > 65536) {
        throw new Error('The SimpleX decryptor did not return a valid message string.');
      }
      const article = document.createElement('article');
      article.className = record.direction === 'outbound' ? 'pfcc-message pfcc-message-outbound' : 'pfcc-message pfcc-message-inbound';
      const body = document.createElement('p');
      body.className = 'pfcc-message-body';
      body.textContent = plaintext;
      const meta = document.createElement('p');
      meta.className = 'pfcc-message-meta';
      meta.textContent = DELIVERY_LABELS[record.deliveryState];
      article.append(body, meta);
      staged.push(article);
      rendered += 1;
    }
    container.append(...staged);
    return { rendered, blocked: false };
  }

  return Object.freeze({ render, maxVisibleMessages: MAX_VISIBLE_MESSAGES });
});
