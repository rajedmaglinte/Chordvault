import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * A worship pad: a soft, sustained sound on the song's key that the band plays over, in a big
 * cathedral-like room. Made here with Web Audio (no recordings), from the chosen sample ("4F"):
 *  - the key note from one saw wave, well softened and made wide (left and right get the same
 *    sound through different phase shifts, so it is wide without the steady "tick" that several
 *    slightly detuned voices make as they drift in and out of step);
 *  - a strong low note an octave below for warmth;
 *  - a quiet shimmer an octave above that blooms slowly, mostly into the room;
 *  - a ping-pong echo and a long, slowly darkening reverb with a short pre-delay;
 *  - a gentle high cut and low boost at the end, then a safety limiter.
 * Each key has its own echo and room, so a song change cuts the old key (tail included) in about
 * half a second while the new one comes in. The tone (bass, brightness, room size, reverb) is a
 * per-phone setting.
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

/** The voices of the pad: the key note, the low note an octave down, and the shimmer an octave up. */
export function padNotes(key: string | null | undefined): { freq: number; level: number; part: 'main' | 'bass' | 'shimmer' }[] {
  const root = padRoot(key);
  if (!root) return [];
  return [
    { freq: root, level: 0.24, part: 'main' },
    { freq: root / 2, level: 0.25, part: 'bass' },
    { freq: root * 2, level: 0.068, part: 'shimmer' },
  ];
}

/** The pad's tone, each 0 to 1 (0.5 is the chosen sound): bass, brightness, room size, reverb amount. */
export interface PadTone { bass: number; bright: number; room: number; reverb: number }
export const DEFAULT_TONE: PadTone = { bass: 0.5, bright: 0.5, room: 0.5, reverb: 0.5 };

/** What each tone setting does to the sound (0.5 gives the chosen "4F" sound). */
export function toneParams(t: PadTone) {
  return {
    lowBoostDb: 12 * t.bass,
    bassLevel: 0.4 + 1.2 * t.bass,
    highCut: 1200 * 2 ** (2.3 * t.bright),
    soft: 400 * 2 ** (1.4 * t.bright),
    shimmerLevel: 0.3 + 1.4 * t.bright,
    roomSeconds: Math.round(6 + 20 * t.room),
    wet: 2.6 * 2 ** ((t.reverb - 0.5) * 2.5),
    dry: 0.28 * 2 ** ((0.5 - t.reverb) * 1.5),
  };
}

