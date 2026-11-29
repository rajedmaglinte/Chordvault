import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * A worship pad: a soft, dark, breathy sound on the song's key that the band plays over, in a big
 * room. Made here with Web Audio (no recordings), as chosen from the samples ("Air pad, dark and
 * gentle"): soft air (noise) through narrow filters on the key note, the low note an octave down
 * and, quietly, the note an octave up, so only those notes ring through, like breath or wind;
 * nothing high or sharp (a low high-cut), no buzzing wave (so no hum), and a long reverb.
 * Each key has its own room, so a song change cuts the old key (tail included) in about half a
 * second while the new one comes in. The tone (bass, brightness, room size, reverb) is per phone.
 */

const NOTE_INDEX: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/** The pad's key note (Hz) for a key such as "D", "Bb" or "F#m", between G2 and F#3; null without a key. */
export function padRoot(key: string | null | undefined): number | null {
  const m = (key || '').trim().match(/^([A-G](?:#|b)?)/);
  if (!m || NOTE_INDEX[m[1]] === undefined) return null;
  const idx = NOTE_INDEX[m[1]];
  return 130.8128 * 2 ** ((idx >= 7 ? idx - 12 : idx) / 12);
}

/** The pad's notes: the low note an octave down, the key note, and (quietly) the note an octave up. Each
 *  is a narrow band of air: `q` is how narrow, `level` how loud. */
export function padNotes(key: string | null | undefined): { freq: number; q: number; level: number; part: 'bass' | 'main' | 'upper' | 'phone' }[] {
  const root = padRoot(key);
  if (!root) return [];
  return [
    { freq: root / 2, q: 12, level: 1.5, part: 'bass' },
    { freq: root, q: 16, level: 1.5, part: 'main' },
    { freq: root * 2, q: 8, level: 0.12, part: 'upper' },
    // For phone speakers, which cannot play the low notes: the same air one and two octaves up,
    // in wide (soft, not whistling) bands.
    { freq: root * 2, q: 5, level: 0.9, part: 'phone' },
    { freq: root * 4, q: 4, level: 0.35, part: 'phone' },
  ];
}

/** Phone speakers play almost nothing below about 350 Hz: with this on, the pad adds a soft higher layer they can play. */
const PHONE_HIGH_CUT = 1100;

/** The pad's tone, each 0 to 1 (0.5 is the chosen sound): bass, brightness, room size, reverb amount. */
export interface PadTone { bass: number; bright: number; room: number; reverb: number }
export const DEFAULT_TONE: PadTone = { bass: 0.5, bright: 0.5, room: 0.5, reverb: 0.5 };

/** What each tone setting does to the sound (0.5 gives the chosen sound). */
export function toneParams(t: PadTone) {
  return {
    /** Extra low end above the standard (0 at the standard sound). */
    lowBoostDb: Math.max(0, 12 * (t.bass - 0.5)),
    bassLevel: 0.4 + 1.2 * t.bass,
    /** The high cut: 600 Hz at the standard sound, from about 300 (darker) to 1200 (brighter). */
    highCut: 600 * 2 ** ((t.bright - 0.5) * 2),
    upperLevel: 0.3 + 1.4 * t.bright,
    roomSeconds: Math.round(6 + 20 * t.room),
    wet: 2.2 * 2 ** ((t.reverb - 0.5) * 2.5),
    dry: 0.3 * 2 ** ((0.5 - t.reverb) * 1.5),
  };
}

interface Settings { on: boolean; volume: number; tone: PadTone; phoneSpeaker: boolean }
const STORAGE_KEY = 'cv_pad';
const DEFAULTS: Settings = { on: false, volume: 0.5, tone: DEFAULT_TONE, phoneSpeaker: false };
const clamp01 = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const tone = saved.tone || {};
    return {
      on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on,
      volume: clamp01(saved.volume, DEFAULTS.volume),
      phoneSpeaker: typeof saved.phoneSpeaker === 'boolean' ? saved.phoneSpeaker : DEFAULTS.phoneSpeaker,
      tone: { bass: clamp01(tone.bass, 0.5), bright: clamp01(tone.bright, 0.5), room: clamp01(tone.room, 0.5), reverb: clamp01(tone.reverb, 0.5) },
    };
  } catch { return DEFAULTS; }
}

type AudioCtx = typeof AudioContext;
const audioContextClass = (): AudioCtx | null =>
  (typeof window !== 'undefined' && (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtx }).webkitAudioContext)) || null;

/** Fade-in when the pad is turned on; a song change comes in faster. */
const FADE_IN = 2.5;
const FADE_IN_SWITCH = 0.9;
/** Turning the pad off fades gently and lets the room ring; a song change cuts the old key quickly. */
const FADE_OUT = 3;
const CUT_OUT = 0.5;
/** Scales the sound so full volume peaks around -2 dB. */
const TRIM = 0.55;
/** Copies of the air per note, from different stretches of noise, so they are independent. */
const AIR_COPIES = 3;
const NOISE_SECONDS = 12;

