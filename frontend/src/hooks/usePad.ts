import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * A worship pad: a soft, sustained sound on the song's key that the band plays over, in a big
 * cathedral-like room. Made here with Web Audio (no recordings), as chosen from the samples ("4F"):
 *  - the key note from three gently detuned saw waves, well softened (low-pass);
 *  - a strong low note an octave below for warmth;
 *  - a quiet shimmer an octave above that blooms slowly, mostly into the room;
 *  - a ping-pong echo and a long (16 s), slowly darkening reverb with a short pre-delay;
 *  - a gentle high cut and low boost at the end, then a safety limiter.
 * It holds the key note all song; a new key fades across through the same room.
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

interface Settings { on: boolean; volume: number }
const STORAGE_KEY = 'cv_pad';
const DEFAULTS: Settings = { on: false, volume: 0.5 };
function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on, volume: typeof saved.volume === 'number' ? saved.volume : DEFAULTS.volume };
  } catch { return DEFAULTS; }
}

type AudioCtx = typeof AudioContext;
const audioContextClass = (): AudioCtx | null =>
  (typeof window !== 'undefined' && (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtx }).webkitAudioContext)) || null;

const FADE_IN = 2.5;
const SHIMMER_IN = 7;
const FADE_OUT = 3;
/** Scales the (loud) sum of voices, echo and reverb so full volume peaks near -2 dB. */
const TRIM = 0.1;
const REVERB_SECONDS = 16;

