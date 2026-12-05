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
