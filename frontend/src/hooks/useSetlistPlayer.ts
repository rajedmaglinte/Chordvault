import { useOfflineActivity } from '../context/OfflineContext';
import { useState, useCallback } from 'react';
import { useTimeout, useWindowEvent } from '@mantine/hooks';
import { useSetlistLoader } from './useSetlistLoader';
import { useEntryKeySave } from './useEntryKeySave';
import { setlistPlayHash, parsePlayHash, replaceHash, type Navigate } from '../lib/routes';
import type { SetlistEntry } from '../types';

interface UseSetlistPlayerOptions {
  setlistId: number | string;
  isLocal?: boolean;
  initialIndex?: number;
  navigate: Navigate;
  onNavigate?: () => void;
}

export function useSetlistPlayer({
  setlistId,
  isLocal,
  initialIndex,
  navigate,
  onNavigate,
}: UseSetlistPlayerOptions) {
  useOfflineActivity(true);
  const { setlist, setSetlist, loadError, savedTargetKeys, markSaved } = useSetlistLoader({ setlistId, isLocal, navigate });
  const [index, setIndex] = useState(initialIndex || 0);

  const entry: SetlistEntry | null = setlist?.entries[index] || null;
  const total = setlist?.entries.length || 0;
  const { isModified, saveOnline, saveLocal } = useEntryKeySave({ setlist, entry, savedTargetKeys, markSaved });

  // Scroll once React has rendered the new song; cleared on unmount.
  const { clear: clearScroll, start: startScroll } = useTimeout(() => {
    window.scrollTo(0, 0);
    document.querySelector('.chord-sheet-wrap')?.scrollTo(0, 0);
  }, 40);

  const goTo = useCallback((newIdx: number) => {
    if (!setlist) return;

    if (newIdx < 0 || newIdx >= setlist.entries.length) {
      // Revert URL to current valid index
      if (!setlist.isLocal) replaceHash(setlistPlayHash(setlistId, index));
      return;
    }

    setIndex(newIdx);
    onNavigate?.();

    if (!setlist.isLocal) replaceHash(setlistPlayHash(setlistId, newIdx));
    clearScroll();
    startScroll();
  }, [setlist, onNavigate, setlistId, index, clearScroll, startScroll]);

  useWindowEvent('hashchange', () => {
    const play = parsePlayHash(location.hash);
    if (play && play.id === String(setlistId) && play.index !== index) goTo(play.index);
  });

  const prev = useCallback(() => goTo(index - 1), [goTo, index]);
  const next = useCallback(() => goTo(index + 1), [goTo, index]);

  const updateEntry = useCallback((updates: Partial<SetlistEntry>) => {
    setSetlist((prev) => {
      if (!prev) return null;
      const newEntries = [...prev.entries];
      newEntries[index] = { ...newEntries[index], ...updates };
      return { ...prev, entries: newEntries };
    });
  }, [index, setSetlist]);

  /** Keys the leader set (entry id -> key, null for the song's own), applied to any song in the setlist. */
  const applyKeys = useCallback((keys: Record<string, string | null>) => {
    const changed = Object.entries(keys);
    if (!changed.length) return;
    setSetlist((prev) => {
      if (!prev) return prev;
      let touched = false;
      const entries = prev.entries.map((e) => {
        const id = String(e.entry_id);
        if (!(id in keys) || (e.target_key ?? null) === keys[id]) return e;
        touched = true;
        return { ...e, target_key: keys[id] };
      });
      return touched ? { ...prev, entries } : prev;
    });
    changed.forEach(([id, key]) => markSaved(id, key));
  }, [setSetlist, markSaved]);

  /** Tempos the leader set (entry id -> bpm and beats), applied to any song in the setlist. */
  const applyTempos = useCallback((tempos: Record<string, { bpm: number | null; beats: number | null }>) => {
    if (!Object.keys(tempos).length) return;
    setSetlist((prev) => {
      if (!prev) return prev;
      let touched = false;
      const entries = prev.entries.map((e) => {
        const t = tempos[String(e.entry_id)];
        if (!t || ((e.metronome_bpm ?? null) === t.bpm && (e.metronome_beats ?? null) === t.beats)) return e;
        touched = true;
        return { ...e, metronome_bpm: t.bpm, metronome_beats: t.beats };
      });
      return touched ? { ...prev, entries } : prev;
    });
  }, [setSetlist]);

  const exit = useCallback(() => {
    if (setlist) { navigate('setlist-edit', { id: String(setlist.id) }); }
  }, [setlist, navigate]);

  return { loadError, setlist, entry, index, total, goTo, prev, next, exit, updateEntry, applyKeys, applyTempos, isModified, saveOnline, saveLocal };
}
