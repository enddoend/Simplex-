# SimpleX WASM runtime boundary

`PFCCSimplexWasmRuntime` composes with the artifact integrity gate. It does
not provide the SimpleX Agent itself.

## Startup ordering

1. The caller supplies the manifest, artifact bytes, pinned upstream revision,
   Web Crypto and trusted signature verifier to the artifact gate.
2. The runtime awaits the gate. It does not compile, resolve imports, or
   instantiate before signature, source revision, WASM structure and digest
   checks have succeeded.
3. The runtime compiles the verified byte copy and inspects the module's
   declared imports.
4. A caller-supplied import resolver receives immutable build metadata and a
   copy of the declared import descriptors. The returned import namespaces
   must be plain objects; every requested import must be an own data property.
   Function imports must be functions.
5. Only then is the module instantiated. The caller supplies the expected
   required export names; each must be an own function-valued export before
   the instance becomes visible through `getInstance()`.

A failed startup leaves the runtime faulted and does not publish a partial
instance. The caller must explicitly reset before attempting a new start.
The runtime never guesses an Agent FFI ABI: required export names and host
imports must come from a reviewed, pinned build contract.

## Current limitations

- No official SimpleX Agent WASM binary is bundled or instantiated by the
  WordPress application.
- No production manifest signing key, signature verifier, key rotation or
  revocation process is supplied.
- No WASI/browser host shim, SQLite-to-IndexedDB VFS, WebSocket-to-SMP
  transport, crypto dependency build, or Agent FFI ABI is implemented here.
- Import validation is structural admission, not a sandbox. WASM code still
  runs with the capabilities deliberately granted through imports.
- This module does not create a `PFCCSimplexAgentAdapterContract` adapter.
  A later integration must bind verified metadata and exact FFI exports to
  the adapter registry, then pass upstream protocol tests and interoperability
  with the official SimpleX client and compatible SMP relays.

Do not enable chat or claim production E2EE on the basis of this runtime
boundary alone.