/** A long, slowly decaying stereo room: independent left and right, a short pre-delay, the far tail darker. */
function makeRoom(c: BaseAudioContext, seconds: number): AudioBuffer {
  const pre = Math.floor(c.sampleRate * 0.09);
  const len = Math.floor(c.sampleRate * seconds);
  const impulse = c.createBuffer(2, len + pre, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = impulse.getChannelData(ch);
    let smooth = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      smooth += (0.06 + 0.3 * (1 - t)) * ((Math.random() * 2 - 1) - smooth);
      d[i + pre] = smooth * (1 - t) ** 1.4;
    }
  }
  return impulse;
}

/** Stereo noise ("air"), made once and looped. */
const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noiseBuffer(c: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(c);
  if (!buf) {
    buf = c.createBuffer(2, Math.floor(c.sampleRate * NOISE_SECONDS), c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    noiseCache.set(c, buf);
  }
  return buf;
}

/** The end of the sound path, shared by every key: volume, tone (low cut, high cut, low boost), limiter. */
interface Master { input: GainNode; highCut: BiquadFilterNode; lowBoost: BiquadFilterNode }
function makeMaster(c: AudioContext, volume: number, tone: PadTone, phone: boolean): Master {
  const p = toneParams(tone);
  const input = c.createGain();
  input.gain.value = volume * TRIM;
  // No rumble below the lowest note.
  const lowCut = c.createBiquadFilter(); lowCut.type = 'highpass'; lowCut.frequency.value = 40;
  const highCut = c.createBiquadFilter(); highCut.type = 'lowpass'; highCut.frequency.value = phone ? Math.max(p.highCut, PHONE_HIGH_CUT) : p.highCut;
  const lowBoost = c.createBiquadFilter(); lowBoost.type = 'lowshelf'; lowBoost.frequency.value = 160; lowBoost.gain.value = p.lowBoostDb;
  let last: AudioNode = input.connect(lowCut).connect(highCut).connect(lowBoost);
  if (typeof c.createDynamicsCompressor === 'function') {
    // Only a safety net for rare peaks: it does not squeeze the normal sound.
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.25;
    last = last.connect(limiter);
  }
  last.connect(c.destination);
  return { input, highCut, lowBoost };
}

/** One key's sound: its notes and room, faded in and out as a whole. */
interface Voice {
  key: string;
  roomSeconds: number;
  /** Adjust the live sound to a new tone (everything but the room size), and the phone-speaker layer. */
  retone: (tone: PadTone, phone: boolean) => void;
  /** 'cut': a song change, gone (tail included) in about half a second. 'off': a gentle fade, the room rings out. */
  stop: (how: 'cut' | 'off') => void;
}

function startVoice(c: AudioContext, master: Master, key: string, tone: PadTone, phone: boolean, room: AudioBuffer | null, quick: boolean): Voice | null {
  const notes = padNotes(key);
  if (!notes.length) return null;
  const p = toneParams(tone);
  const now = c.currentTime;
  const sources: AudioScheduledSourceNode[] = [];

  // The whole voice (notes and room) goes through one gain, so a song change can cut its tail too.
  const out = c.createGain();
  out.gain.value = 1;
  out.connect(master.input);
  let wet: GainNode | null = null;
  const bus = c.createGain();
  const dry = c.createGain(); dry.gain.value = p.dry;
  bus.connect(dry).connect(out);
  if (room && typeof c.createConvolver === 'function') {
    const roomNode = c.createConvolver();
    roomNode.buffer = room;
    wet = c.createGain(); wet.gain.value = p.wet;
    bus.connect(roomNode).connect(wet).connect(out);
  }

  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(1, now + (quick ? FADE_IN_SWITCH : FADE_IN));
  env.connect(bus);
  const levels = { bass: c.createGain(), main: c.createGain(), upper: c.createGain(), phone: c.createGain() };
  levels.bass.gain.value = p.bassLevel;
  levels.upper.gain.value = p.upperLevel;
  levels.phone.gain.value = phone ? 1 : 0;
  Object.values(levels).forEach(g => g.connect(env));

  // Air: noise through two narrow filters per note, so only those notes ring through.
  const noise = noiseBuffer(c);
  for (let copy = 0; copy < AIR_COPIES; copy++) {
    const src = c.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    sources.push(src);
    for (const { freq, q, level, part } of notes) {
      const a = c.createBiquadFilter(); a.type = 'bandpass'; a.frequency.value = freq; a.Q.value = q;
      const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = freq; b.Q.value = q;
      const g = c.createGain(); g.gain.value = (level * q) / 3 / AIR_COPIES;
      src.connect(a).connect(b).connect(g).connect(levels[part]);
    }
  }
  // Each copy starts at a different point in the noise, so the copies are independent.
  sources.forEach((src, i) => (src as AudioBufferSourceNode).start(now, (i * NOISE_SECONDS) / AIR_COPIES));

  let stopped = false;
  const fadeTo0 = (param: AudioParam, seconds: number) => {
    const t = c.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(Math.max(param.value, 0.0001), t);
    param.linearRampToValueAtTime(0.0001, t + seconds);
  };
  return {
    key,
    roomSeconds: room ? Math.round((room.length / room.sampleRate) - 0.09) : 0,
    retone: (t: PadTone, phoneOn: boolean) => {
      const q = toneParams(t);
      const at = c.currentTime;
      levels.phone.gain.setTargetAtTime(phoneOn ? 1 : 0, at, 0.2);
      levels.bass.gain.setTargetAtTime(q.bassLevel, at, 0.15);
      levels.upper.gain.setTargetAtTime(q.upperLevel, at, 0.15);
      dry.gain.setTargetAtTime(q.dry, at, 0.15);
      if (wet) wet.gain.setTargetAtTime(q.wet, at, 0.15);
    },
    stop: (how) => {
      if (stopped) return;
      stopped = true;
      const t = c.currentTime;
      if (how === 'cut') {
        fadeTo0(out.gain, CUT_OUT);
        sources.forEach(n => { try { n.stop(t + CUT_OUT + 0.05); } catch { /* already stopped */ } });
        window.setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, (CUT_OUT + 0.2) * 1000);
      } else {
        fadeTo0(env.gain, FADE_OUT);
        sources.forEach(n => { try { n.stop(t + FADE_OUT + 0.1); } catch { /* already stopped */ } });
        // The room rings out, then the voice is let go.
        const tail = FADE_OUT + (room ? room.length / room.sampleRate : 0) + 1;
        window.setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, tail * 1000);
      }
    },
  };
}

