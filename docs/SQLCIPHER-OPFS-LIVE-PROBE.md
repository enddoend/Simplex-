# Live SQLCipher OPFS probe

This module supplements the SQLite WASM runtime admission gate with a real OO API interaction. It creates a uniquely named temporary database through `sqlite3.oo1.OpfsDb`, executes `PRAGMA cipher_version` on that connection, closes it, and requires a caller-provided cleanup callback to remove the temporary OPFS file.

## Usage

```js
const result = await PFCCSimplexSqlCipherOpfsProbe.run({
  scope: self,
  sqlite3,
  cleanup: async filename => {
    // Delete this exact temporary file through the registered OPFS VFS.
    // The callback must reject if deletion cannot be confirmed.
  }
});
```

The callback receives only the generated path under `/pfcc-simplex-probe/`. It must delete that exact file and reject if cleanup is unsuccessful. Do not implement cleanup by accepting arbitrary caller-supplied paths.

## Guarantees and limits

- Requires a dedicated worker, secure random token generation, the official OO `OpfsDb` constructor, and an explicit cleanup callback.
- Opens a real OPFS-backed DB object, executes the cipher-version PRAGMA, closes the DB, then attempts file cleanup even when the probe fails.
- Does not accept a hard-coded version string from the caller; the value is read from `db.selectValue('PRAGMA cipher_version')`.
- Returns candidate-only status with `adapter-asserted-not-verified` assurance.
- Does not prove that pages are encrypted, that a wrong key is rejected, that an encrypted fixture is interoperable, or that the build matches SimpleX Agent's required SQLCipher configuration.
- Does not configure a database key and must not be used with production identity keys.

The SQLite OO API documents `OpfsDb` as a subclass of `DB` installed when OPFS VFS support is active, and documents `selectValue()`/database close operations. The standard SQLite WASM OPFS build is not automatically SQLCipher. A successful probe is therefore only one admission signal, not production readiness.
