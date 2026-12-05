const { openDatabase } = require('./sqliteDriver');
const { ROLES, SETTING_KEYS } = require('./constants');
const { addColumnIfMissing } = require('./schema');

// better-sqlite3 where installed, otherwise the SQLite built into Node.js (lib/sqliteDriver.js).
const db = openDatabase(process.env.DB_PATH || './data/chordvault.db');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Register search preprocessing UDFs
db.function('search_text', (text) => text || '');
db.function('search_lyrics', (content) => {
  if (!content) return '';
  // Strip chords [Am] and directives {title: ...}
  return content.replace(/\[.*?\]/g, '').replace(/\{.*?\}/g, '').trim();
});

const { pinyin } = require('pinyin-pro');
const { pinyinKey } = require('./searchUtils');
// Space-stripped, toneless, lowercase romanization for full-syllable pinyin search.
// Non-Chinese text passes through unchanged (then space-stripped/lowercased).
db.function('search_pinyin', (text) => {
  if (!text) return '';
  const romanized = pinyin(text, { toneType: 'none', type: 'string', nonZh: 'consecutive' });
  return pinyinKey(romanized);
});

// One-time migration: FTS5 can't ALTER ADD COLUMN. If songs_search predates the
// pinyin column, drop it + its triggers so the CREATE below rebuilds the new schema
// and the empty-table backfill repopulates (incl. pinyin).
{
  const ftsRow = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='songs_search'").get();
  if (ftsRow && !/\bpinyin\b/.test(ftsRow.sql)) {
    db.exec(`
      DROP TRIGGER IF EXISTS songs_search_insert;
      DROP TRIGGER IF EXISTS songs_search_delete;
      DROP TRIGGER IF EXISTS songs_search_update;
      DROP TABLE IF EXISTS songs_search;
    `);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT DEFAULT 'user',
    disabled      INTEGER DEFAULT 0,
    gemini_api_key TEXT DEFAULT NULL,
    gemini_prompt  TEXT DEFAULT NULL,
    preferred_languages TEXT DEFAULT NULL,
    gemini_model   TEXT DEFAULT NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS songs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER REFERENCES users(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    artist          TEXT DEFAULT '',
    key             TEXT DEFAULT '',
    content         TEXT NOT NULL,
    visibility      TEXT DEFAULT 'public',
    parent_id       INTEGER REFERENCES songs(id) ON DELETE SET NULL,
    youtube_url     TEXT DEFAULT NULL,
    format_detected TEXT DEFAULT NULL,
    bpm             INTEGER DEFAULT NULL,
    tags            TEXT DEFAULT NULL,
    language        TEXT NOT NULL DEFAULT '',
    status          TEXT DEFAULT 'active',
    content_hash    TEXT DEFAULT NULL,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS setlists (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    visibility TEXT DEFAULT 'private',
    event_date TEXT DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS setlist_songs (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    setlist_id       INTEGER REFERENCES setlists(id) ON DELETE CASCADE,
    song_id          INTEGER REFERENCES songs(id) ON DELETE CASCADE,
    position         INTEGER NOT NULL,
    target_key       TEXT DEFAULT NULL,
    nashville        INTEGER DEFAULT 0,
    font             INTEGER DEFAULT NULL,
    two_col          INTEGER DEFAULT NULL,
    content_override TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS invites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    code       TEXT UNIQUE NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    used_by    INTEGER REFERENCES users(id) DEFAULT NULL,
    used_at    DATETIME DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- FTS5 Search Index
  CREATE VIRTUAL TABLE IF NOT EXISTS songs_search USING fts5(
    title, artist, lyrics, pinyin, tokenize='trigram'
  );

  -- Synchronization Triggers
  CREATE TRIGGER IF NOT EXISTS songs_search_insert AFTER INSERT ON songs BEGIN
    INSERT INTO songs_search(rowid, title, artist, lyrics, pinyin)
    VALUES (new.id, search_text(new.title), search_text(new.artist), search_lyrics(new.content),
            search_pinyin(new.title || ' ' || new.artist));
  END;

  CREATE TRIGGER IF NOT EXISTS songs_search_delete AFTER DELETE ON songs BEGIN
    DELETE FROM songs_search WHERE rowid = old.id;
  END;

  CREATE TRIGGER IF NOT EXISTS songs_search_update AFTER UPDATE ON songs BEGIN
    UPDATE songs_search SET
      title = search_text(new.title),
      artist = search_text(new.artist),
      lyrics = search_lyrics(new.content),
      pinyin = search_pinyin(new.title || ' ' || new.artist)
    WHERE rowid = old.id;
  END;
`);

// Backfill index if empty
{
  const count = db.prepare('SELECT COUNT(*) as count FROM songs_search').get().count;
  if (count === 0) {
    db.prepare(`
      INSERT INTO songs_search(rowid, title, artist, lyrics, pinyin)
      SELECT id, search_text(title), search_text(artist), search_lyrics(content),
             search_pinyin(title || ' ' || artist) FROM songs
    `).run();
  }
}

// Churches: each account belongs to one. Public songs are shared by everyone; members, setlists,
// live sync and the history log are per church.
db.exec(`
  CREATE TABLE IF NOT EXISTS churches (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT UNIQUE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// History of song and user changes. No foreign keys on purpose: entries outlive deleted songs and users.
db.exec(`
  CREATE TABLE IF NOT EXISTS activity_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    actor_id    INTEGER,
    actor_name  TEXT NOT NULL DEFAULT '',
    action      TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id   INTEGER,
    target_name TEXT NOT NULL DEFAULT '',
    details     TEXT DEFAULT NULL,
    snapshot    TEXT DEFAULT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);
  CREATE INDEX IF NOT EXISTS idx_activity_target ON activity_log(target_type, target_id);
`);

// Indexes for common queries
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_songs_user_status ON songs(user_id, status);
  CREATE INDEX IF NOT EXISTS idx_songs_visibility_status ON songs(visibility, status);
  CREATE INDEX IF NOT EXISTS idx_songs_parent_id ON songs(parent_id);
  CREATE INDEX IF NOT EXISTS idx_setlists_user ON setlists(user_id);
  CREATE INDEX IF NOT EXISTS idx_setlist_songs_setlist ON setlist_songs(setlist_id, position);
  CREATE INDEX IF NOT EXISTS idx_songs_language ON songs(language);
`);

// Seed data
db.prepare('UPDATE users SET role = ? WHERE id = (SELECT MIN(id) FROM users)').run(ROLES.OWNER);

const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setSettingStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
const deleteSettingStmt = db.prepare('DELETE FROM settings WHERE key = ?');

const getSetting = key => getSettingStmt.get(key)?.value ?? null;
const setSetting = (key, value) => setSettingStmt.run(key, String(value));
const deleteSetting = key => deleteSettingStmt.run(key);
const isRegistrationAllowed = () => getSetting(SETTING_KEYS.ALLOW_REGISTRATION) === '1';

db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(SETTING_KEYS.ALLOW_REGISTRATION, '0');

addColumnIfMissing(db, 'users', 'gemini_model', 'TEXT DEFAULT NULL');
addColumnIfMissing(db, 'setlist_songs', 'font', 'INTEGER DEFAULT NULL');
addColumnIfMissing(db, 'setlist_songs', 'two_col', 'INTEGER DEFAULT NULL');

// Migrate deprecated Gemini model names
db.prepare("UPDATE users SET gemini_model = 'gemini-3.1-flash-lite' WHERE gemini_model = 'gemini-3.1-flash-lite-preview'").run();

addColumnIfMissing(db, 'songs', 'content_hash', 'TEXT DEFAULT NULL');

// Each leader's own key and tempo per song, remembered from their setlists and filled in the
// next time they add that song to a setlist.
db.exec(`
  CREATE TABLE IF NOT EXISTS user_song_prefs (
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    song_id         INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    target_key      TEXT DEFAULT NULL,
    metronome_bpm   INTEGER DEFAULT NULL,
    metronome_beats INTEGER DEFAULT NULL,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, song_id)
  );
`);

// Metronome per song in a setlist (empty = use the song's own tempo, 4 beats per bar).
addColumnIfMissing(db, 'setlist_songs', 'metronome_bpm', 'INTEGER DEFAULT NULL');
addColumnIfMissing(db, 'setlist_songs', 'metronome_beats', 'INTEGER DEFAULT NULL');
addColumnIfMissing(db, 'users', 'church_id', 'INTEGER DEFAULT NULL REFERENCES churches(id)');
addColumnIfMissing(db, 'invites', 'church_id', 'INTEGER DEFAULT NULL REFERENCES churches(id)');
addColumnIfMissing(db, 'invites', 'role', "TEXT NOT NULL DEFAULT 'user'");
// Reusable invites: a code may let several people join (max_uses), and may expire. A code is
// closed (used_at set) when its last place is taken, when it expires unused, or when an admin ends it.
addColumnIfMissing(db, 'invites', 'max_uses', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing(db, 'invites', 'use_count', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing(db, 'invites', 'expires_at', 'DATETIME DEFAULT NULL');
db.exec(`
  CREATE TABLE IF NOT EXISTS invite_uses (
    invite_id INTEGER NOT NULL REFERENCES invites(id) ON DELETE CASCADE,
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    used_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (invite_id, user_id)
  );
`);
// Single-use invites redeemed before this existed: count them and record who joined.
db.prepare('UPDATE invites SET use_count = 1 WHERE used_by IS NOT NULL AND use_count = 0').run();
db.prepare(`INSERT OR IGNORE INTO invite_uses (invite_id, user_id, used_at)
  SELECT id, used_by, used_at FROM invites WHERE used_by IS NOT NULL AND used_by IN (SELECT id FROM users)`).run();
addColumnIfMissing(db, 'activity_log', 'church_id', 'INTEGER DEFAULT NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_users_church ON users(church_id)');
// First run with remembered keys: start from each leader's most recent setlist choices.
if (!db.prepare('SELECT 1 FROM user_song_prefs LIMIT 1').get()) {
  db.prepare(`INSERT OR IGNORE INTO user_song_prefs (user_id, song_id, target_key, metronome_bpm, metronome_beats)
    SELECT sl.user_id, ss.song_id, ss.target_key, ss.metronome_bpm, ss.metronome_beats
    FROM setlist_songs ss JOIN setlists sl ON sl.id = ss.setlist_id
    WHERE ss.target_key IS NOT NULL OR ss.metronome_bpm IS NOT NULL OR ss.metronome_beats IS NOT NULL
    ORDER BY sl.updated_at DESC, ss.id DESC`).run();
}
// The version each church's admins recommend for a song family (one per church per family).
db.exec(`
  CREATE TABLE IF NOT EXISTS song_recommendations (
    church_id  INTEGER NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
    root_id    INTEGER NOT NULL,
    song_id    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (church_id, root_id)
  );
  CREATE INDEX IF NOT EXISTS idx_song_recommendations_song ON song_recommendations(song_id);
`);
// Accounts from before churches existed all join the first church.
{
  const orphans = db.prepare('SELECT COUNT(*) AS n FROM users WHERE church_id IS NULL').get().n;
  if (orphans) {
    let first = db.prepare('SELECT id FROM churches ORDER BY id LIMIT 1').get();
    if (!first) first = { id: db.prepare("INSERT INTO churches (name) VALUES ('My Church')").run().lastInsertRowid };
    db.prepare('UPDATE users SET church_id = ? WHERE church_id IS NULL').run(first.id);
    db.prepare('UPDATE invites SET church_id = ? WHERE church_id IS NULL').run(first.id);
  }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_songs_user_hash ON songs(user_id, content_hash)');

// Backfill content_hash for rows created before the column existed
{
  const { computeSongHash } = require('./songHash');
  const rows = db.prepare('SELECT id, content FROM songs WHERE content_hash IS NULL').all();
  if (rows.length) {
    const upd = db.prepare('UPDATE songs SET content_hash = ? WHERE id = ?');
    const backfill = db.transaction(() => {
      for (const r of rows) upd.run(computeSongHash(r.content), r.id);
    });
    backfill();
  }
}

// Migrate setlist entries from an accumulated transpose delta to a stored target key
{
  const { migrateTargetKey } = require('./targetKeyMigration');
  migrateTargetKey(db);
}

module.exports = {
  db,
  getSetting,
  setSetting,
  deleteSetting,
  isRegistrationAllowed,
};
