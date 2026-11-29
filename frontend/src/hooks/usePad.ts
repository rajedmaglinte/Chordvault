import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * A worship pad: a soft, sustained chord on the song's key that the band plays over. It plays a
 * recording ("Angelic Pad Loop" by PhonZz, Freesound, Creative Commons 0): a 19-second seamless
 * loop of an F# major pad, shifted to each song's key (at most 6 semitones up or down). Minor keys
 * use their relative major (B minor plays the D pad), as worship pads usually do.
 *
 * Playing a recording takes almost no processing, so the phone never falls behind (no crackles or
 * dropouts, also over Bluetooth). A song change fades the old key out in half a second while the
 * new one fades in. Volume, bass and brightness are per-phone settings.
 */

export const PAD_URL = '/pads/angelic-pad-fsharp.wav';
/** The recording's key: F# major. */
const PAD_ROOT = 6;

const NOTE_INDEX: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/** The major key the pad plays for a song key ("D" -> 2, "Bm" -> 2: minor keys use their relative major); null without a key. */
export function padKeyIndex(key: string | null | undefined): number | null {
  const m = (key || '').trim().match(/^([A-G](?:#|b)?)(m(?!aj))?/);
  if (!m || NOTE_INDEX[m[1]] === undefined) return null;
  return (NOTE_INDEX[m[1]] + (m[2] ? 3 : 0)) % 12;
}

/** Semitones to shift the F# recording to a key: the nearest way, from -6 to +5. */
export function padSemitones(key: string | null | undefined): number | null {
  const idx = padKeyIndex(key);
  if (idx === null) return null;
  return ((idx - PAD_ROOT + 18) % 12) - 6;
}

/** The pad's tone, each 0 to 1 (0.5 is the recording as it is): bass and brightness. */
export interface PadTone { bass: number; bright: number }
export const DEFAULT_TONE: PadTone = { bass: 0.5, bright: 0.5 };

/** What each tone setting does: a low shelf and a high shelf, up to 9 dB either way. */
export function toneParams(t: PadTone) {
  return { bassDb: Math.round((t.bass - 0.5) * 18 * 10) / 10, brightDb: Math.round((t.bright - 0.5) * 18 * 10) / 10 };
}

interface Settings { on: boolean; volume: number; tone: PadTone }
const STORAGE_KEY = 'cv_pad';
/** Settings version: 3 is the recorded pad (older tone settings do not apply to it). */
const SETTINGS_VERSION = 3;
const DEFAULTS: Settings = { on: false, volume: 0.8, tone: DEFAULT_TONE };
const clamp01 = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const current = saved.v === SETTINGS_VERSION;
    const tone = (current && saved.tone) || {};
    return {
      on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on,
      volume: current ? clamp01(saved.volume, DEFAULTS.volume) : DEFAULTS.volume,
      tone: { bass: clamp01(tone.bass, 0.5), bright: clamp01(tone.bright, 0.5) },
    };
  } catch { return DEFAULTS; }
}

type AudioCtx = typeof AudioContext;
const audioContextClass = (): AudioCtx | null =>
  (typeof window !== 'undefined' && (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtx }).webkitAudioContext)) || null;

/** Fade-in when the pad is turned on; a song change comes in faster. */
const FADE_IN = 2.5;
const FADE_IN_SWITCH = 0.9;
/** Turning the pad off fades gently; a song change fades the old key quickly. */
const FADE_OUT = 3;
const CUT_OUT = 0.5;

/** The decoded recording, loaded once per audio output. */
const recordings = new WeakMap<BaseAudioContext, Promise<AudioBuffer | null>>();
function loadRecording(c: BaseAudioContext): Promise<AudioBuffer | null> {
  let p = recordings.get(c);
  if (!p) {
    p = fetch(PAD_URL)
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`pad ${r.status}`))))
      // The callback form also works on older Safari.
      .then(data => new Promise<AudioBuffer>((resolve, reject) => { void c.decodeAudioData(data, resolve, reject)?.catch?.(reject); }))
      .catch(() => { recordings.delete(c); return null; });
    recordings.set(c, p);
  }
  return p;
}

/** The end of the sound path: tone (bass and brightness), volume, and a safety limiter. */
interface Master { input: GainNode; volume: GainNode; bass: BiquadFilterNode; bright: BiquadFilterNode }
function makeMaster(c: AudioContext, volume: number, tone: PadTone): Master {
  const p = toneParams(tone);
  const input = c.createGain();
  const bass = c.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 200; bass.gain.value = p.bassDb;
  const bright = c.createBiquadFilter(); bright.type = 'highshelf'; bright.frequency.value = 2000; bright.gain.value = p.brightDb;
  const vol = c.createGain(); vol.gain.value = volume;
  let last: AudioNode = input.connect(bass).connect(bright).connect(vol);
  if (typeof c.createDynamicsCompressor === 'function') {
    // Only a safety net for rare peaks (when bass or brightness is turned up): it does not squeeze the sound.
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.25;
    last = last.connect(limiter);
  }
  last.connect(c.destination);
  return { input, volume: vol, bass, bright };
}

