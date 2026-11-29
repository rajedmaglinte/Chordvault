const { queryList } = require('../pagination');
const { db } = require('../db');
const { STATUS, VISIBILITY } = require('../constants');
const { getSongSearch, getTagFilter } = require('../searchUtils');
const { computeSongHash } = require('../songHash');
const { dedupeSongs } = require('../importDedup');
const { visibleToViewer } = require('../songAccess');

const familyKey = alias => `COALESCE(${alias}.parent_id, ${alias}.id)`;
/** 1 when the viewer's church recommends this version (takes the viewer's user id as its one parameter). */
const recommendedSql = alias => `EXISTS (SELECT 1 FROM song_recommendations sr JOIN users vu ON vu.church_id = sr.church_id
  WHERE vu.id = ? AND sr.song_id = ${alias}.id)`;

// Prepared statements for song-related queries (static ones)
const findByIdStmt = db.prepare('SELECT s.*, u.username, u.church_id AS owner_church_id FROM songs s JOIN users u ON s.user_id = u.id WHERE s.id = ?');

const countVersionStmt = db.prepare(`
  SELECT COUNT(*) as count FROM songs s
  WHERE ${familyKey('s')} = COALESCE(?, ?) AND s.status = ? AND ${visibleToViewer('s')}
`);


const updateStmt = db.prepare(`
  UPDATE songs SET title=?, artist=?, key=?, content=?, visibility=?, youtube_url=?, format_detected=?, bpm=?, tags=?, language=?, content_hash=?, updated_at=CURRENT_TIMESTAMP
  WHERE id=?
`);

const deleteStmt = db.prepare('DELETE FROM songs WHERE id = ?');
const setStatusStmt = db.prepare('UPDATE songs SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?');
const listInactiveStmt = db.prepare(`
  SELECT s.id, s.title, s.artist, s.updated_at, u.username, u.church_id AS owner_church_id,
    (SELECT a.actor_name FROM activity_log a WHERE a.target_type = 'song' AND a.target_id = s.id AND a.action = 'song.deactivated' ORDER BY a.id DESC LIMIT 1) AS deactivated_by
  FROM songs s JOIN users u ON s.user_id = u.id
  WHERE s.status = ? AND (? IS NULL OR u.church_id = ?) ORDER BY s.updated_at DESC, s.id DESC
`);
const ownedStmt = db.prepare('SELECT 1 FROM songs WHERE id = ? AND user_id = ?');
const deletePendingCorrectionsStmt = db.prepare('DELETE FROM songs WHERE parent_id = ? AND status = ?');

// Corrections go first: deleting the parent would set their parent_id to NULL (ON DELETE SET NULL).
const deleteSongTransaction = db.transaction((id, userId) => {
  if (userId !== null && !ownedStmt.get(id, userId)) return { changes: 0 };
  deletePendingCorrectionsStmt.run(id, STATUS.PENDING);
  return deleteStmt.run(id);
});

const getVersionsStmt = db.prepare(`
  SELECT s.id, s.title, s.artist, s.key, s.created_at, s.updated_at, s.parent_id, s.youtube_url, u.username,
    ${recommendedSql('s')} AS recommended
  FROM songs s JOIN users u ON s.user_id = u.id
  WHERE (s.id = ? OR s.parent_id = ?) AND s.status = ? AND ${visibleToViewer('s')}
  ORDER BY s.created_at ASC
`);

const isRecommendedStmt = db.prepare(`SELECT 1 FROM song_recommendations sr JOIN users vu ON vu.church_id = sr.church_id
  WHERE vu.id = ? AND sr.song_id = ?`);
const getRecommendationStmt = db.prepare('SELECT song_id FROM song_recommendations WHERE church_id = ? AND root_id = ?');
const recommendStmt = db.prepare(`INSERT INTO song_recommendations (church_id, root_id, song_id, user_id) VALUES (?, ?, ?, ?)
  ON CONFLICT(church_id, root_id) DO UPDATE SET song_id = excluded.song_id, user_id = excluded.user_id, created_at = CURRENT_TIMESTAMP`);
const unrecommendStmt = db.prepare('DELETE FROM song_recommendations WHERE church_id = ? AND root_id = ?');

