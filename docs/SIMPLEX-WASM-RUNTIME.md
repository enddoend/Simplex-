# SimpleX WASM runtime boundary

The runtime starts only after the artifact gate verifies the signed manifest,
pinned source revision and exact SHA-256 digest. It then compiles the verified
bytes, inspects the module import declarations, resolves host functions, and
instantiates only after import validation.

## Explicit host capability allowlist

Runtime construction requires an explicit `allowedImports` array. Each entry
must name an exact WASM module, import name and `function` kind. The compiled
module's imports must match this set exactly: undeclared imports, missing
allowlist entries, duplicate declarations and non-function import kinds are
rejected before the host import resolver runs.

The resolver's result is checked for exact namespace and member sets. Only
own data properties are accepted; accessors are rejected without invocation.
The runtime copies validated function references into fresh null-prototype
objects and freezes those objects before instantiation. Extra properties or
namespaces are rejected rather than silently passed to the module.

This is a capability-minimization boundary, not a sandbox. An allowed host
function can still expose powerful authority; every function in the allowlist
must be narrowly scoped, reviewed and tested. The allowlist must be derived
from the exact reviewed Agent build and must not be expanded dynamically by
untrusted module data.

## Current limitations

Only function imports are currently supported. WASM memory, table, global and
tag imports fail closed until their types, ownership, bounds and lifecycle can
be explicitly constrained. This means a future official Agent/WASI build may
require a separately reviewed ABI adapter and an intentional extension to
this policy.

The runtime does not ship a pinned trust root, production signature verifier,
signed manifest, official SimpleX Agent WASM binary, reviewed FFI ABI or a
working SimpleX Agent. It does not itself create a secure WASM sandbox.
