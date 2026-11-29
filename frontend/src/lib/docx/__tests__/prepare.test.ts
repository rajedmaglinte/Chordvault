import { describe, it, expect } from 'vitest';
import { prepareFiles } from '../prepare';
import { makeDocx, makeZip } from './makeDocx';

const file = (name: string, data: Uint8Array) => new File([data as BlobPart], name);

describe('preparing an import', () => {
  it('reads a zip of ChordPro songs (and Word documents) in one go', async () => {
    const zip = makeZip({
      'Songs/Way Maker.cho': '{title: Way Maker}\n{x_language: en}\n[G]You are here',
      'Songs/Pista.cho': '﻿{title: Pista}\n{x_language: tl}\n[D]Pista',
      'Songs/Old.docx': makeDocx(['OLD SONG', 'Verse', 'G', 'Hello']),
      'Songs/._Pista.cho': 'junk',
    });
    const songs = await prepareFiles([file('songs.zip', zip)]);
    expect(songs.map(s => [s.title, s.language, !!s.error])).toEqual([
      ['Way Maker', 'en', false], ['Pista', 'tl', false], ['Old Song', 'en', false],
    ]);
    expect(songs[1].content.startsWith('{title: Pista}')).toBe(true);
  });

  it('says so when a zip has no songs', async () => {
    const [only] = await prepareFiles([file('x.zip', makeZip({ 'a.png': 'x' }))]);
    expect(only.error).toMatch(/No song files/);
  });
});