/** A long, slowly decaying stereo room: independent left and right, a short pre-delay, the far tail darker. */
function makeRoom(c: AudioContext): AudioBuffer {
  const pre = Math.floor(c.sampleRate * 0.09);
  const len = Math.floor(c.sampleRate * REVERB_SECONDS);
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

/** The shared sound path: volume, then the voice bus into dry, echo and room, then tone and limiter. */
interface Graph { bus: GainNode; shimmerBus: GainNode; volume: GainNode }
function makeGraph(c: AudioContext, volume: number): Graph {
  const vol = c.createGain();
  vol.gain.value = volume * TRIM;
  const highCut = c.createBiquadFilter(); highCut.type = 'lowpass'; highCut.frequency.value = 2500; highCut.Q.value = 0.5;
  const lowBoost = c.createBiquadFilter(); lowBoost.type = 'lowshelf'; lowBoost.frequency.value = 220; lowBoost.gain.value = 6;
  let last: AudioNode = vol.connect(highCut).connect(lowBoost);
  if (typeof c.createDynamicsCompressor === 'function') {
    // Only a safety net for rare peaks: it does not squeeze the normal sound.
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.25;
    last = last.connect(limiter);
  }
  last.connect(c.destination);

  const room = typeof c.createConvolver === 'function' && typeof c.createBuffer === 'function' ? c.createConvolver() : null;
  if (room) {
    room.buffer = makeRoom(c);
    const roomWet = c.createGain(); roomWet.gain.value = 2.6;
    room.connect(roomWet).connect(vol);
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
    merger.connect(echoWet); echoWet.connect(vol); if (room) echoWet.connect(room);
  }
  // Main voices: a little direct sound, plenty into echo and room.
  const bus = c.createGain();
  const dry = c.createGain(); dry.gain.value = 0.28;
  bus.connect(dry).connect(vol); bus.connect(echoIn); if (room) bus.connect(room);
  // The shimmer goes almost entirely into the room.
  const shimmerBus = c.createGain();
  const shimmerDry = c.createGain(); shimmerDry.gain.value = 0.07;
  shimmerBus.connect(shimmerDry).connect(vol); shimmerBus.connect(echoIn); if (room) shimmerBus.connect(room);
  return { bus, shimmerBus, volume: vol };
}

interface Voice { gain: GainNode; stop: () => void }

/** Plays the pad for `songKey` while `on` (a per-phone choice, remembered). */
export function usePad(songKey: string | null | undefined) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [audioRunning, setAudioRunning] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const graphRef = useRef<Graph | null>(null);
  const voiceRef = useRef<{ key: string; voice: Voice } | null>(null);

  useEffect(() => {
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
      graphRef.current = makeGraph(c, loadSettings().volume);
    }
    void Promise.resolve(ctx.resume?.()).then(() => setAudioRunning(ctx.state === 'running')).catch(() => {});
    return ctx;
  }, []);

  const startVoice = useCallback((ctx: AudioContext, key: string): Voice | null => {
    const notes = padNotes(key);
    const graph = graphRef.current;
    if (!notes.length || !graph) return null;
    const now = ctx.currentTime;
    const pan = (value: number) => {
      if (typeof ctx.createStereoPanner !== 'function') return null;
      const p = ctx.createStereoPanner(); p.pan.value = value; return p;
    };
    const oscs: OscillatorNode[] = [];
    const add = (type: OscillatorType, freq: number, cents: number, level: number, panValue: number, dest: AudioNode) => {
      const osc = ctx.createOscillator();
      osc.type = type; osc.frequency.value = freq; osc.detune.value = cents;
      const g = ctx.createGain(); g.gain.value = level;
      const p = pan(panValue);
      osc.connect(g);
      if (p) g.connect(p).connect(dest); else g.connect(dest);
      oscs.push(osc);
    };
    // Main and low notes fade in over a few seconds; the shimmer blooms more slowly.
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE_IN);
    gain.connect(graph.bus);
    const shimmer = ctx.createGain();
    shimmer.gain.setValueAtTime(0.0001, now);
    shimmer.gain.linearRampToValueAtTime(1, now + SHIMMER_IN);
    shimmer.connect(graph.shimmerBus);
    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass'; soft.frequency.value = 650; soft.Q.value = 0.3;
    soft.connect(gain);
    for (const { freq, level, part } of notes) {
      if (part === 'main') {
        [[-12, -0.7], [0, 0], [12, 0.7]].forEach(([cents, p]) => add('sawtooth', freq, cents, level / 3, p, soft));
      } else if (part === 'bass') {
        add('sine', freq, 0, level * 0.8, 0, gain);
        add('triangle', freq, 0, level * 0.2, 0, gain);
      } else {
        add('sine', freq, -6, level * 0.44, -0.6, shimmer);
        add('sine', freq, 6, level * 0.44, 0.6, shimmer);
        add('sine', freq * 2, 0, level * 0.12, 0, shimmer);
      }
    }
    oscs.forEach(o => o.start(now));
    return {
      gain,
      stop: () => {
        const t = ctx.currentTime;
        for (const g of [gain, shimmer]) {
          g.gain.cancelScheduledValues(t);
          g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t);
          g.gain.linearRampToValueAtTime(0.0001, t + FADE_OUT);
        }
        oscs.forEach(o => { try { o.stop(t + FADE_OUT + 0.1); } catch { /* already stopped */ } });
      },
    };
  }, []);

  // Play, change key (fading across) or fade out as the choice and the key change.
  const key = (songKey || '').trim();
  const playable = padRoot(key) !== null;
  useEffect(() => {
    const current = voiceRef.current;
    if (!settings.on || !playable) {
      if (current) { current.voice.stop(); voiceRef.current = null; }
      return;
    }
    if (current && current.key === key) return;
    const ctx = unlock();
    if (!ctx) return;
    current?.voice.stop();
    const voice = startVoice(ctx, key);
    voiceRef.current = voice ? { key, voice } : null;
  }, [settings.on, key, playable, unlock, startVoice]);

  useEffect(() => {
    const graph = graphRef.current;
    const ctx = ctxRef.current;
    if (graph && ctx) graph.volume.gain.setTargetAtTime(settings.volume * TRIM, ctx.currentTime, 0.1);
  }, [settings.volume]);

  useEffect(() => () => {
    voiceRef.current?.voice.stop();
    const ctx = ctxRef.current;
    // Let the last notes fade before closing.
    if (ctx) window.setTimeout(() => { void ctx.close?.().catch(() => {}); }, (FADE_OUT + 0.3) * 1000); // leaving the player: stop the room too
  }, []);

  const setOn = useCallback((on: boolean) => {
    if (on) unlock();
    setSettings(s => ({ ...s, on }));
  }, [unlock]);

  return {
    on: settings.on,
    volume: settings.volume,
    playable,
    audioRunning,
    supported: !!audioContextClass(),
    setOn,
    setVolume: (volume: number) => setSettings(s => ({ ...s, volume })),
    unlock,
  };
}

export type Pad = ReturnType<typeof usePad>;
