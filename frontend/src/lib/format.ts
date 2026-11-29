import type { SongVersion } from '../types';

/** SQLite CURRENT_TIMESTAMP is UTC without a zone; read it as UTC. */
export function parseDbTime(s: string): Date {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
}

export const formatDbDate = (s: string | null | undefined) => (s ? parseDbTime(s).toLocaleDateString() : '');

export const formatTimestamp = (ms: number) => new Date(ms).toLocaleString();

export const formatSongCount = (count: number, t: (key: string) => string) =>
  `${count} ${count !== 1 ? t('admin.songPlural') : t('admin.song')}`;

/** "Ver 2 · @guitar", like the versions of a song on a chord site (▶ when it has a YouTube link). */
export const versionLabel = (version: Pick<SongVersion, 'username' | 'youtube_url' | 'recommended'>, index: number) =>
  `Ver ${index + 1} \u00b7 @${version.username}${version.youtube_url ? ' \u25b6' : ''}${version.recommended ? ' \u00b7 \u2605 Recommended' : ''}`;
