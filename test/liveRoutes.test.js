/* global AbortController, TextDecoder */
process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { db } = require('../lib/db');
const { createLiveRouter, closeLiveStreams } = require('../routes/live');
const { errorHandler } = require('../lib/errors');

const Church = require('../lib/models/church');
const church = Church.defaultId();
const otherChurch = Church.create('Other Church').id;
const addUser = (name, role = 'user', churchId = church) =>
  db.prepare('INSERT INTO users (username, password_hash, role, church_id) VALUES (?, ?, ?, ?)').run(name, 'x', role, churchId).lastInsertRowid;
const leaderId = addUser('leader');
const memberId = addUser('member');
const adminId = addUser('boss', 'admin');
const otherAdminId = addUser('elsewhere', 'admin', otherChurch);
const publicId = db.prepare("INSERT INTO setlists (user_id, name, visibility) VALUES (?, 'Sunday', 'public')").run(leaderId).lastInsertRowid;
const privateId = db.prepare("INSERT INTO setlists (user_id, name, visibility) VALUES (?, 'Mine', 'private')").run(leaderId).lastInsertRowid;
const tokenFor = id => jwt.sign({ id }, process.env.JWT_SECRET);

const app = express();
app.use(express.json());
app.use('/api/live', createLiveRouter());
app.use(errorHandler);
const server = app.listen(0);
server.unref();
test.after(() => { closeLiveStreams(); server.close(); });

const url = path => `http://127.0.0.1:${server.address().port}/api/live${path}`;
const lead = (id, body, userId = leaderId) => fetch(url(`/${id}`), {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenFor(userId)}` },
  body: JSON.stringify(body),
});

/** Opens a stream and returns a function that resolves with the next event matching `pred`. */
async function listen(id, userId = memberId) {
  const ctrl = new AbortController();
  const res = await fetch(url(`/${id}/stream`), { signal: ctrl.signal, headers: { authorization: `Bearer ${tokenFor(userId)}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const next = async (pred = () => true) => {
    for (;;) {
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const data = chunk.split('\n').find(l => l.startsWith('data: '));
        if (data) { const ev = JSON.parse(data.slice(6)); if (pred(ev)) return ev; }
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      buf += decoder.decode(value, { stream: true });
    }
  };
  return { next, close: () => ctrl.abort() };
}

test('a follower gets the current state, then every leader move', async () => {
  const f = await listen(publicId);
  const first = await f.next();
  assert.equal(first.active, false);
  assert.equal(first.listeners, 1);

  assert.equal((await lead(publicId, { index: 2, section: 1 })).status, 200);
  const moved = await f.next(ev => ev.active);
  assert.deepEqual([moved.index, moved.section, moved.leader], [2, 1, 'leader']);

  await lead(publicId, { active: false });
  assert.equal((await f.next(ev => !ev.active)).active, false);
  f.close();
});

test('a late joiner sees where the leader already is', async () => {
  await lead(publicId, { index: 3, section: -1 });
  const f = await listen(publicId);
  const ev = await f.next();
  assert.deepEqual([ev.active, ev.index, ev.section], [true, 3, -1]);
  f.close();
  await lead(publicId, { active: false });
});

test('an admin of another church may not lead', async () => {
  assert.equal((await lead(publicId, { index: 0 }, otherAdminId)).status, 403);
});

