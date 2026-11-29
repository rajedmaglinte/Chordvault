const test = require('node:test');
const assert = require('node:assert/strict');
const { db, user, serve } = require('./helpers/app');
const { createSongsRouter } = require('../routes/songs');
const Church = require('../lib/models/church');
const User = require('../lib/models/user');
const jwt = require('jsonwebtoken');

// Anyone may publish a version; each church's admins recommend the one their members should use.

const admin = user('rec-admin', 'admin');
const member = user('rec-member');
const writer = user('rec-writer');
const song = (body) => ({ content: `{title: Way Maker}\n{x_language: en}\n[G]${body}` });

function otherChurchUser(name, role) {
  const { id } = User.create(name, 'unused', role, Church.create('Other Church').id);
  return { id, token: jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '1h' }) };
}

test('an admin recommends a version for their church', async (t) => {
  const call = await serve(t, app => app.use('/api', createSongsRouter()));
  const json = async r => ({ status: r.status, body: await r.json() });
  const original = (await json(await call('/api/songs', { method: 'POST', token: admin.token, body: song('original') }))).body;
  const version = (await json(await call(`/api/songs/${original.id}/version`, { method: 'POST', token: writer.token, body: song('better chords') }))).body;

  // Members cannot recommend.
  assert.equal((await call(`/api/songs/${version.id}/recommend`, { method: 'PUT', token: member.token })).status, 403);

  assert.equal((await call(`/api/songs/${version.id}/recommend`, { method: 'PUT', token: admin.token })).status, 200);

  // The church sees the recommended version marked, and the song list opens it.
  const versions = (await json(await call(`/api/songs/${original.id}/versions`, { token: member.token }))).body;
  const list = Array.isArray(versions) ? versions : versions.versions;
  assert.deepEqual(list.map(v => v.recommended), [false, true]);
  assert.equal((await json(await call(`/api/songs/${version.id}`, { token: member.token }))).body.recommended, true);
  const listed = (await json(await call('/api/songs/public', { token: member.token }))).body;
  const rows = Array.isArray(listed) ? listed : listed.songs;
  assert.equal(rows.find(r => r.title === 'Way Maker').id, version.id);
  assert.equal(rows.find(r => r.title === 'Way Maker').recommended, 1);

  // Another church is not affected.
  const outsider = otherChurchUser('rec-outsider', 'admin');
  assert.equal((await json(await call(`/api/songs/${version.id}`, { token: outsider.token }))).body.recommended, false);

  // Recommending another version replaces it; one per song per church.
  await call(`/api/songs/${original.id}/recommend`, { method: 'PUT', token: admin.token });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM song_recommendations').get().n, 1);
  assert.equal((await json(await call(`/api/songs/${version.id}`, { token: member.token }))).body.recommended, false);

  // Removing it, and the history log keeps track.
  assert.equal((await call(`/api/songs/${original.id}/recommend`, { method: 'DELETE', token: admin.token })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM song_recommendations').get().n, 0);
  const actions = db.prepare("SELECT action FROM activity_log WHERE action LIKE 'song.%recommended' ORDER BY id").all().map(r => r.action);
  assert.deepEqual(actions, ['song.recommended', 'song.recommended', 'song.unrecommended']);
});