/** One key playing: the recording, looped and shifted. */
interface Voice { semitones: number; stop: (seconds: number) => void }
function playLoop(c: AudioContext, master: Master, buffer: AudioBuffer, semitones: number, fadeIn: number): Voice {
  const now = c.currentTime;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(1, now + fadeIn);
  gain.connect(master.input);
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.playbackRate.value = 2 ** (semitones / 12);
  src.connect(gain);
  // Start at a random point in the loop, so song changes do not always begin the same way.
  src.start(now, Math.random() * buffer.duration);
  let stopped = false;
  return {
    semitones,
    stop: (seconds) => {
      if (stopped) return;
      stopped = true;
      const t = c.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
      gain.gain.linearRampToValueAtTime(0.0001, t + seconds);
      try { src.stop(t + seconds + 0.05); } catch { /* already stopped */ }
      window.setTimeout(() => { try { gain.disconnect(); } catch { /* gone */ } }, (seconds + 0.2) * 1000);
    },
  };
}

/** Plays the pad for `songKey` while `on` (a per-phone choice, remembered with its volume and tone). */
export function usePad(songKey: string | null | undefined) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [audioRunning, setAudioRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<Master | null>(null);
  const voiceRef = useRef<Voice | null>(null);
  const wantedRef = useRef<number | null>(null);
  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, v: SETTINGS_VERSION })); } catch { /* private mode */ }
  }, [settings]);

  /** Creates (or wakes) the audio output; phones allow sound only after a tap, so call this from one. */
  const unlock = useCallback(() => {
    const Ctx = audioContextClass();
    if (!Ctx) return null;
    let ctx = ctxRef.current;
    if (!ctx) {
      ctx = new Ctx();
      ctxRef.current = ctx;
      const c = ctx;
      c.onstatechange = () => setAudioRunning(c.state === 'running');
      masterRef.current = makeMaster(c, settingsRef.current.volume, settingsRef.current.tone);
    }
    const c = ctx;
    void Promise.resolve(c.resume?.()).then(() => setAudioRunning(c.state === 'running')).catch(() => {});
    return c;
  }, []);

  const semitones = padSemitones(songKey);
  const playable = semitones !== null;

  // Play the key; on a song or key change fade the old one out quickly and bring the new one in;
  // fade out when turned off.
  useEffect(() => {
    const current = voiceRef.current;
    if (!settings.on || semitones === null) {
      wantedRef.current = null;
      if (current) { current.stop(FADE_OUT); voiceRef.current = null; }
      setLoading(false);
      return;
    }
    if (current?.semitones === semitones) return;
    const c = unlock();
    const master = masterRef.current;
    if (!c || !master) return;
    wantedRef.current = semitones;
    setLoading(true);
    void loadRecording(c).then((buffer) => {
      if (wantedRef.current !== semitones) return; // moved on meanwhile
      setLoading(false);
      setFailed(!buffer);
      if (!buffer) return;
      const old = voiceRef.current;
      old?.stop(CUT_OUT);
      voiceRef.current = playLoop(c, master, buffer, semitones, old ? FADE_IN_SWITCH : FADE_IN);
    });
  }, [settings.on, semitones, unlock]);

  // Volume and tone apply to the sound that is playing.
  useEffect(() => {
    const master = masterRef.current;
    const c = ctxRef.current;
    if (!master || !c) return;
    const p = toneParams(settings.tone);
    master.volume.gain.setTargetAtTime(settings.volume, c.currentTime, 0.1);
    master.bass.gain.setTargetAtTime(p.bassDb, c.currentTime, 0.15);
    master.bright.gain.setTargetAtTime(p.brightDb, c.currentTime, 0.15);
  }, [settings.volume, settings.tone]);

  useEffect(() => () => {
    voiceRef.current?.stop(CUT_OUT);
    const c = ctxRef.current;
    // Leaving the player: a quick fade, then the audio closes.
    if (c) window.setTimeout(() => { void c.close?.().catch(() => {}); }, (CUT_OUT + 0.3) * 1000);
  }, []);

  const setOn = useCallback((on: boolean) => {
    if (on) unlock();
    setSettings(s => ({ ...s, on }));
  }, [unlock]);

  return {
    on: settings.on,
    volume: settings.volume,
    tone: settings.tone,
    /** The recording is loading (the first time only). */
    loading,
    /** The recording could not be loaded (for example offline before it was ever downloaded). */
    failed,
    playable,
    audioRunning,
    supported: !!audioContextClass(),
    setOn,
    setVolume: (volume: number) => setSettings(s => ({ ...s, volume })),
    setTone: (patch: Partial<PadTone>) => setSettings(s => ({ ...s, tone: { ...s.tone, ...patch } })),
    resetTone: () => setSettings(s => ({ ...s, tone: DEFAULT_TONE })),
    unlock,
  };
}

export type Pad = ReturnType<typeof usePad>;
