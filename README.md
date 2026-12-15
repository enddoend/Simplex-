# Simplex WordPress chat — engineering status

This repository contains experimental protocol-boundary tests and adapter scaffolding. It is **not yet a production-ready SimpleX client** and must not be advertised as live end-to-end encrypted messaging.

## Current scope

- Node.js test runner for browser-side JavaScript modules.
- An isolated fixed-size binary envelope for exercising transport adapter behavior.
- A session boundary with command-shape validation, correlation tracking, immutable response batches, and fail-closed handling.

## Critical protocol boundary

`assets/js/protocol/smp-frame-codec.js` implements an internal test envelope marked `SXT1`. It is **not** the SimpleX SMP transport encoding, SMP command authentication, cryptographic handshake, or ratchet implementation. Do not connect it to a real SMP relay. Before live integration, replace this adapter with an implementation verified byte-for-byte against the official SimpleX protocol specifications and interoperable test vectors.

The current session layer validates only the small command subset explicitly covered by unit tests. It does not create signatures, authenticate queues, encrypt messages, manage Double Ratchet state, persist identity keys, or establish relay connections.

## Run tests

Requires Node.js 20 or newer:

```sh
npm test
```

## Next implementation gates

1. Verify the official SimpleX SMP framing and command grammar against upstream specification and vectors.
2. Implement the real cryptographic primitives and authenticated queue lifecycle; do not invent protocol fields.
3. Connect an ordered WSS transport only after the wire codec is interoperable.
4. Add IndexedDB vault storage with versioned migrations and passphrase-derived key wrapping.
5. Add WordPress/Restrict Content Pro authorization on the server, while keeping message plaintext and private keys out of WordPress.
6. Run cross-browser two-party interoperability tests and independent security review before any production claim.
