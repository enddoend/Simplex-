# SimpleX WASM artifact integrity gate

## Purpose

`PFCCSimplexWasmArtifactGate.verify()` is a fail-closed admission primitive
for a future locally executed SimpleX Agent WebAssembly artifact. It is not
an Agent loader, it does not instantiate a module, and it does not establish
that an artifact is interoperable or safe to use as a SimpleX implementation.

## Verification sequence

The caller must supply:

- The manifest obtained from the release channel.
- The exact artifact bytes as a `Uint8Array`.
- The immutable upstream SimpleXMQ commit expected by the application.
- A trusted asynchronous signature verifier.
- Browser Web Crypto.

The verifier enforces own data properties (no accessor execution), the
`simplex-agent` protocol family, `wasm32-wasi` format, a 40–64 character
hexadecimal source revision equal to the caller's pinned revision, a bounded
build identifier, a SHA-256 digest, and a non-empty binary signature.

The signature callback receives a canonical five-field payload and a copy of
the signature bytes. It must verify that payload with a public key pinned in
trusted application code and return the literal boolean `true`. Do not load
a public key, verifier, or trust root from the manifest, WordPress REST API,
or the artifact itself. The gate intentionally does not ship a trust root:
release-key generation, rotation, revocation and embedding remain separate
release-engineering work.

After signature verification, the gate checks the WebAssembly magic header,
uses `WebAssembly.validate()` to reject structurally invalid modules, and
compares the SHA-256 digest of the exact bytes with the signed manifest value.
It returns a defensive byte copy and immutable metadata only after all checks
pass.

The manifest's `signature` property must already be decoded into a
`Uint8Array` by the caller. JSON transport encoding/decoding is deliberately
kept outside this security primitive.

## Security limitations

- This is artifact admission, not a full software supply-chain attestation.
- The signature verifier and its pinned public key are security-critical and
  are not yet implemented or bundled by this project.
- The gate does not check reproducible-build provenance, dependency SBOM,
  upstream licensing, runtime capabilities, or browser/WASI host imports.
- A valid signature and digest do not prove that the WASM binary implements
  the SimpleX Agent correctly or securely.
- The gate does not instantiate or execute the module, connect to SMP relays,
  access IndexedDB, or expose an Agent adapter.
- Do not register an adapter or enable chat based only on this gate. A later
  integration must bind the verified artifact bytes, verified source/build
  identity, instantiated module, and exact callable FFI surface into one
  lifecycle, then pass upstream protocol and official-client interoperability
  tests.

## Tests

The focused Node test suite covers successful verification, invalid
signatures, digest mismatch, source revision mismatch, invalid WASM,
accessor-backed manifest fields, missing trust dependencies, and invalid
manifest structure.
