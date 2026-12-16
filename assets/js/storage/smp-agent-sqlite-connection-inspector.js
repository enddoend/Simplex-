(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexSqliteConnectionInspector = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const QUERIES = Object.freeze({
    sqliteVersion: 'SELECT sqlite_version()',
    cipherVersion: 'PRAGMA cipher_version',
    busyTimeout: 'PRAGMA busy_timeout',
    foreignKeys: 'PRAGMA foreign_keys',
    secureDelete: 'PRAGMA secure_delete',
    autoVacuum: 'PRAGMA auto_vacuum',
    compileOptions: 'PRAGMA compile_options',
    customFunctions: 'PRAGMA function_list'
  });

  function ownFunction(object, name) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
        typeof descriptor.value !== 'function') {
      throw new TypeError('SQLite connection must expose an own data method: ' + name);
    }
    return descriptor.value;
  }

  function ownValue(object, name) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('SQLite result is missing an own data field: ' + name);
    }
    return descriptor.value;
  }

  function scalar(value, label) {
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
    throw new TypeError('SQLite returned an invalid scalar for ' + label + '.');
  }

  function rows(value, label) {
    if (!Array.isArray(value)) throw new TypeError('SQLite query did not return rows for ' + label + '.');
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1 ||
        keys.some((key) => key !== 'length' && (!/^(0|[1-9][0-9]*)$/.test(String(key)) || Number(key) >= value.length))) {
      throw new TypeError('SQLite query returned a sparse or extended row array for ' + label + '.');
    }
    return value;
  }

  function create(connection) {
    if (!connection || typeof connection !== 'object' || Array.isArray(connection) ||
        (Object.getPrototypeOf(connection) !== Object.prototype && Object.getPrototypeOf(connection) !== null)) {
      throw new TypeError('SQLite connection adapter must be a plain object.');
    }
    const selectValue = ownFunction(connection, 'selectValue');
    const selectAll = ownFunction(connection, 'selectAll');
    const getVfsName = ownFunction(connection, 'getVfsName');

    function queryValue(sql, label) {
      const value = selectValue.call(connection, sql);
      if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
        throw new TypeError('SQLite connection queries must be synchronous: ' + label);
      }
      return value;
    }

    function queryRows(sql, label) {
      const value = selectAll.call(connection, sql);
      if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
        throw new TypeError('SQLite connection queries must be synchronous: ' + label);
      }
      return rows(value, label);
    }

    function inspect() {
      const sqliteVersion = queryValue(QUERIES.sqliteVersion, 'sqlite_version');
      const cipherVersion = queryValue(QUERIES.cipherVersion, 'cipher_version');
      const vfsName = getVfsName.call(connection);
      if (vfsName !== null && (typeof vfsName === 'object' || typeof vfsName === 'function')) {
        throw new TypeError('SQLite VFS lookup must be synchronous.');
      }
      if (typeof sqliteVersion !== 'string' || typeof cipherVersion !== 'string' || typeof vfsName !== 'string') {
        throw new TypeError('SQLite runtime identity queries returned invalid values.');
      }

      const pragmas = Object.freeze({
        busy_timeout: scalar(queryValue(QUERIES.busyTimeout, 'busy_timeout'), 'busy_timeout'),
        foreign_keys: scalar(queryValue(QUERIES.foreignKeys, 'foreign_keys'), 'foreign_keys'),
        secure_delete: scalar(queryValue(QUERIES.secureDelete, 'secure_delete'), 'secure_delete'),
        auto_vacuum: scalar(queryValue(QUERIES.autoVacuum, 'auto_vacuum'), 'auto_vacuum')
      });

      const compileOptions = queryRows(QUERIES.compileOptions, 'compile_options').map((row) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          throw new TypeError('SQLite compile option row is invalid.');
        }
        const descriptor = Object.getOwnPropertyDescriptor(row, 'compile_options');
        if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
            typeof descriptor.value !== 'string' || !descriptor.value) {
          throw new TypeError('SQLite compile option row is missing compile_options.');
        }
        return descriptor.value;
      });

      const customFunctions = queryRows(QUERIES.customFunctions, 'function_list').map((row) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          throw new TypeError('SQLite function row is invalid.');
        }
        const name = ownValue(row, 'name');
        const arity = ownValue(row, 'narg');
        if (typeof name !== 'string' || !name ||
            !Number.isInteger(arity) || arity < -1 || arity > 127) {
          throw new TypeError('SQLite function metadata is invalid.');
        }
        return Object.freeze({ name, arity });
      });

      return Object.freeze({
        sqliteVersion,
        cipherVersion,
        vfsName,
        pragmas,
        compileOptions: Object.freeze(compileOptions),
        customFunctions: Object.freeze(customFunctions)
      });
    }

    return Object.freeze({ inspect });
  }

  return Object.freeze({ create, queries: QUERIES });
});
