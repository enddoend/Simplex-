# Browser SimpleX worker client composition

## What this change provides

The WordPress front-end now loads a strict, lazy factory for the dedicated-worker
client. The factory validates the browser security boundary before it creates a
worker client:

- a secure context is mandatory (HTTPS, or loopback HTTP for local development);
- the worker URL must resolve to the same origin as the WordPress page;
- worker URLs containing credentials, query parameters, or fragments are rejected;
- native `Worker`, `MessageChannel`, Web Crypto, the worker client, and the
  MessagePort RPC module must be explicitly supplied;
- constructing the factory does not start a worker; the worker is created only
  when the returned client is unlocked.

The factory uses the existing versioned MessagePort protocol and the existing
worker client shutdown/acknowledgement behavior. It does not introduce a second
RPC format or a direct browser-to-SMP socket.

## Required next integration

The worker client factory is now registered as a WordPress front-end asset, but
the chat UI does not yet instantiate it. The production worker entrypoint and
its dependency bundle must be supplied before wiring it into the vault unlock
flow. The SQLCipher engine has now compiled successfully and passed a real
Chromium dedicated-worker + OPFS encryption fixture (database create/close,
plaintext-marker absence, wrong-key rejection, correct-key reopen and cleanup).
That proves the SQLCipher engine/VFS fixture, not yet the complete persistent
vault + message-repository worker flow. The official SimpleX Agent browser/WASM
runtime is still not available as a built artifact.

Do not point the factory at a placeholder worker, fake Agent, fixture runtime,
or direct SMP WebSocket implementation. Do not enable live messaging based on
the client factory tests.

## Verification

`tests/js/smp-simplex-worker-client-factory.test.cjs` covers lazy construction,
same-origin enforcement, secure-context requirements, loopback development,
URL credential/query/fragment rejection, and required runtime primitives.
The standard JavaScript CI glob includes this test automatically.
