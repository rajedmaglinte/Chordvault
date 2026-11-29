import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * A worship pad: a soft, steady tone on the song's key that the band plays over. Made here with
 * Web Audio (no recordings): just the key note (and the same note an octave up, quietly), from
 * pure sine tones with a touch of warmth, through a low filter and a long generated reverb. It
 * holds the key note all song; a new key fades across smoothly.
 */

const NOTE_INDEX: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/** The pad's notes (Hz) for a key such as "D", "Bb" or "F#m": the key note, and the same note an octave up, quietly. */
export function padNotes(key: string | null | undefined): { freq: number; level: number }[] {
  const m = (key || '').trim().match(/^([A-G](?:#|b)?)/);
  if (!m || NOTE_INDEX[m[1]] === undefined) return [];
  const idx = NOTE_INDEX[m[1]];
  // Root between G2 and F#3: low and warm without getting muddy.
  const root = 130.8128 * 2 ** ((idx >= 7 ? idx - 12 : idx) / 12);
  return [
    { freq: root, level: 0.4 },
    { freq: root * 2, level: 0.1 },
  ];
}

interface Settings { on: boolean; volume: number }
const STORAGE_KEY = 'cv_pad';
const DEFAULTS: Settings = { on: false, volume: 0.4 };
function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on, volume: typeof saved.volume === 'number' ? saved.volume : DEFAULTS.volume };
  } catch { return DEFAULTS; }
}

type AudioCtx = typeof AudioContext;
const audioContextClass = (): AudioCtx | null =>
  (typeof window !== 'undefined' && (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtx }).webkitAudioContext)) || null;

const FADE_IN = 5;
const FADE_OUT = 3;
// Two pure sines a hair apart (a slow, gentle shimmer) and a little triangle for warmth.
const LAYERS: { type: OscillatorType; cents: number; mix: number }[] = [
  { type: 'sine', cents: -3, mix: 0.45 }, { type: 'sine', cents: 3, mix: 0.45 }, { type: 'triangle', cents: 0, mix: 0.1 },
];

interface Voice { gain: GainNode; stop: () => void }

/** Plays the pad for `songKey` while `on` (a per-phone choice, remembered). */
export function usePad(songKey: string | null | undefined) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [audioRunning, setAudioRunning] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const outRef = useRef<GainNode | null>(null);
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
      // Output: volume, then a dry path and a generated reverb.
      const out = c.createGain();
      out.gain.value = loadSettings().volume;
      out.connect(c.destination);
      outRef.current = out;
      if (typeof c.createConvolver === 'function' && typeof c.createBuffer === 'function') {
        const seconds = 4.5;
        const impulse = c.createBuffer(2, Math.floor(c.sampleRate * seconds), c.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const data = impulse.getChannelData(ch);
          for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
        }
        const reverb = c.createConvolver();
        reverb.buffer = impulse;
        const wet = c.createGain();
        wet.gain.value = 0.7;
        reverb.connect(wet).connect(out);
        (out as GainNode & { reverbIn?: AudioNode }).reverbIn = reverb;
      }
    }
    void Promise.resolve(ctx.resume?.()).then(() => setAudioRunning(ctx.state === 'running')).catch(() => {});
    return ctx;
  }, []);

  const startVoice = useCallback((ctx: AudioContext, key: string): Voice | null => {
    const notes = padNotes(key);
    const out = outRef.current;
    if (!notes.length || !out) return null;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE_IN);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;
    filter.Q.value = 0.5;
    filter.connect(gain);
    gain.connect(out);
    const reverbIn = (out as GainNode & { reverbIn?: AudioNode }).reverbIn;
    if (reverbIn) gain.connect(reverbIn);
    const oscs: OscillatorNode[] = [];
    for (const { freq, level } of notes) {
      for (const { type, cents, mix } of LAYERS) {
        const layerGain = ctx.createGain();
        layerGain.gain.value = level * mix;
        layerGain.connect(filter);
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        osc.detune.value = cents;
        osc.connect(layerGain);
        oscs.push(osc);
      }
    }
    oscs.forEach(o => o.start(now));
    return {
      gain,
      stop: () => {
        const t = ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
        gain.gain.linearRampToValueAtTime(0.0001, t + FADE_OUT);
        oscs.forEach(o => { try { o.stop(t + FADE_OUT + 0.1); } catch { /* already stopped */ } });
      },
    };
  }, []);

  // Play, change key (fading across) or fade out as the choice and the key change.
  const key = (songKey || '').trim();
  const playable = padNotes(key).length > 0;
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
    const out = outRef.current;
    const ctx = ctxRef.current;
    if (out && ctx) out.gain.setTargetAtTime(settings.volume, ctx.currentTime, 0.1);
  }, [settings.volume]);

  useEffect(() => () => {
    voiceRef.current?.voice.stop();
    const ctx = ctxRef.current;
    // Let the last notes fade before closing.
    if (ctx) window.setTimeout(() => { void ctx.close?.().catch(() => {}); }, (FADE_OUT + 0.3) * 1000);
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
