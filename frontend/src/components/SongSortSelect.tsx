import { Group, NativeSelect, Text } from '@mantine/core';
import type { SongSort } from '../types/offline';

export const SONG_SORTS: { value: SongSort; label: string }[] = [
  { value: 'az', label: 'A–Z' },
  { value: 'za', label: 'Z–A' },
  { value: 'recent', label: 'Recently added' },
];

export const asSongSort = (v: string | null | undefined): SongSort => (v === 'za' || v === 'recent' ? v : 'az');

/** How the song list is ordered. With a search, the best matches still come first. */
export function SongSortSelect({ value, onChange }: { value: SongSort; onChange: (sort: SongSort) => void }) {
  return (
    <Group gap={8} justify="flex-end" wrap="nowrap" mt={-8} mb={12}>
      <Text component="label" htmlFor="song-sort" size="sm" c="dimmed">Sort</Text>
      <NativeSelect id="song-sort" size="xs" value={value} onChange={e => onChange(asSongSort(e.currentTarget.value))}
        data={SONG_SORTS} w={150} />
    </Group>
  );
}