test('only the owner or an admin may lead', async () => {
  assert.equal((await lead(publicId, { index: 0 }, memberId)).status, 403);
  assert.equal((await lead(publicId, { index: 0 }, adminId)).status, 200);
  const anon = await fetch(url(`/${publicId}`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"index":0}' });
  assert.equal(anon.status, 401);
});

test('following needs a signed-in member of the same church', async () => {
  assert.equal((await fetch(url(`/${publicId}/stream`))).status, 401);
  const other = await fetch(url(`/${publicId}/stream`), { headers: { authorization: `Bearer ${tokenFor(otherAdminId)}` } });
  assert.equal(other.status, 404);
});

test('private setlists cannot go live', async () => {
  assert.equal((await fetch(url(`/${privateId}/stream`), { headers: { authorization: `Bearer ${tokenFor(memberId)}` } })).status, 404);
  assert.equal((await lead(privateId, { index: 0 })).status, 404);
});

test('bad positions are rejected', async () => {
  assert.equal((await lead(publicId, { index: -1 })).status, 400);
  assert.equal((await lead(publicId, { index: 1.5 })).status, 400);
  assert.equal((await lead(publicId, { index: 0, section: -5 })).status, 400);
});

test('the leader\'s metronome reaches followers with the server clock, and stops with the session', async () => {
  const metro = (body, userId = leaderId) => fetch(url(`/${publicId}/metronome`), {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenFor(userId)}` }, body: JSON.stringify(body),
  });
  await lead(publicId, { active: false });
  assert.equal((await metro({ running: true, bpm: 90, beats: 4, startedAt: Date.now() })).status, 409); // not live yet
  await lead(publicId, { index: 1, section: 2 });
  const f = await listen(publicId);
  const first = await f.next(ev => ev.active);
  assert.equal(typeof first.now, 'number');
  assert.ok(Math.abs(first.now - Date.now()) < 5000);

  assert.equal((await metro({ running: true, bpm: 90, beats: 4, startedAt: Date.now() }, memberId)).status, 403);
  assert.equal((await metro({ running: true, bpm: 999, beats: 4, startedAt: Date.now() })).status, 400);
  const startedAt = Date.now() + 100;
  const sent = await (await metro({ running: true, bpm: 92, beats: 3, startedAt })).json();
  const ev = await f.next(e => e.metronome);
  assert.deepEqual(ev.metronome, { bpm: 92, beats: 3, startedAt });
  assert.equal(ev.seq, sent.seq);
  assert.equal(ev.seq, first.seq); // screens do not jump when only the metronome changes

  await metro({ running: false });
  assert.equal((await f.next(e => !e.metronome)).metronome, null);
  await metro({ running: true, bpm: 92, beats: 3, startedAt });
  await f.next(e => e.metronome);
  await lead(publicId, { active: false });
  const ended = await f.next(e => !e.active);
  assert.equal(ended.metronome, null);
  f.close();
});

test('the leader changes a key: saved in the setlist, remembered for the leader, sent to every phone', async () => {
  const songId = db.prepare("INSERT INTO songs (user_id, title, content, key, visibility) VALUES (?, 'Key Song', '{title: Key Song}\n[G]x', 'G', 'public')").run(leaderId).lastInsertRowid;
  const entryId = db.prepare('INSERT INTO setlist_songs (setlist_id, song_id, position) VALUES (?, ?, 0)').run(publicId, songId).lastInsertRowid;
  const setKey = (body, userId = leaderId) => fetch(url(`/${publicId}/key`), {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenFor(userId)}` }, body: JSON.stringify(body),
  });
  const f = await listen(publicId);
  await f.next();

  assert.equal((await setKey({ entry_id: entryId, target_key: 'A' }, memberId)).status, 403);
  assert.equal((await setKey({ entry_id: entryId, target_key: 'H#' })).status, 400);
  assert.equal((await setKey({ entry_id: 999999, target_key: 'A' })).status, 404);

  assert.equal((await setKey({ entry_id: entryId, target_key: 'A' })).status, 200);
  assert.equal((await f.next(e => e.keys?.[entryId] === 'A')).keys[entryId], 'A');
  assert.equal(db.prepare('SELECT target_key FROM setlist_songs WHERE id = ?').get(entryId).target_key, 'A');
  assert.equal(db.prepare('SELECT target_key FROM user_song_prefs WHERE user_id = ? AND song_id = ?').get(leaderId, songId).target_key, 'A');

  // An admin of the church may change it too (they can lead); back to the song's own key with null.
  assert.equal((await setKey({ entry_id: entryId, target_key: null }, adminId)).status, 200);
  assert.equal((await f.next(e => e.keys && e.keys[entryId] === null)).keys[entryId], null);
  assert.equal(db.prepare('SELECT target_key FROM setlist_songs WHERE id = ?').get(entryId).target_key, null);
  f.close();
});

test('the leader sets a song\'s tempo: saved in the setlist, remembered, sent to every phone', async () => {
  const songId = db.prepare("INSERT INTO songs (user_id, title, content, visibility) VALUES (?, 'Tempo Song', '{title: Tempo Song}\n[G]x', 'public')").run(leaderId).lastInsertRowid;
  const entryId = db.prepare('INSERT INTO setlist_songs (setlist_id, song_id, position) VALUES (?, ?, 5)').run(publicId, songId).lastInsertRowid;
  const setTempo = (body, userId = leaderId) => fetch(url(`/${publicId}/tempo`), {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenFor(userId)}` }, body: JSON.stringify(body),
  });
  const f = await listen(publicId);
  await f.next();
  assert.equal((await setTempo({ entry_id: entryId, bpm: 90, beats: 4 }, memberId)).status, 403);
  assert.equal((await setTempo({ entry_id: entryId, bpm: 10, beats: 4 })).status, 400);
  assert.equal((await setTempo({ entry_id: entryId, bpm: 90, beats: 5 })).status, 400);
  assert.equal((await setTempo({ entry_id: entryId, bpm: 96, beats: 3 })).status, 200);
  assert.deepEqual((await f.next(e => e.tempos?.[entryId])).tempos[entryId], { bpm: 96, beats: 3 });
  assert.deepEqual({ ...db.prepare('SELECT metronome_bpm, metronome_beats FROM setlist_songs WHERE id = ?').get(entryId) }, { metronome_bpm: 96, metronome_beats: 3 });
  assert.equal(db.prepare('SELECT metronome_bpm FROM user_song_prefs WHERE user_id = ? AND song_id = ?').get(leaderId, songId).metronome_bpm, 96);
  f.close();
});
