/*
 * Opens the SQLite database. Uses the better-sqlite3 add-on when it is installed (the Linux
 * server ships it ready-built). Where it cannot be installed, such as a Windows PC without
 * compiler tools, it falls back to the SQLite built into Node.js (node:sqlite, Node 22.13 and
 * later), wrapped to offer the parts of better-sqlite3's interface ChordVault uses:
 * prepare(...).get/all/run/iterate with named @parameters, exec, transaction, function,
 * pragma, close.
 *
 * CHORDVAULT_SQLITE=node forces the built-in engine (tests); =better forces the add-on.
 */

const DUPLICATE_ERRCODES = new Map([[2067, 'SQLITE_CONSTRAINT_UNIQUE'], [1555, 'SQLITE_CONSTRAINT_PRIMARYKEY'], [2579, 'SQLITE_CONSTRAINT_ROWID']]);
const CONSTRAINT_ERRCODES = new Map([[787, 'SQLITE_CONSTRAINT_FOREIGNKEY'], [1299, 'SQLITE_CONSTRAINT_NOTNULL'], [275, 'SQLITE_CONSTRAINT_CHECK']]);

/** Gives node:sqlite errors the same `code` better-sqlite3 uses, so error handling is shared. */
function translateError(err) {
  if (err && typeof err.errcode === 'number') {
    const code = DUPLICATE_ERRCODES.get(err.errcode) || CONSTRAINT_ERRCODES.get(err.errcode);
    if (code) err.code = code;
  }
  return err;
}

/** Rows from node:sqlite have no prototype; give them a normal one so they behave like plain objects. */
const plain = row => (row && Object.getPrototypeOf(row) === null ? { ...row } : row);

function wrapStatement(stmt) {
  const call = fn => (...args) => { try { return fn(...args); } catch (e) { throw translateError(e); } };
  return {
    get: call((...a) => plain(stmt.get(...a))),
    all: call((...a) => stmt.all(...a).map(plain)),
    run: call((...a) => {
      const r = stmt.run(...a);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    }),
    iterate: call(function* iterate(...a) { for (const row of stmt.iterate(...a)) yield plain(row); }),
  };
}

function openNodeSqlite(path) {
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(path);
  let depth = 0;
  const db = {
    engine: 'node:sqlite',
    prepare: sql => { try { return wrapStatement(raw.prepare(sql)); } catch (e) { throw translateError(e); } },
    exec: sql => { try { raw.exec(sql); } catch (e) { throw translateError(e); } },
    function: (name, ...rest) => { raw.function(name, ...rest); return db; },
    close: () => raw.close(),
    /** pragma('journal_mode = WAL') sets; pragma('table_info(songs)') returns its rows. */
    pragma: (text) => {
      const rows = raw.prepare(`PRAGMA ${text}`).all().map(plain);
      return rows;
    },
    /** Like better-sqlite3: returns a function running `fn` in a transaction (savepoints when nested). */
    transaction: (fn) => (...args) => {
      const savepoint = `cv_tx_${depth}`;
      raw.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
      depth++;
      try {
        const result = fn(...args);
        depth--;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
        return result;
      } catch (e) {
        depth--;
        try { raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`); } catch { /* already rolled back */ }
        throw translateError(e);
      }
    },
  };
  return db;
}

function openDatabase(path) {
  const choice = process.env.CHORDVAULT_SQLITE;
  if (choice !== 'node') {
    try {
      const Database = require('better-sqlite3');
      const db = new Database(path);
      db.engine = 'better-sqlite3';
      return db;
    } catch (e) {
      if (choice === 'better') throw e;
      // Not installed or not built for this computer: use the SQLite built into Node.js.
    }
  }
  return openNodeSqlite(path);
}

module.exports = { openDatabase, translateError };
