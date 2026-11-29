const test = require('node:test');
const assert = require('node:assert/strict');
const { db, user, serve } = require('./helpers/app');
const { createSongsRouter } = require('../routes/songs');

// Several Word files of the same song become one song with versions, like a chord site;
// different songs that merely share a title stay apart.

const admin = user('importer', 'admin');
const song = (title, body, artist) => ({ content: `{title: ${title}}\n${artist ? `{artist: ${artist}}\n` : ''}{x_language: en}\n[G]${body}` });

test('same-title songs are grouped as versions on import', async (t) => {
  const call = await serve(t, app => app.use('/api', createSongsRouter()));
  const first = await (await call('/api/songs', { method: 'POST', token: admin.token, body: song('Way Maker', 'original') })).json();

  const res = await (await call('/api/songs/import', { method: 'POST', token: admin.token, body: { songs: [
    song('WAY MAKER', 'from the youth doc'),
    song('Way Maker!', 'from the 2019 doc'),
    song('Holy', 'one', 'Artist A'),
    song('Holy', 'two', 'Artist B'),
    song('Holy', 'three', 'Artist A'),
    song('Salamat Salamat', 'new song'),
  ] } })).json();

  assert.equal(res.imported, 6);
  assert.equal(res.versions, 3); // two Way Makers + the second Artist A "Holy"

  const families = db.prepare(`SELECT COALESCE(parent_id, id) AS root, COUNT(*) AS n, MIN(title) AS title
    FROM songs WHERE status = 'active' GROUP BY root ORDER BY root`).all();
  const byTitle = Object.fromEntries(families.map(f => [`${f.title}#${f.root}`, f.n]));
  assert.equal(families.find(f => f.root === first.id).n, 3);
  assert.deepEqual(families.filter(f => /holy/i.test(f.title)).map(f => f.n).sort(), [1, 2]);
  assert.ok(Object.keys(byTitle).some(k => k.startsWith('Salamat Salamat')));

  // The list shows one entry per song, with its number of versions.
  const list = await (await call('/api/songs/public', { token: admin.token })).json();
  const rows = Array.isArray(list) ? list : list.songs;
  assert.equal(rows.filter(r => /way maker/i.test(r.title)).length, 1);
  assert.equal(rows.find(r => /way maker/i.test(r.title)).version_count, 3);
});
