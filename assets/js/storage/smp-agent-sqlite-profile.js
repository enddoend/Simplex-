(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexAgentSqliteProfile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONTRACT = 'simplex-agent-sqlite-profile-v1';
  const admittedProfiles = new WeakSet();
  const REQUIRED_PRAGMAS = Object.freeze({
    busy_timeout: 100,
    foreign_keys: 1,
    secure_delete: 1,
    auto_vacuum: 1
  });
  const REQUIRED_CAPABILITIES = Object.freeze([
    'synchronousVfs',
    'durableSync',
    'crossContextLocking',
    'crashRecovery',
    'encryptedAtRest',
    'temporaryStorageProtected'
  ]);

  function plain(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      throw new TypeError(label + ' must be a plain object.');
    }
    return value;
  }

  function own(object, key, label) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor) throw new TypeError(label + ' is required.');
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(label + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function string(value, label, pattern) {
    if (typeof value !== 'string' || value.length === 0 || value.length > 256 ||
        (pattern && !pattern.test(value))) {
      throw new TypeError(label + ' is invalid.');
    }
    return value;
  }

  function exactKeys(object, expected, label) {
    const keys = Reflect.ownKeys(object);
    if (keys.length !== expected.length ||
        keys.some((key) => typeof key !== 'string' || !expected.includes(key))) {
      throw new TypeError(label + ' must contain exactly the required fields.');
    }
  }

  function denseArray(value, label) {
    if (!Array.isArray(value)) throw new TypeError(label + ' must be an array.');
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1 ||
        keys.some((key) => key !== 'length' && (!/^(0|[1-9][0-9]*)$/.test(String(key)) || Number(key) >= value.length))) {
      throw new TypeError(label + ' must be a dense array without extra properties.');
    }
    return value;
  }

  function create(profile, expectedUpstreamRevision) {
    plain(profile, 'SQLite runtime profile');
    const contract = own(profile, 'contract', 'SQLite profile contract');
    if (contract !== CONTRACT) throw new TypeError('Unsupported SimpleX SQLite profile contract.');

    const upstreamRevision = string(
      own(profile, 'upstreamRevision', 'SQLite upstream revision'),
      'SQLite upstream revision',
      /^[0-9a-f]{40}$/
    );
    if (typeof expectedUpstreamRevision !== 'string' ||
        !/^[0-9a-f]{40}$/.test(expectedUpstreamRevision) ||
        upstreamRevision !== expectedUpstreamRevision) {
      throw new TypeError('SQLite profile does not match the pinned SimpleX upstream revision.');
    }

    const sourceModule = own(profile, 'sourceModule', 'SQLite source module');
    if (sourceModule !== 'Simplex.Messaging.Agent.Store.SQLite') {
      throw new TypeError('SQLite profile does not identify the expected SimpleX Agent store module.');
    }

    const sqliteVersion = string(own(profile, 'sqliteVersion', 'SQLite version'), 'SQLite version', /^3\.[0-9]{1,3}\.[0-9]{1,3}$/);
    const cipherVersion = string(own(profile, 'cipherVersion', 'SQLCipher version'), 'SQLCipher version');
    const vfsName = string(own(profile, 'vfsName', 'SQLite VFS name'), 'SQLite VFS name', /^[A-Za-z0-9._-]{1,64}$/);

    const pragmas = plain(own(profile, 'pragmas', 'SQLite pragma snapshot'), 'SQLite pragma snapshot');
    exactKeys(pragmas, Object.keys(REQUIRED_PRAGMAS), 'SQLite pragma snapshot');
    const pragmaSnapshot = Object.create(null);
    Object.keys(REQUIRED_PRAGMAS).forEach((name) => {
      const value = own(pragmas, name, 'SQLite pragma ' + name);
      if (value !== REQUIRED_PRAGMAS[name]) {
        throw new TypeError('SQLite pragma does not match the SimpleX Agent requirement: ' + name);
      }
      pragmaSnapshot[name] = value;
    });

    const compileOptions = denseArray(own(profile, 'compileOptions', 'SQLite compile options'), 'SQLite compile options');
    const options = new Set();
    compileOptions.forEach((item) => {
      const option = string(item, 'SQLite compile option');
      if (options.has(option)) throw new TypeError('Duplicate SQLite compile option: ' + option);
      options.add(option);
    });
    if (!options.has('SQLITE_HAS_CODEC')) {
      throw new TypeError('SQLite build does not declare SQLCipher codec support (SQLITE_HAS_CODEC).');
    }

    const functions = denseArray(own(profile, 'customFunctions', 'SQLite custom functions'), 'SQLite custom functions');
    let hasXorMd5 = false;
    const functionNames = new Set();
    functions.forEach((item) => {
      plain(item, 'SQLite custom function descriptor');
      exactKeys(item, ['name', 'arity'], 'SQLite custom function descriptor');
      const name = string(own(item, 'name', 'SQLite custom function name'), 'SQLite custom function name');
      if (functionNames.has(name)) throw new TypeError('Duplicate SQLite custom function: ' + name);
      functionNames.add(name);
      const arity = own(item, 'arity', 'SQLite custom function arity');
      if (!Number.isInteger(arity) || arity < -1 || arity > 127) {
        throw new TypeError('SQLite custom function arity is invalid.');
      }
      if (name === 'simplex_xor_md5_combine' && arity === 2) hasXorMd5 = true;
    });
    if (!hasXorMd5) throw new TypeError('Required SimpleX SQLite function simplex_xor_md5_combine/2 is missing.');

    const capabilities = plain(own(profile, 'capabilities', 'SQLite capability assertions'), 'SQLite capability assertions');
    exactKeys(capabilities, REQUIRED_CAPABILITIES, 'SQLite capability assertions');
    const declared = Object.create(null);
    REQUIRED_CAPABILITIES.forEach((name) => {
      if (own(capabilities, name, 'SQLite capability ' + name) !== true) {
        throw new TypeError('SQLite capability is not affirmatively declared: ' + name);
      }
      declared[name] = true;
    });

    const admitted = Object.freeze({
      contract: CONTRACT,
      upstreamRevision,
      sourceModule,
      sqliteVersion,
      cipherVersion,
      vfsName,
      pragmas: Object.freeze(pragmaSnapshot),
      compileOptions: Object.freeze(Array.from(options)),
      customFunctions: Object.freeze(['simplex_xor_md5_combine/2']),
      declaredCapabilities: Object.freeze(declared),
      assurance: 'runtime-profile-claims-not-independently-verified'
    });
    admittedProfiles.add(admitted);
    return admitted;
  }

  async function verifyRuntime(profile, adapter) {
    plain(profile, 'Validated SQLite runtime profile');
    if (!admittedProfiles.has(profile)) throw new TypeError('SQLite runtime profile was not admitted by this module instance.');
    if (own(profile, 'contract', 'Validated profile contract') !== CONTRACT ||
        own(profile, 'assurance', 'Validated profile assurance') !== 'runtime-profile-claims-not-independently-verified') {
      throw new TypeError('A validated SQLite runtime profile is required.');
    }
    plain(adapter, 'SQLite runtime inspector');
    const inspectDescriptor = Object.getOwnPropertyDescriptor(adapter, 'inspect');
    if (!inspectDescriptor || !Object.prototype.hasOwnProperty.call(inspectDescriptor, 'value') ||
        typeof inspectDescriptor.value !== 'function') {
      throw new TypeError('SQLite runtime inspector must expose an own inspect data method.');
    }
    const inspect = inspectDescriptor.value;
    const pending = inspect.call(adapter);
    if (!(pending instanceof Promise)) {
      throw new TypeError('SQLite runtime inspector must return a native Promise.');
    }
    const observed = plain(await pending, 'SQLite runtime observations');
    const expectedKeys = ['sqliteVersion', 'cipherVersion', 'vfsName', 'pragmas', 'compileOptions', 'customFunctions'];
    exactKeys(observed, expectedKeys, 'SQLite runtime observations');

    const sqliteVersion = string(own(observed, 'sqliteVersion', 'Observed SQLite version'), 'Observed SQLite version', /^3\.[0-9]{1,3}\.[0-9]{1,3}$/);
    const cipherVersion = string(own(observed, 'cipherVersion', 'Observed SQLCipher version'), 'Observed SQLCipher version');
    const vfsName = string(own(observed, 'vfsName', 'Observed SQLite VFS name'), 'Observed SQLite VFS name', /^[A-Za-z0-9._-]{1,64}$/);
    if (sqliteVersion !== own(profile, 'sqliteVersion', 'Profile SQLite version')) {
      throw new TypeError('Live SQLite version does not match the admitted profile.');
    }
    if (cipherVersion !== own(profile, 'cipherVersion', 'Profile SQLCipher version')) {
      throw new TypeError('Live SQLCipher version does not match the admitted profile.');
    }
    if (vfsName !== own(profile, 'vfsName', 'Profile VFS name')) {
      throw new TypeError('Live SQLite VFS does not match the admitted profile.');
    }

    const pragmas = plain(own(observed, 'pragmas', 'Observed SQLite pragmas'), 'Observed SQLite pragmas');
    exactKeys(pragmas, Object.keys(REQUIRED_PRAGMAS), 'Observed SQLite pragmas');
    Object.keys(REQUIRED_PRAGMAS).forEach((name) => {
      if (own(pragmas, name, 'Observed SQLite pragma ' + name) !== REQUIRED_PRAGMAS[name]) {
        throw new TypeError('Live SQLite pragma does not match the SimpleX Agent requirement: ' + name);
      }
    });

    const options = denseArray(own(observed, 'compileOptions', 'Observed SQLite compile options'), 'Observed SQLite compile options');
    const optionSet = new Set();
    options.forEach((item) => {
      const option = string(item, 'Observed SQLite compile option');
      if (optionSet.has(option)) throw new TypeError('Duplicate observed SQLite compile option: ' + option);
      optionSet.add(option);
    });
    if (!optionSet.has('SQLITE_HAS_CODEC')) {
      throw new TypeError('Live SQLite runtime does not report SQLCipher codec support.');
    }

    const functions = denseArray(own(observed, 'customFunctions', 'Observed SQLite custom functions'), 'Observed SQLite custom functions');
    const functionSet = new Set();
    functions.forEach((item) => {
      plain(item, 'Observed SQLite function descriptor');
      exactKeys(item, ['name', 'arity'], 'Observed SQLite function descriptor');
      const name = string(own(item, 'name', 'Observed SQLite function name'), 'Observed SQLite function name');
      const arity = own(item, 'arity', 'Observed SQLite function arity');
      if (!Number.isInteger(arity) || arity < -1 || arity > 127) {
        throw new TypeError('Observed SQLite function arity is invalid.');
      }
      const key = name + '/' + arity;
      if (functionSet.has(key)) throw new TypeError('Duplicate observed SQLite function: ' + key);
      functionSet.add(key);
    });
    if (!functionSet.has('simplex_xor_md5_combine/2')) {
      throw new TypeError('Live SQLite runtime is missing simplex_xor_md5_combine/2.');
    }

    return Object.freeze({
      verified: true,
      upstreamRevision: own(profile, 'upstreamRevision', 'Profile upstream revision'),
      sqliteVersion,
      cipherVersion,
      vfsName,
      pragmas: Object.freeze(Object.assign(Object.create(null), pragmas)),
      compileOptions: Object.freeze(Array.from(optionSet)),
      customFunctions: Object.freeze(Array.from(functionSet)),
      assurance: 'adapter-reported-runtime-observations-not-independent-cryptographic-proof'
    });
  }

  return Object.freeze({
    create,
    verifyRuntime,
    contract: CONTRACT,
    requiredPragmas: REQUIRED_PRAGMAS,
    requiredCapabilities: REQUIRED_CAPABILITIES
  });
});
