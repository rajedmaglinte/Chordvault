const test = require('node:test');
const assert = require('node:assert/strict');
const { user, serve } = require('./helpers/app');
const { createAuthRouter } = require('../routes/auth');
const { createAdminRouter } = require('../routes/admin');

// Invited people type codes on phones: capitals, autocorrect and spaces must not lock them out,
// and when a code really cannot be used they need to know why.

const admin = user('invite-admin', 'admin');

test('invite codes work however a phone types them, and failures say why', async (t) => {
  const call = await serve(t, app => { app.use('/api/auth', createAuthRouter()); app.use('/api', createAdminRouter()); });
  const json = async r => ({ status: r.status, body: await r.json() });
  const newCode = async () => (await json(await call('/api/admin/invites', { method: 'POST', token: admin.token, body: { role: 'user' } }))).body.code;
  const redeem = (code, username) => call('/api/auth/redeem-invite', { method: 'POST', body: { code, username, password: 'secret12' } }).then(json);

  const a = await newCode();
  const shouted = (await redeem(` ${a.slice(0, 1).toUpperCase()}${a.slice(1, 8).toUpperCase()} ${a.slice(8)} `, 'maria'));
  assert.equal(shouted.status, 200, JSON.stringify(shouted.body)); // capitals and spaces are fine

  const used = await redeem(a, 'jose');
  assert.equal(used.status, 400);
  assert.match(used.body.error, /already been used/);

  const unknown = await redeem('0000000000000000', 'jose');
  assert.match(unknown.body.error, /not found/);

  const b = await newCode();
  assert.equal((await redeem(`${b.slice(0, 4)}-${b.slice(4, 8)}-${b.slice(8)}`, 'jose')).status, 200); // dashes too
});

test('a reusable code lets several people join, up to its limit, until it expires or is ended', async (t) => {
  const { db } = require('./helpers/app');
  const call = await serve(t, app => { app.use('/api/auth', createAuthRouter()); app.use('/api', createAdminRouter()); });
  const json = async r => ({ status: r.status, body: await r.json() });
  const make = body => call('/api/admin/invites', { method: 'POST', token: admin.token, body }).then(json);
  const redeem = (code, username) => call('/api/auth/redeem-invite', { method: 'POST', body: { code, username, password: 'secret12' } }).then(json);

  // Three people with one code; the fourth is told it is full.
  const team = await make({ role: 'user', max_uses: 3, expires_in_days: 7 });
  assert.equal(team.status, 200);
  for (const name of ['team-ana', 'team-ben', 'team-cai']) assert.equal((await redeem(team.body.code, name)).status, 200);
  const fourth = await redeem(team.body.code, 'team-dan');
  assert.match(fourth.body.error, /full/);

  // The list shows how many joined, and who.
  const list = (await json(await call('/api/admin/invites', { token: admin.token }))).body;
  const row = list.find(i => i.code === team.body.code);
  assert.equal(row.use_count, 3);
  assert.equal(row.max_uses, 3);
  assert.equal(row.joined, 'team-ana, team-ben, team-cai');
  assert.ok(row.expires_at && row.used_at);

  // Expired codes say so.
  const old = await make({ role: 'user', max_uses: 10, expires_in_days: 1 });
  db.prepare("UPDATE invites SET expires_at = datetime('now', '-1 hour') WHERE code = ?").run(old.body.code);
  assert.match((await redeem(old.body.code, 'late-eve')).body.error, /expired/);

  // An admin ends a code early: those who joined stay, no one else can join.
  const open = await make({ role: 'user', max_uses: 10 });
  assert.equal((await redeem(open.body.code, 'early-fay')).status, 200);
  const id = (await json(await call('/api/admin/invites', { token: admin.token }))).body.find(i => i.code === open.body.code).id;
  assert.equal((await json(await call(`/api/admin/invites/${id}`, { method: 'DELETE', token: admin.token }))).body.result, 'ended');
  assert.match((await redeem(open.body.code, 'after-gus')).body.error, /ended/);

  // A code shared in a group chat must not hand out admin rights.
  const owner = user('invite-owner', 'owner');
  const refused = await call('/api/admin/invites', { method: 'POST', token: owner.token, body: { role: 'admin', max_uses: 5 } }).then(json);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Only member invites/);
  assert.equal((await make({ role: 'user', max_uses: 0 })).status, 400);
  assert.equal((await make({ role: 'user', expires_in_days: 0 })).status, 400);
});

test('team codes belong to one church: people join that church, and other churches cannot see or end them', async (t) => {
  const { db } = require('./helpers/app');
  const Church = require('../lib/models/church');
  const jwt = require('jsonwebtoken');
  const call = await serve(t, app => { app.use('/api/auth', createAuthRouter()); app.use('/api', createAdminRouter()); });
  const json = async r => ({ status: r.status, body: await r.json() });
  const grace = Church.create('Grace Church (invite test)').id;
  const graceAdminId = db.prepare("INSERT INTO users (username, password_hash, role, church_id) VALUES ('grace-admin', 'x', 'admin', ?)").run(grace).lastInsertRowid;
  const graceAdmin = { token: jwt.sign({ id: graceAdminId }, process.env.JWT_SECRET) };

  // Grace's admin makes a team code; everyone who uses it joins Grace Church.
  const { code } = (await json(await call('/api/admin/invites', { method: 'POST', token: graceAdmin.token, body: { role: 'user', max_uses: 10 } }))).body;
  const joined = (await json(await call('/api/auth/redeem-invite', { method: 'POST', body: { code, username: 'grace-member', password: 'secret12' } }))).body;
  assert.equal(joined.church_id, grace);

  // Another church's admin does not see it and cannot end it, even by id.
  const otherList = (await json(await call('/api/admin/invites', { token: admin.token }))).body;
  assert.equal(otherList.some(i => i.code === code), false);
  const id = db.prepare('SELECT id FROM invites WHERE code = ?').get(code).id;
  assert.equal((await call(`/api/admin/invites/${id}`, { method: 'DELETE', token: admin.token })).status, 404);
  // A Grace admin cannot make codes for another church either.
  const mine = (await json(await call('/api/admin/invites', { method: 'POST', token: graceAdmin.token, body: { role: 'user', church_id: Church.defaultId() } }))).body;
  assert.equal(db.prepare('SELECT church_id FROM invites WHERE code = ?').get(mine.code).church_id, grace);
});
