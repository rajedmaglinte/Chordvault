const { db } = require('../db');
const { ROLES } = require('../constants');
const { AppError } = require('../errors');
const User = require('./user');

const INVALID_INVITE = 'Invalid or already used invite code';
const UNKNOWN_INVITE = 'That invite code was not found. Check it letter by letter (it has 16 letters and numbers), or ask your admin for a new one.';
const USED_INVITE = 'That invite code has already been used: each code works for one person. Ask your admin for a new code.';
const FULL_INVITE = 'That invite code is full: every place it had has been taken. Ask your admin for a new code.';
const EXPIRED_INVITE = 'That invite code has expired. Ask your admin for a new code.';
const ENDED_INVITE = 'That invite code was ended by an admin. Ask your admin for a new code.';

/** Invite codes are 16 lowercase letters and digits: phones often capitalize, autocorrect or add spaces. */
const normalizeCode = code => (typeof code === 'string' ? code.toLowerCase().replace(/[\s-]+/g, '') : '');

// Prepared statements for static invite queries
const countPendingStmt = db.prepare('SELECT COUNT(*) as count FROM invites WHERE used_at IS NULL');
// Open: not closed, and not past its expiry.
const OPEN = "used_at IS NULL AND (expires_at IS NULL OR expires_at > datetime('now'))";
const findByCodeStmt = db.prepare(`SELECT * FROM invites WHERE code = ? AND ${OPEN}`);
const findAnyByCodeStmt = db.prepare('SELECT * FROM invites WHERE code = ?');
const createStmt = db.prepare(`INSERT INTO invites (code, created_by, church_id, role, max_uses, expires_at)
  VALUES (?, ?, ?, ?, ?, CASE WHEN ? IS NULL THEN NULL ELSE datetime('now', '+' || ? || ' days') END)`);
const deleteUnusedStmt = db.prepare('DELETE FROM invites WHERE id = ? AND use_count = 0');
/** Ends a code someone already joined with: it stays listed with who joined, but takes no one else. */
const endStmt = db.prepare("UPDATE invites SET used_at = CURRENT_TIMESTAMP WHERE id = ? AND used_at IS NULL AND use_count > 0");
const takePlaceStmt = db.prepare(`UPDATE invites SET use_count = use_count + 1, used_by = ?,
  used_at = CASE WHEN use_count + 1 >= max_uses THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = ?`);
const recordUseStmt = db.prepare('INSERT OR IGNORE INTO invite_uses (invite_id, user_id) VALUES (?, ?)');

const listStmt = db.prepare(`
  SELECT i.id, i.code, i.created_at, i.used_at, i.role, i.church_id, c.name AS church_name,
         i.max_uses, i.use_count, i.expires_at,
         CASE WHEN i.used_at IS NULL AND i.expires_at IS NOT NULL AND i.expires_at <= datetime('now') THEN 1 ELSE 0 END AS expired,
         u.username as created_by_username, u2.username as used_by_username,
         (SELECT GROUP_CONCAT(uu.username, ', ') FROM invite_uses iu JOIN users uu ON uu.id = iu.user_id WHERE iu.invite_id = i.id) AS joined
  FROM invites i
  LEFT JOIN users u ON i.created_by = u.id
  LEFT JOIN users u2 ON i.used_by = u2.id
  LEFT JOIN churches c ON c.id = i.church_id
  WHERE (? IS NULL OR i.church_id = ?)
  ORDER BY i.created_at DESC LIMIT 50
`);
const findByIdStmt = db.prepare('SELECT * FROM invites WHERE id = ?');

// Transaction for invite redemption
const redeemInviteTransaction = db.transaction((code, username, passwordHash) => {
  const invite = findByCodeStmt.get(code);
  if (!invite) throw new AppError(INVALID_INVITE, 400);

  // The invite decides the church and role (e.g. a new church's super admin).
  const account = User.create(username, passwordHash, invite.role || ROLES.USER, invite.church_id ?? null);
  takePlaceStmt.run(account.id, invite.id);
  recordUseStmt.run(invite.id, account.id);
  return account;
});

module.exports = {
  INVALID_INVITE,
  normalizeCode,
  /** Why a code cannot be used, or null when it can. */
  problemWith: (code) => {
    const invite = findAnyByCodeStmt.get(code);
    if (!invite) return UNKNOWN_INVITE;
    if (invite.used_at) {
      if (invite.use_count >= invite.max_uses) return invite.max_uses > 1 ? FULL_INVITE : USED_INVITE;
      return ENDED_INVITE;
    }
    if (invite.expires_at && findByCodeStmt.get(code) === undefined) return EXPIRED_INVITE;
    return null;
  },
  countPending: () => countPendingStmt.get().count,
  findByCode: (code) => findByCodeStmt.get(code),
  /** A code for `maxUses` people (1 = one person), open for `expiresInDays` days (null = until used up). */
  create: (code, createdBy, churchId = null, role = ROLES.USER, maxUses = 1, expiresInDays = null) =>
    createStmt.run(code, createdBy, churchId, role, maxUses, expiresInDays, expiresInDays),
  /** All invites, or one church's when `churchId` is given. */
  list: (churchId = null) => listStmt.all(churchId, churchId),
  findById: (id) => findByIdStmt.get(id),
  deleteUnused: (id) => deleteUnusedStmt.run(id),
  /** Closes a code that people already joined with (it stays listed with who joined). */
  end: (id) => endStmt.run(id),

  redeem: (code, username, passwordHash) => redeemInviteTransaction(code, username, passwordHash),
};