const getCorrectionsStmt = db.prepare(`
  SELECT c.id, c.content, c.youtube_url, c.created_at, u.username
  FROM songs c JOIN users u ON c.user_id = u.id
  WHERE c.parent_id = ? AND c.status = ?
  ORDER BY c.created_at ASC
`);

const getPendingCorrectionsStmt = db.prepare(`
  SELECT c.id, c.title, c.created_at, c.parent_id, u.username as submitter
  FROM songs c JOIN users u ON c.user_id = u.id
  LEFT JOIN songs o ON o.id = c.parent_id LEFT JOIN users ou ON ou.id = o.user_id
  WHERE c.status = ? AND (? IS NULL OR ou.church_id = ?)
  ORDER BY c.created_at ASC
`);

const countSongsStmt = db.prepare('SELECT COUNT(*) as count FROM songs');
const countPendingStmt = db.prepare('SELECT COUNT(*) as count FROM songs WHERE status = ?');
const countNoFormatStmt = db.prepare("SELECT COUNT(*) as count FROM songs WHERE format_detected IS NULL AND content != '' AND status = ?");
const languageDistributionStmt = db.prepare(`
  SELECT language, COUNT(*) as count FROM songs
  WHERE status = ? AND language != ''
  GROUP BY language
  ORDER BY count DESC
`);
const getRecentSongsStmt = db.prepare(`
  SELECT s.id, s.title, s.artist, s.visibility, s.created_at, u.username, u.church_id AS owner_church_id
  FROM songs s JOIN users u ON s.user_id = u.id
  WHERE s.status = 'active'
  ORDER BY s.created_at DESC LIMIT ?
`);

const selectUserHashesStmt = db.prepare('SELECT content_hash FROM songs WHERE user_id = ?');

const exportUserStmt = db.prepare(`SELECT s.id, s.title, s.content FROM songs s WHERE s.status = ? AND ${visibleToViewer('s')}`);
const exportAdminStmt = db.prepare('SELECT id, title, content FROM songs WHERE status = ?');

const updateContentStmt = db.prepare('UPDATE songs SET content = ?, content_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');

// Correction approval transaction
const approveCorrectionTransaction = db.transaction((content, originalId, correctionId) => {
  updateContentStmt.run(content, computeSongHash(content), originalId);
  deleteStmt.run(correctionId);
});

const insertStmt = db.prepare(`
  INSERT INTO songs (user_id, title, artist, key, content, visibility, parent_id, youtube_url, format_detected, bpm, tags, status, language, content_hash)
  VALUES (@userId, @title, @artist, @key, @content, @visibility, @parentId, @youtubeUrl, @formatDetected, @bpm, @tags, @status, @language, @contentHash)
`);

/** Stores trimmed content and its hash; only new songs record a detected format. */
function insertSong(userId, meta, content, { visibility, parentId = null, formatDetected = null, status = STATUS.ACTIVE }) {
  const trimmed = content.trim();
  return insertStmt.run({
    userId, title: meta.title, artist: meta.artist, key: meta.key, youtubeUrl: meta.youtube_url, bpm: meta.bpm, tags: meta.tags, language: meta.language,
    content: trimmed, visibility, parentId, formatDetected, status, contentHash: computeSongHash(trimmed),
  });
}

