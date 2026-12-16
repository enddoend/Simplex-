# Dedicated Simplex worker client

The page-side controller in `assets/js/storage/smp-simplex-worker-client.js` pairs with `smp-simplex-worker-bootstrap.js`.

## Page integration

Create a dedicated Worker and provide the native MessageChannel constructor, the narrow RPC module and Web Crypto:

```js
const client = PFCCSimplexWorkerClient.create({
  createWorker: () => new Worker(workerUrl, { type: 'classic' }),
  MessageChannel,
  messagePortModule: PFCCSimplexWorkerMessagePort,
  crypto: globalThis.crypto
});

await client.unlock(passphrase);
await client.append({
  conversationId: 'conversation-id',
  message: {
    id: 'message-id',
    direction: 'outgoing',
    payload: { type: 'text', text: 'Encrypted before persistence' },
    createdAt: new Date().toISOString()
  }
});
```

The caller must create the Worker URL from a same-origin, trusted plugin asset. Do not use a blob worker assembled from untrusted strings or expose the passphrase in logs, telemetry, DOM attributes or persisted state.

## Startup and shutdown

- MessagePort transfer and the worker's `ready` acknowledgement complete before message methods become available.
- The client rejects message operations until unlock completes.
- A bounded startup timeout closes the channel and terminates the Worker.
- `close()` closes the RPC client, sends a lock command and terminates the Worker.
- The RPC interface remains limited to append, appendMany, get, listConversation and remove.

## Security boundary

The passphrase is sent to the dedicated Worker as a JavaScript string for local VaultStore unlock. JavaScript strings cannot be reliably zeroized. The worker bootstrap drops its message/local references as soon as possible. The unlocked VaultStore session, derived key material and SQLCipher runtime are never sent to the page. This client is not a substitute for a real browser integration test or a full SimpleX protocol implementation.
