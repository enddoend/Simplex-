(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexSqliteVfsAdmission = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONTRACT = 'simplex-sqlite-vfs-v1';
  const VFS_METHODS = Object.freeze([
    'open', 'delete', 'access', 'fullPathname'
  ]);
  const FILE_METHODS = Object.freeze([
    'close', 'read', 'write', 'truncate', 'sync', 'fileSize',
    'lock', 'unlock', 'checkReservedLock', 'fileControl',
    'sectorSize', 'deviceCharacteristics'
  ]);
  const REQUIRED_GUARANTEES = Object.freeze([
    'synchronousCalls', 'durableSync', 'crossContextLocking',
    'crashRecovery', 'encryptedAtRest', 'noPlaintextTempFiles'
  ]);

  function ownValue(object, key, label) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor) throw new TypeError(label + ' is required.');
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(label + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function plainObject(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      throw new TypeError(label + ' must be a plain object.');
    }
    return value;
  }

  function create(adapter) {
    plainObject(adapter, 'SQLite VFS adapter');
    const contract = ownValue(adapter, 'contract', 'SQLite VFS contract');
    if (contract !== CONTRACT) throw new TypeError('Unsupported SQLite VFS contract version.');

    const guarantees = plainObject(
      ownValue(adapter, 'guarantees', 'SQLite VFS guarantees'),
      'SQLite VFS guarantees'
    );
    const guaranteeKeys = Reflect.ownKeys(guarantees);
    if (guaranteeKeys.length !== REQUIRED_GUARANTEES.length ||
        guaranteeKeys.some((key) => typeof key !== 'string' || !REQUIRED_GUARANTEES.includes(key))) {
      throw new TypeError('SQLite VFS guarantee declaration must match the required contract exactly.');
    }
    const verifiedGuarantees = Object.create(null);
    REQUIRED_GUARANTEES.forEach((name) => {
      if (ownValue(guarantees, name, 'SQLite VFS guarantee ' + name) !== true) {
        throw new TypeError('SQLite VFS guarantee is missing or not affirmatively declared: ' + name);
      }
      verifiedGuarantees[name] = true;
    });

    const vfs = plainObject(ownValue(adapter, 'vfs', 'SQLite VFS methods'), 'SQLite VFS methods');
    const file = plainObject(ownValue(adapter, 'file', 'SQLite file methods'), 'SQLite file methods');
    const captured = Object.create(null);

    VFS_METHODS.forEach((name) => {
      const method = ownValue(vfs, name, 'SQLite VFS method ' + name);
      if (typeof method !== 'function') throw new TypeError('SQLite VFS method is required: ' + name);
      captured[name] = method.bind(vfs);
    });
    FILE_METHODS.forEach((name) => {
      const method = ownValue(file, name, 'SQLite file method ' + name);
      if (typeof method !== 'function') throw new TypeError('SQLite file method is required: ' + name);
      captured[name] = method.bind(file);
    });

    function synchronous(name, args) {
      const result = captured[name](...args);
      if (result && (typeof result === 'object' || typeof result === 'function') &&
          typeof result.then === 'function') {
        throw new TypeError('SQLite VFS method returned a Promise; SQLite VFS calls must be synchronous: ' + name);
      }
      return result;
    }

    const admitted = Object.create(null);
    VFS_METHODS.concat(FILE_METHODS).forEach((name) => {
      admitted[name] = function () {
        return synchronous(name, Array.prototype.slice.call(arguments));
      };
    });

    return Object.freeze({
      contract: CONTRACT,
      guarantees: Object.freeze(verifiedGuarantees),
      methods: Object.freeze(admitted),
      vfsMethods: VFS_METHODS,
      fileMethods: FILE_METHODS
    });
  }

  return Object.freeze({
    create,
    contract: CONTRACT,
    requiredGuarantees: REQUIRED_GUARANTEES,
    vfsMethods: VFS_METHODS,
    fileMethods: FILE_METHODS
  });
});