/** "Way Maker!", "way maker" and "WAY  MAKER" are the same title. */
const titleKey = title => String(title || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim();
const artistKey = artist => titleKey(artist);
const familyCandidatesStmt = db.prepare(`
  SELECT COALESCE(s.parent_id, s.id) AS root, s.title, s.artist FROM songs s
  WHERE s.status = 'active' AND (s.visibility = 'public' OR s.user_id = ?) ORDER BY s.id
`);

/**
 * Imports rows; a song whose title matches an existing song (and whose artist does not differ)
 * becomes another version of it, like several arrangements of one song on a chord site.
 * Returns how many were added as versions.
 */
const insertImportedTransaction = db.transaction((userId, rows) => {
  const families = new Map();
  const remember = (title, artist, root) => {
    const k = titleKey(title);
    if (!k) return;
    const list = families.get(k) || [];
    list.push({ root, artist: artistKey(artist) });
    families.set(k, list);
  };
  for (const c of familyCandidatesStmt.all(userId)) remember(c.title, c.artist, c.root);
  let versions = 0;
  for (const row of rows) {
    const artist = artistKey(row.artist);
    const match = (families.get(titleKey(row.title)) || []).find(f => !artist || !f.artist || f.artist === artist);
    const result = insertSong(userId, row, row.content, { visibility: row.visibility, parentId: match ? match.root : null });
    if (match) versions++;
    else remember(row.title, row.artist, Number(result.lastInsertRowid));
  }
  return versions;
});

const versionCountSql = `(SELECT COUNT(*) FROM songs v WHERE ${familyKey('v')} = ${familyKey('s')} AND v.status = ? AND ${visibleToViewer('v')}) as version_count`;

/** One row per song family: its best-matching, newest version; families by best score, then newest match. */
// After search relevance: A to Z by title (the default), Z to A, or most recently added/changed first.
const SORT_ORDER = {
  az: 's.title COLLATE NOCASE ASC, s.id ASC',
  za: 's.title COLLATE NOCASE DESC, s.id DESC',
  recent: 'r.family_updated DESC, s.id DESC',
};

function listFamilies({ columns, from, where, whereParams, viewerId = 0, unpagedLimit = null }, { q, language, tags = [], sort = 'az', page = null, limit = null } = {}) {
  const search = q?.trim() ? getSongSearch(q) : null;
  let body = ` FROM ${from}${search ? search.join : ''} WHERE ${where}`;
  const bodyParams = [...whereParams];
  if (search) {
    body += search.sql;
    bodyParams.push(...search.params);
  }
  if (language?.trim()) {
    body += ' AND s.language = ?';
    bodyParams.push(language.trim());
  }
  const tagFilter = getTagFilter(tags);
  body += tagFilter.sql;
  bodyParams.push(...tagFilter.params);
  // The card for a family is its best search match; among equals, the version the viewer's church recommends.
  const ranked = `SELECT id, rec, family_score, family_updated FROM (
    SELECT id, rec, ROW_NUMBER() OVER (PARTITION BY family ORDER BY score DESC, rec DESC, updated_at DESC, id DESC) AS family_rank,
      MAX(score) OVER (PARTITION BY family) AS family_score, MAX(updated_at) OVER (PARTITION BY family) AS family_updated
    FROM (SELECT s.id, ${familyKey('s')} AS family, s.updated_at, ${search ? search.score : '0'} AS score, ${recommendedSql('s')} AS rec${body})
  ) WHERE family_rank = 1`;
  return queryList(db, {
    sql: `SELECT ${columns}, ${versionCountSql}, r.rec AS recommended FROM ${from} JOIN (${ranked}) r ON r.id = s.id ORDER BY r.family_score DESC, ${SORT_ORDER[sort] || SORT_ORDER.az}`,
    params: [STATUS.ACTIVE, VISIBILITY.PUBLIC, viewerId, ...(search ? search.scoreParams : []), viewerId, ...bodyParams],
    countSql: `SELECT COUNT(DISTINCT ${familyKey('s')}) as count${body}`,
    countParams: bodyParams,
    page, limit, resultKey: 'songs', unpagedLimit,
  });
}

module.exports = {
  // Read operations
  findById: (id) => findByIdStmt.get(id),
  getVersionCount: (parentId, songId, userId) => countVersionStmt.get(parentId, songId, STATUS.ACTIVE, VISIBILITY.PUBLIC, userId).count,
  listByUser: (targetUserId, { page = null, limit = null } = {}) => listFamilies({
    columns: 's.id, s.title, s.artist, s.key, s.bpm, s.tags, s.language, s.updated_at',
    from: 'songs s',
    where: 's.user_id = ? AND s.visibility = ? AND s.status = ?',
    whereParams: [targetUserId, VISIBILITY.PUBLIC, STATUS.ACTIVE],
  }, { page, limit }),
  getVersions: (rootId, userId) => getVersionsStmt.all(userId || 0, rootId, rootId, STATUS.ACTIVE, VISIBILITY.PUBLIC, userId)
    .map(v => ({ ...v, recommended: !!v.recommended })),
  /** Whether the viewer's church recommends this version. */
  isRecommended: (songId, userId) => !!userId && !!isRecommendedStmt.get(userId, songId),
  /** The id of the version a church recommends for a family, or null. */
  getRecommendation: (churchId, rootId) => getRecommendationStmt.get(churchId, rootId)?.song_id ?? null,
  recommend: (churchId, rootId, songId, userId) => recommendStmt.run(churchId, rootId, songId, userId),
  unrecommend: (churchId, rootId) => unrecommendStmt.run(churchId, rootId).changes > 0,
  getCorrections: (rootId) => getCorrectionsStmt.all(rootId, STATUS.PENDING),

  listForUser: (userId, filters = {}) => listFamilies({
    columns: 's.id, s.title, s.artist, s.key, s.bpm, s.tags, s.language, s.visibility, s.created_at, s.updated_at',
    from: 'songs s',
    where: 's.user_id = ? AND s.status = ?',
    whereParams: [userId, STATUS.ACTIVE],
    viewerId: userId,
  }, filters),

  listPublic: ({ userId = 0, ...filters } = {}) => listFamilies({
    columns: 's.id, s.title, s.artist, s.key, s.bpm, s.tags, s.language, s.visibility, s.updated_at, u.username',
    from: 'songs s JOIN users u ON s.user_id = u.id',
    where: 's.visibility = ? AND s.status = ?',
    whereParams: [VISIBILITY.PUBLIC, STATUS.ACTIVE],
    viewerId: userId,
    unpagedLimit: 100,
  }, filters),

  // Write operations
  create: (userId, meta, content, visibility, formatDetected) => insertSong(userId, meta, content, { visibility, formatDetected }),

  update: (id, meta, content, visibility, formatDetected) => {
    return updateStmt.run(meta.title, meta.artist, meta.key, content, visibility, meta.youtube_url, formatDetected, meta.bpm, meta.tags, meta.language, computeSongHash(content.trim()), id);
  },

  delete: (id, userId = null) => deleteSongTransaction(id, userId),

  /** Moves a song between active and inactive; returns false when it was not in the `from` state. */
  setStatus: (id, from, to) => setStatusStmt.run(to, id, from).changes > 0,
  /** Deactivated songs; with `churchId`, only those added by that church's members. */
  listInactive: (churchId = null) => listInactiveStmt.all(STATUS.INACTIVE, churchId, churchId),

  importSongs: (userId, songs) => {
    const existing = new Set(selectUserHashesStmt.all(userId).map((r) => r.content_hash));
    const { toInsert, skipped } = dedupeSongs(existing, songs);
    const versions = insertImportedTransaction(userId, toInsert);
    return { imported: toInsert.length, skipped, versions };
  },

  createVersion: (userId, parentId, meta, content, visibility) => insertSong(userId, meta, content, { visibility, parentId }),

  createCorrection: (userId, parentId, meta, content) => insertSong(userId, meta, content, { visibility: VISIBILITY.PUBLIC, parentId, status: STATUS.PENDING }),

  approveCorrection: (correctionId, originalId, content) => {
    approveCorrectionTransaction(content, originalId, correctionId);
    return { success: true };
  },

  deleteCorrection: (correctionId) => {
    return deleteStmt.run(correctionId);
  },

  // Admin stats operations
  count: () => countSongsStmt.get().count,
  countPending: () => countPendingStmt.get(STATUS.PENDING).count,
  countNoFormat: () => countNoFormatStmt.get(STATUS.ACTIVE).count,
  getLanguageDistribution: () => languageDistributionStmt.all(STATUS.ACTIVE),
  getRecent: (limit) => getRecentSongsStmt.all(limit),
  /** Pending corrections; with `churchId`, only on songs added by that church's members. */
  getPendingCorrections: (churchId = null) => getPendingCorrectionsStmt.all(STATUS.PENDING, churchId, churchId),

  iterateExportable(userId, isAdmin) {
    return isAdmin
      ? exportAdminStmt.iterate(STATUS.ACTIVE)
      : exportUserStmt.iterate(STATUS.ACTIVE, VISIBILITY.PUBLIC, userId);
  },
};