/** Plays the pad for `songKey` while `on` (a per-phone choice, remembered with its volume and tone). */
export function usePad(songKey: string | null | undefined) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [audioRunning, setAudioRunning] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<Master | null>(null);
  const voiceRef = useRef<Voice | null>(null);
  const roomRef = useRef<{ seconds: number; buffer: AudioBuffer } | null>(null);
  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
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
      masterRef.current = makeMaster(c, settingsRef.current.volume, settingsRef.current.tone, settingsRef.current.phoneSpeaker);
    }
    const c = ctx;
    void Promise.resolve(c.resume?.()).then(() => setAudioRunning(c.state === 'running')).catch(() => {});
    return c;
  }, []);

  /** The room for the current size, made once per size (making it takes a moment). */
  const roomFor = useCallback((c: AudioContext, seconds: number) => {
    if (typeof c.createBuffer !== 'function') return null;
    if (roomRef.current?.seconds !== seconds) roomRef.current = { seconds, buffer: makeRoom(c, seconds) };
    return roomRef.current.buffer;
  }, []);

  // Play; on a song or key change cut the old key and bring in the new one quickly; fade out when off.
  const key = (songKey || '').trim();
  const playable = padRoot(key) !== null;
  const roomSeconds = toneParams(settings.tone).roomSeconds;
  useEffect(() => {
    const current = voiceRef.current;
    if (!settings.on || !playable) {
      if (current) { current.stop('off'); voiceRef.current = null; }
      return;
    }
    if (current && current.key === key && current.roomSeconds === roomSeconds) return;
    const c = unlock();
    const master = masterRef.current;
    if (!c || !master) return;
    current?.stop('cut');
    voiceRef.current = startVoice(c, master, key, settingsRef.current.tone, settingsRef.current.phoneSpeaker, roomFor(c, roomSeconds), !!current);
  }, [settings.on, key, playable, roomSeconds, unlock, roomFor]);

  // Volume and tone apply to the sound that is playing.
  useEffect(() => {
    const master = masterRef.current;
    const c = ctxRef.current;
    if (!master || !c) return;
    const p = toneParams(settings.tone);
    master.input.gain.setTargetAtTime(settings.volume * TRIM, c.currentTime, 0.1);
    master.highCut.frequency.setTargetAtTime(settings.phoneSpeaker ? Math.max(p.highCut, PHONE_HIGH_CUT) : p.highCut, c.currentTime, 0.15);
    master.lowBoost.gain.setTargetAtTime(p.lowBoostDb, c.currentTime, 0.15);
    voiceRef.current?.retone(settings.tone, settings.phoneSpeaker);
  }, [settings.volume, settings.tone, settings.phoneSpeaker]);

  useEffect(() => () => {
    voiceRef.current?.stop('cut');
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
    phoneSpeaker: settings.phoneSpeaker,
    playable,
    audioRunning,
    supported: !!audioContextClass(),
    setOn,
    setVolume: (volume: number) => setSettings(s => ({ ...s, volume })),
    setTone: (patch: Partial<PadTone>) => setSettings(s => ({ ...s, tone: { ...s.tone, ...patch } })),
    resetTone: () => setSettings(s => ({ ...s, tone: DEFAULT_TONE })),
    setPhoneSpeaker: (phoneSpeaker: boolean) => setSettings(s => ({ ...s, phoneSpeaker })),
    unlock,
  };
}

export type Pad = ReturnType<typeof usePad>;
