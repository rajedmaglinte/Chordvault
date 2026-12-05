const { db } = require('../db');
const { ROLES } = require('../constants');
const { AppError } = require('../errors');
const User = require('./user');

const INVALID_INVITE = 'Invalid or already used invite code';
const UNKNOWN_INVITE = 'That invite code was not found. Check it letter by letter (it has 16 letters and numbers), or ask your admin for a new one.';
const USED_INVITE = 'That invite code has already been used: each code works for one person. Ask your admin for a new code.';

/** Invite codes are 16 lowercase letters and digits: phones often capitalize, autocorrect or add spaces. */
const normalizeCode = code => (typeof code === 'string' ? code.toLowerCase().replace(/[\s-]+/g, '') : '');

// Prepared statements for static invite queries
const countPendingStmt = db.prepare('SELECT COUNT(*) as count FROM invites WHERE used_at IS NULL');
const findByCodeStmt = db.prepare('SELECT * FROM invites WHERE code = ? AND used_at IS NULL');
const findAnyByCodeStmt = db.prepare('SELECT * FROM invites WHERE code = ?');
const createStmt = db.prepare('INSERT INTO invites (code, created_by, church_id, role) VALUES (?, ?, ?, ?)');
const deleteUnusedStmt = db.prepare('DELETE FROM invites WHERE id = ? AND used_at IS NULL');
const markUsedStmt = db.prepare('UPDATE invites SET used_by = ?, used_at = CURRENT_TIMESTAMP WHERE id = ?');

const listStmt = db.prepare(`
  SELECT i.id, i.code, i.created_at, i.used_at, i.role, i.church_id, c.name AS church_name,
         u.username as created_by_username, u2.username as used_by_username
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
  markUsedStmt.run(account.id, invite.id);
  return account;
});

module.exports = {
  INVALID_INVITE,
  normalizeCode,
  /** Why a code cannot be used, or null when it can. */
  problemWith: (code) => {
    const invite = findAnyByCodeStmt.get(code);
    if (!invite) return UNKNOWN_INVITE;
    return invite.used_at ? USED_INVITE : null;
  },
  countPending: () => countPendingStmt.get().count,
  findByCode: (code) => findByCodeStmt.get(code),
  create: (code, createdBy, churchId = null, role = ROLES.USER) => createStmt.run(code, createdBy, churchId, role),
  /** All invites, or one church's when `churchId` is given. */
  list: (churchId = null) => listStmt.all(churchId, churchId),
  findById: (id) => findByIdStmt.get(id),
  deleteUnused: (id) => deleteUnusedStmt.run(id),

  redeem: (code, username, passwordHash) => redeemInviteTransaction(code, username, passwordHash),
};
