(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PFCCSimplexWasmRuntime = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function plainObject(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      throw new TypeError(label + ' must be a plain object.');
    }
    return value;
  }

  function ownData(value, key, label) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(label + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function create(options) {
    if (!options || typeof options !== 'object' ||
        !options.artifactGate || typeof options.artifactGate.verify !== 'function' ||
        !options.webAssembly || typeof options.webAssembly.compile !== 'function' ||
        typeof options.resolveImports !== 'function' || !Array.isArray(options.allowedImports)) {
      throw new TypeError('A verified artifact gate, WebAssembly implementation and import resolver are required.');
    }


    const policyDescriptors = Object.getOwnPropertyDescriptors(options.allowedImports);
    if (Reflect.ownKeys(options.allowedImports).some((key) =>
      key !== 'length' && !(typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < options.allowedImports.length)
    )) {
      throw new TypeError('WASM import policy array cannot contain extra properties.');
    }
    const allowedImports = [];
    for (let index = 0; index < options.allowedImports.length; index += 1) {
      const entryDescriptor = policyDescriptors[String(index)];
      if (!entryDescriptor || !Object.prototype.hasOwnProperty.call(entryDescriptor, 'value')) {
        throw new TypeError('WASM import policy entries must be own data properties.');
      }
      const item = entryDescriptor.value;
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)) {
        throw new TypeError('WASM import policy entries must be plain objects.');
      }
      const module = ownData(item, 'module', 'WASM policy module');
      const name = ownData(item, 'name', 'WASM policy name');
      const kind = ownData(item, 'kind', 'WASM policy kind');
      if (Reflect.ownKeys(item).length !== 3 ||
          typeof module !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(module) ||
          typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
          kind !== 'function') {
        throw new TypeError('WASM import policy entries must explicitly allow function imports by module and name.');
      }
      allowedImports.push(Object.freeze({ module, name, kind }));
    }
    const allowedKeys = new Set();
    allowedImports.forEach((item) => {
      const key = item.module + String.fromCharCode(0) + item.name;
      if (allowedKeys.has(key)) throw new TypeError('WASM import policy contains duplicate entries.');
      allowedKeys.add(key);
    });

    let state = 'empty';
    let instance = null;
    let metadata = null;
    let startPromise = null;

    async function start(verificationOptions, requiredExports) {
      if (state !== 'empty') throw new Error('SimpleX WASM runtime is not empty.');
      if (!Array.isArray(requiredExports) || requiredExports.length === 0 ||
          requiredExports.some((name) => typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) ||
          new Set(requiredExports).size !== requiredExports.length) {
        throw new TypeError('A unique non-empty list of required WASM exports is required.');
      }

      state = 'verifying';
      startPromise = (async function () {
        // No compilation, import resolution, or instantiation occurs until the
        // signature, pinned source and exact artifact digest have been checked.
        const verified = await options.artifactGate.verify(verificationOptions);
        state = 'compiling';
        const module = await options.webAssembly.compile(verified.bytes);
        const declaredImports = options.webAssembly.Module.imports(module);
        if (!Array.isArray(declaredImports)) throw new TypeError('Unable to inspect WASM imports.');
        const declaredKeys = new Set();
        declaredImports.forEach((item) => {
          if (!item || typeof item.module !== 'string' || typeof item.name !== 'string' ||
              item.kind !== 'function') {
            throw new TypeError('WASM module declares an unsupported import kind.');
          }
          const key = item.module + String.fromCharCode(0) + item.name;
          if (declaredKeys.has(key)) throw new TypeError('WASM module declares a duplicate import.');
          declaredKeys.add(key);
          if (!allowedKeys.has(key)) throw new TypeError('WASM import is not present in the explicit host capability allowlist: ' + item.module + '.' + item.name);
        });
        if (declaredKeys.size !== allowedKeys.size) {
          throw new TypeError('WASM import policy does not exactly match the module import declarations.');
        }

        state = 'resolving-imports';
        const imports = await options.resolveImports(Object.freeze({
          metadata: Object.freeze({
            protocolFamily: verified.protocolFamily,
            sourceRevision: verified.sourceRevision,
            buildId: verified.buildId,
            format: verified.format,
            artifactSha256: verified.artifactSha256
          }),
          imports: Object.freeze(declaredImports.map((item) => Object.freeze({
            module: item.module,
            name: item.name,
            kind: item.kind
          })))
        }));
        plainObject(imports, 'WASM imports');
        const safeImports = Object.create(null);
        const expectedModules = new Set(declaredImports.map((item) => item.module));
        const suppliedModules = Reflect.ownKeys(imports);
        if (suppliedModules.some((key) => typeof key !== 'string') ||
            suppliedModules.length !== expectedModules.size ||
            suppliedModules.some((key) => !expectedModules.has(key))) {
          throw new TypeError('WASM import resolver supplied undeclared or missing namespaces.');
        }

        declaredImports.forEach((item) => {
          const namespace = ownData(imports, item.module, 'WASM import namespace');
          plainObject(namespace, 'WASM import namespace ' + item.module);
          if (!Object.prototype.hasOwnProperty.call(safeImports, item.module)) {
            safeImports[item.module] = Object.create(null);
          }
          const namespaceNames = Reflect.ownKeys(namespace);
          const expectedNames = declaredImports.filter((entry) => entry.module === item.module).map((entry) => entry.name);
          if (namespaceNames.some((key) => typeof key !== 'string') ||
              namespaceNames.length !== expectedNames.length ||
              namespaceNames.some((key) => !expectedNames.includes(key))) {
            throw new TypeError('WASM import resolver supplied undeclared or missing members for namespace ' + item.module + '.');
          }
          const value = ownData(namespace, item.name, 'WASM import ' + item.module + '.' + item.name);
          if (typeof value !== 'function') {
            throw new TypeError('WASM function import ' + item.module + '.' + item.name + ' must be callable.');
          }
          safeImports[item.module][item.name] = value;
        });
        Object.keys(safeImports).forEach((name) => Object.freeze(safeImports[name]));
        Object.freeze(safeImports);

        state = 'instantiating';
        const result = await options.webAssembly.instantiate(module, safeImports);
        const candidate = result && result.instance ? result.instance : result;
        if (!candidate || !candidate.exports || typeof candidate.exports !== 'object') {
          throw new TypeError('WASM instantiation did not return an instance with exports.');
        }
        requiredExports.forEach((name) => {
          const descriptor = Object.getOwnPropertyDescriptor(candidate.exports, name);
          if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Required WASM export is missing or is not an own data property: ' + name);
          }
          if (typeof descriptor.value !== 'function') {
            throw new TypeError('Required WASM export must be a function: ' + name);
          }
        });

        instance = candidate;
        metadata = Object.freeze({
          protocolFamily: verified.protocolFamily,
          sourceRevision: verified.sourceRevision,
          buildId: verified.buildId,
          format: verified.format,
          artifactSha256: verified.artifactSha256
        });
        state = 'ready';
        return Object.freeze({ instance, metadata });
      })().catch((error) => {
        instance = null;
        metadata = null;
        state = 'faulted';
        throw error;
      }).finally(() => {
        startPromise = null;
      });
      return startPromise;
    }

    async function reset() {
      if (state === 'verifying' || state === 'compiling' || state === 'resolving-imports' || state === 'instantiating') {
        if (startPromise) await startPromise.catch(() => {});
      }
      instance = null;
      metadata = null;
      state = 'empty';
      return true;
    }

    return Object.freeze({
      start,
      reset,
      getState: () => state,
      getInstance: () => state === 'ready' ? instance : null,
      getMetadata: () => metadata
    });
  }

  return Object.freeze({ create });
});
