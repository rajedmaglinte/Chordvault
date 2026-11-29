import { useCallback, useEffect, useRef, useState } from 'react';

export const MIN_BPM = 30;
export const MAX_BPM = 250;
export const clampBpm = (bpm: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));

interface Settings { sound: boolean; volume: number }
const STORAGE_KEY = 'cv_metronome';
const DEFAULTS: Settings = { sound: true, volume: 0.7 };

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { sound: typeof saved.sound === 'boolean' ? saved.sound : DEFAULTS.sound, volume: typeof saved.volume === 'number' ? saved.volume : DEFAULTS.volume };
  } catch { return DEFAULTS; }
}

type AudioCtx = typeof AudioContext;
const audioContextClass = (): AudioCtx | null =>
  (typeof window !== 'undefined' && (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtx }).webkitAudioContext)) || null;

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_S = 0.12;

/**
 * A metronome on the Web Audio clock: notes are scheduled slightly ahead so timing stays steady
 * even when the page is busy. Tempo and beats per bar come from the song (or its setlist entry);
 * only sound and volume are personal settings. `beat` (0-based, -1 when stopped) drives the light.
 */
export function useMetronome(songBpm: number | null | undefined, beatsPerBar: number | null | undefined = 4, songKey?: string | number,
  { alwaysSound = false }: { alwaysSound?: boolean } = {}) {
  const beats = beatsPerBar && beatsPerBar > 1 ? beatsPerBar : 4;
  const [bpm, setBpmState] = useState(() => clampBpm(songBpm || 80));
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState(-1);
  /** When beat 1 of the running metronome sounded (Date.now() ms), so a leader can share it. */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  /** The phone lets this page play sound (some only after a tap on the page). */
  const [audioRunning, setAudioRunning] = useState(false);
  /** Running in step with a live leader: tempo changes come from the leader, not the song. */
  const syncedRef = useRef(false);
  const runningRef = useRef(false);
  const [settings, setSettings] = useState<Settings>(loadSettings);

  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const nextTimeRef = useRef(0);
  const beatRef = useRef(0);
  const bpmRef = useRef(bpm);
  const settingsRef = useRef(settings);
  // Outside a setlist (the song page) the metronome keeps its own rules: it always clicks when
  // started, at the standard volume; the setlist's sound choice and volume do not apply.
  const alwaysSoundRef = useRef(alwaysSound);
  useEffect(() => { alwaysSoundRef.current = alwaysSound; }, [alwaysSound]);
  const beatsRef = useRef(beats);
  useEffect(() => { beatsRef.current = beats; }, [beats]);
  const visualTimers = useRef<number[]>([]);

  useEffect(() => { bpmRef.current = bpm; }, [bpm]);
  useEffect(() => {
    settingsRef.current = settings;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  }, [settings]);

  const click = useCallback((ctx: AudioContext, time: number, accent: boolean) => {
    const own = alwaysSoundRef.current;
    const sound = own || settingsRef.current.sound;
    const volume = own ? DEFAULTS.volume : settingsRef.current.volume;
    if (!sound || volume <= 0) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = accent ? 1500 : 1000;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }, []);

  const stop = useCallback(() => {
    if (timerRef.current !== undefined) window.clearInterval(timerRef.current);
    timerRef.current = undefined;
    visualTimers.current.forEach(t => window.clearTimeout(t));
    visualTimers.current = [];
    runningRef.current = false;
    syncedRef.current = false;
    setRunning(false);
    setBeat(-1);
    setStartedAt(null);
  }, []);

  /** Creates (or wakes) the audio output. Phones allow sound only after a tap, so call this from one. */
  const unlock = useCallback(() => {
    const Ctx = audioContextClass();
    if (!Ctx) return null;
    const ctx = ctxRef.current ?? new Ctx();
    if (!ctxRef.current) {
      ctxRef.current = ctx;
      ctx.onstatechange = () => setAudioRunning(ctx.state === 'running');
    }
    void Promise.resolve(ctx.resume?.()).then(() => setAudioRunning(ctx.state === 'running')).catch(() => {});
    return ctx;
  }, []);

  /**
   * Starts now, or in step with a metronome whose beat 1 sounded at `alignTo` (Date.now() ms), at
   * `tempo`/`bars` when given (a live leader's) instead of the song's.
   */
  const begin = useCallback((alignTo?: number, tempo?: number, bars?: number) => {
    const ctx = unlock();
    if (!ctx) return;
    if (timerRef.current !== undefined) window.clearInterval(timerRef.current);
    visualTimers.current.forEach(t => window.clearTimeout(t));
    visualTimers.current = [];
    if (tempo) { bpmRef.current = clampBpm(tempo); setBpmState(bpmRef.current); }
    if (bars && bars > 0) beatsRef.current = bars;
    const beatLen = 60 / bpmRef.current;
    syncedRef.current = alignTo !== undefined;
    if (alignTo === undefined) {
      beatRef.current = 0;
      nextTimeRef.current = ctx.currentTime + 0.06;
      setStartedAt(Date.now() + 60);
    } else {
      // Seconds since the leader's beat 1; the next whole beat after a short margin is ours.
      const elapsed = (Date.now() - alignTo) / 1000;
      const n = Math.max(0, Math.ceil((elapsed + 0.05) / beatLen));
      beatRef.current = n % beatsRef.current;
      nextTimeRef.current = ctx.currentTime + (n * beatLen - elapsed);
      setStartedAt(alignTo);
    }
    const schedule = () => {
      while (nextTimeRef.current < ctx.currentTime + SCHEDULE_AHEAD_S) {
        const n = beatRef.current;
        const at = nextTimeRef.current;
        click(ctx, at, n === 0);
        const delay = Math.max(0, (at - ctx.currentTime) * 1000);
        visualTimers.current.push(window.setTimeout(() => setBeat(n), delay));
        if (visualTimers.current.length > 32) visualTimers.current.splice(0, 16);
        nextTimeRef.current += 60 / bpmRef.current;
        beatRef.current = (n + 1) % beatsRef.current;
      }
    };
    schedule();
    timerRef.current = window.setInterval(schedule, LOOKAHEAD_MS);
    runningRef.current = true;
    setRunning(true);
  }, [click, unlock]);

  const start = useCallback(() => begin(), [begin]);
  const startAt = useCallback((alignTo: number, tempo: number, bars: number) => begin(alignTo, tempo, bars), [begin]);
  const toggle = useCallback(() => (running ? stop() : start()), [running, start, stop]);
  const update = useCallback((patch: Partial<Settings>) => setSettings(s => ({ ...s, ...patch })), []);

  // A new song brings its own tempo: stop so a wrong tempo never carries over. A new tempo for the
  // same song (the leader adjusting it) keeps a running metronome going at the new tempo.
  const lastSongKey = useRef(songKey);
  useEffect(() => {
    const sameSong = lastSongKey.current === songKey;
    lastSongKey.current = songKey;
    const wasRunning = runningRef.current && !syncedRef.current;
    if (!(sameSong && syncedRef.current)) stop();
    bpmRef.current = clampBpm(songBpm || 80);
    beatsRef.current = beats;
    setBpmState(bpmRef.current);
    if (sameSong && wasRunning && songKey !== undefined) begin();
  }, [songBpm, beats, songKey, stop, begin]);

  useEffect(() => () => {
    stop();
    void ctxRef.current?.close?.().catch(() => {});
  }, [stop]);

  return {
    bpm, running, beat, startedAt, audioRunning, hasTempo: !!songBpm,
    beatsPerBar: beats, sound: settings.sound, volume: settings.volume,
    supported: !!audioContextClass(),
    start, startAt, stop, toggle, unlock,
    setSound: (on: boolean) => update({ sound: on }),
    setVolume: (v: number) => update({ volume: v }),
  };
}

export type Metronome = ReturnType<typeof useMetronome>;