interface Settings { on: boolean; volume: number; tone: PadTone }
const STORAGE_KEY = 'cv_pad';
const DEFAULTS: Settings = { on: false, volume: 0.5, tone: DEFAULT_TONE };
const clamp01 = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const tone = saved.tone || {};
    return {
      on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on,
      volume: clamp01(saved.volume, DEFAULTS.volume),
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
const SHIMMER_IN = 7;
const SHIMMER_IN_SWITCH = 3;
/** Turning the pad off fades gently and lets the room ring; a song change cuts the old key quickly. */
const FADE_OUT = 3;
const CUT_OUT = 0.5;
/** Scales the (loud) sum of voices, echo and reverb so full volume peaks near -2 dB. */
const TRIM = 0.1;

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

/** The end of the sound path, shared by every key: volume, tone (high cut, low boost), limiter. */
interface Master { input: GainNode; highCut: BiquadFilterNode; lowBoost: BiquadFilterNode }
function makeMaster(c: AudioContext, volume: number, tone: PadTone): Master {
  const p = toneParams(tone);
  const input = c.createGain();
  input.gain.value = volume * TRIM;
  const highCut = c.createBiquadFilter(); highCut.type = 'lowpass'; highCut.frequency.value = p.highCut; highCut.Q.value = 0.5;
  const lowBoost = c.createBiquadFilter(); lowBoost.type = 'lowshelf'; lowBoost.frequency.value = 220; lowBoost.gain.value = p.lowBoostDb;
  let last: AudioNode = input.connect(highCut).connect(lowBoost);
  if (typeof c.createDynamicsCompressor === 'function') {
    // Only a safety net for rare peaks: it does not squeeze the normal sound.
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.25;
    last = last.connect(limiter);
  }
  last.connect(c.destination);
  return { input, highCut, lowBoost };
}

/** One key's sound: its notes, echo and room, faded in and out as a whole. */
interface Voice {
  key: string;
  roomSeconds: number;
  /** Adjust the live sound to a new tone (everything but the room size). */
  retone: (tone: PadTone) => void;
  /** 'cut': a song change, gone (tail included) in about half a second. 'off': a gentle fade, the room rings out. */
  stop: (how: 'cut' | 'off') => void;
}

function startVoice(c: AudioContext, master: Master, key: string, tone: PadTone, room: AudioBuffer | null, quick: boolean): Voice | null {
  const notes = padNotes(key);
  if (!notes.length) return null;
  const p = toneParams(tone);
  const now = c.currentTime;
  const nodes: AudioScheduledSourceNode[] = [];

  // The whole voice (notes, echo, room) goes through one gain, so a song change can cut its tail too.
  const out = c.createGain();
  out.gain.value = 1;
  out.connect(master.input);

  let roomNode: ConvolverNode | null = null;
  let wet: GainNode | null = null;
  if (room && typeof c.createConvolver === 'function') {
    roomNode = c.createConvolver();
    roomNode.buffer = room;
    wet = c.createGain(); wet.gain.value = p.wet;
    roomNode.connect(wet).connect(out);
  }
  // Ping-pong echo, its repeats getting darker, feeding the room.
  const echoIn = c.createGain();
  if (typeof c.createDelay === 'function' && typeof c.createChannelMerger === 'function') {
    const left = c.createDelay(2), right = c.createDelay(2);
    left.delayTime.value = 0.38; right.delayTime.value = 0.57;
    const feedback = c.createGain(); feedback.gain.value = 0.6;
    const dark = c.createBiquadFilter(); dark.type = 'lowpass'; dark.frequency.value = 1300;
    echoIn.connect(left); left.connect(right); right.connect(dark).connect(feedback).connect(left);
    const merger = c.createChannelMerger(2);
    left.connect(merger, 0, 0); right.connect(merger, 0, 1);
    const echoWet = c.createGain(); echoWet.gain.value = 0.5;
    merger.connect(echoWet); echoWet.connect(out); if (roomNode) echoWet.connect(roomNode);
  }
  const dry = c.createGain(); dry.gain.value = p.dry;
  const bus = c.createGain();
  bus.connect(dry).connect(out); bus.connect(echoIn); if (roomNode) bus.connect(roomNode);
  const shimmerBus = c.createGain();
  const shimmerDry = c.createGain(); shimmerDry.gain.value = 0.07;
  shimmerBus.connect(shimmerDry).connect(out); shimmerBus.connect(echoIn); if (roomNode) shimmerBus.connect(roomNode);

  // Fades: main and low notes, and the shimmer (which blooms more slowly).
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(1, now + (quick ? FADE_IN_SWITCH : FADE_IN));
  env.connect(bus);
  const shimmer = c.createGain();
  shimmer.gain.setValueAtTime(0.0001, now);
  shimmer.gain.linearRampToValueAtTime(1, now + (quick ? SHIMMER_IN_SWITCH : SHIMMER_IN));
  shimmer.connect(shimmerBus);

  const soft = c.createBiquadFilter();
  soft.type = 'lowpass'; soft.frequency.value = p.soft; soft.Q.value = 0.3;
  soft.connect(env);
  const pan = (dest: AudioNode, value: number): AudioNode => {
    if (typeof c.createStereoPanner !== 'function') return dest;
    const pn = c.createStereoPanner(); pn.pan.value = value; pn.connect(dest); return pn;
  };
  const tone_ = { bass: c.createGain(), shimmer: c.createGain() };
  tone_.bass.gain.value = p.bassLevel; tone_.bass.connect(env);
  tone_.shimmer.gain.value = p.shimmerLevel; tone_.shimmer.connect(shimmer);
  const osc = (type: OscillatorType, freq: number, level: number, dest: AudioNode) => {
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain(); g.gain.value = level;
    o.connect(g).connect(dest);
    nodes.push(o);
    return g;
  };
  for (const { freq, level, part } of notes) {
    if (part === 'main') {
      // One saw, wide: left and right through different phase shifts (no beating, unlike detuned copies).
      const g = osc('sawtooth', freq, level, soft);
      g.disconnect();
      [[-0.85, 320], [0.85, 1100]].forEach(([value, f]) => {
        if (typeof c.createBiquadFilter !== 'function') { g.connect(pan(soft, value)); return; }
        const ap = c.createBiquadFilter(); ap.type = 'allpass'; ap.frequency.value = f; ap.Q.value = 0.7;
        g.connect(ap).connect(pan(soft, value));
      });
    } else if (part === 'bass') {
      osc('sine', freq, level * 0.8, tone_.bass);
      osc('triangle', freq, level * 0.2, tone_.bass);
    } else {
      osc('sine', freq, level * 0.88, tone_.shimmer);
      osc('sine', freq * 2, level * 0.12, tone_.shimmer);
    }
  }
  nodes.forEach(n => n.start(now));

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
    retone: (t: PadTone) => {
      const q = toneParams(t);
      const at = c.currentTime;
      soft.frequency.setTargetAtTime(q.soft, at, 0.15);
      tone_.bass.gain.setTargetAtTime(q.bassLevel, at, 0.15);
      tone_.shimmer.gain.setTargetAtTime(q.shimmerLevel, at, 0.15);
      dry.gain.setTargetAtTime(q.dry, at, 0.15);
      if (wet) wet.gain.setTargetAtTime(q.wet, at, 0.15);
    },
    stop: (how) => {
      if (stopped) return;
      stopped = true;
      const t = c.currentTime;
      if (how === 'cut') {
        fadeTo0(out.gain, CUT_OUT);
        nodes.forEach(n => { try { n.stop(t + CUT_OUT + 0.05); } catch { /* already stopped */ } });
        window.setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, (CUT_OUT + 0.2) * 1000);
      } else {
        fadeTo0(env.gain, FADE_OUT);
        fadeTo0(shimmer.gain, FADE_OUT);
        nodes.forEach(n => { try { n.stop(t + FADE_OUT + 0.1); } catch { /* already stopped */ } });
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
      masterRef.current = makeMaster(c, settingsRef.current.volume, settingsRef.current.tone);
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
    voiceRef.current = startVoice(c, master, key, settingsRef.current.tone, roomFor(c, roomSeconds), !!current);
  }, [settings.on, key, playable, roomSeconds, unlock, roomFor]);

  // Volume and tone apply to the sound that is playing.
  useEffect(() => {
    const master = masterRef.current;
    const c = ctxRef.current;
    if (!master || !c) return;
    const p = toneParams(settings.tone);
    master.input.gain.setTargetAtTime(settings.volume * TRIM, c.currentTime, 0.1);
    master.highCut.frequency.setTargetAtTime(p.highCut, c.currentTime, 0.15);
    master.lowBoost.gain.setTargetAtTime(p.lowBoostDb, c.currentTime, 0.15);
    voiceRef.current?.retone(settings.tone);
  }, [settings.volume, settings.tone]);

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
