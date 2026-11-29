import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { TestWrapper } from '../../test/wrappers';
import { DEFAULT_TONE, padNotes, padRoot, toneParams, usePad } from '../usePad';
import { useMetronome } from '../useMetronome';
import { SoundButtons, type SoundMode } from '../../components/MetronomeControl';

/** A Web Audio stand-in that records which notes the pad's air filters ring at, and when sources stop. */
class FakeAudioContext {
  static playing: number[] = [];
  static stops: number[] = [];
  /** Notes (Hz) of the narrow air filters created so far. */
  static notes: number[] = [];
  currentTime = 0; state = 'running'; sampleRate = 8000; destination = {}; onstatechange: (() => void) | null = null;
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  private param() { return { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }; }
  createGain() { return { gain: this.param(), connect: (d: unknown) => d, disconnect() {} }; }
  createBiquadFilter() {
    const f = { type: '', frequency: this.param(), Q: this.param(), gain: this.param(), connect: (d: unknown) => { if (f.type === 'bandpass') FakeAudioContext.notes.push(f.frequency.value); return d; } };
    return f;
  }
  createBufferSource() {
    return { buffer: null, loop: false, connect: (d: unknown) => d, start() {}, stop: (at: number) => { FakeAudioContext.stops.push(at); } };
  }
  createDelay() { return { delayTime: this.param(), connect: (d: unknown) => d }; }
  createChannelMerger() { return { connect: (d: unknown) => d }; }
  createStereoPanner() { return { pan: this.param(), connect: (d: unknown) => d }; }
  createDynamicsCompressor() { return { threshold: this.param(), knee: this.param(), ratio: this.param(), attack: this.param(), release: this.param(), connect: (d: unknown) => d }; }
  createConvolver() { return { buffer: null, connect: (d: unknown) => d }; }
  createBuffer(_c: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
  createOscillator() {
    const osc = {
      type: '', frequency: this.param(), detune: this.param(), connect: (d: unknown) => d,
      start: () => { if (osc.type === 'sine' && osc.frequency.value > 50) FakeAudioContext.playing.push(osc.frequency.value); },
      stop: (at: number) => {
        FakeAudioContext.stops.push(at);
        if (osc.type === 'sine' && osc.frequency.value > 50) FakeAudioContext.playing = FakeAudioContext.playing.filter(f => f !== osc.frequency.value);
      },
    };
    return osc;
  }
}

beforeEach(() => {
  FakeAudioContext.playing = [];
  FakeAudioContext.stops = [];
  FakeAudioContext.notes = [];
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  localStorage.clear();
});

describe('pad', () => {
  it('rings on the key note, the low note an octave down and, quietly, the note an octave up', () => {
    const notes = padNotes('D');
    const main = notes.find(n => n.part === 'main')!.freq;
    expect(main).toBeCloseTo(146.83, 1); // D3
    expect(notes.find(n => n.part === 'bass')!.freq).toBeCloseTo(main / 2, 5);
    expect(notes.find(n => n.part === 'upper')!.freq).toBeCloseTo(main * 2, 5);
    // Dark and gentle: the upper note is far quieter than the key note and the low note.
    expect(notes.find(n => n.part === 'upper')!.level).toBeLessThan(notes.find(n => n.part === 'main')!.level / 10);
    expect(padRoot('Bm')).toBeCloseTo(123.47, 1); // B2: high keys go down an octave
    expect(padRoot('F#')).toBeCloseTo(185, 0);
    expect(padRoot('Bb')).toBeCloseTo(116.54, 1);
    expect(padNotes('')).toEqual([]);
  });

  it('can add a soft higher layer for phone speakers (off by default: the main speakers get the pure sound), remembered', () => {
    const phone = padNotes('D').filter(n => n.part === 'phone');
    expect(phone.map(n => Math.round(n.freq))).toEqual([294, 587]); // D4 and D5, which a phone speaker can play
    expect(phone.every(n => n.q <= 5)).toBe(true); // wide bands: soft, not whistling
    const { result, unmount } = renderHook(() => usePad('D'));
    expect(result.current.phoneSpeaker).toBe(false);
    act(() => result.current.setPhoneSpeaker(true));
    unmount();
    expect(renderHook(() => usePad('D')).result.current.phoneSpeaker).toBe(true);
  });

  it('a song change cuts the old key in about half a second (not a slow overlap of two keys)', () => {
    const { result, rerender } = renderHook(({ k }) => usePad(k), { initialProps: { k: 'D' } });
    act(() => result.current.setOn(true));
    FakeAudioContext.stops = [];
    rerender({ k: 'G' });
    expect(FakeAudioContext.stops.length).toBeGreaterThan(0);
    expect(Math.max(...FakeAudioContext.stops)).toBeLessThan(0.7);
    // Turning it off is a gentle fade instead.
    FakeAudioContext.stops = [];
    act(() => result.current.setOn(false));
    expect(Math.min(...FakeAudioContext.stops)).toBeGreaterThan(2.5);
  });

  it('the standard tone is the chosen sound; the tone is remembered on this phone', () => {
    const p = toneParams(DEFAULT_TONE);
    expect(p).toMatchObject({ lowBoostDb: 0, bassLevel: 1, roomSeconds: 16, wet: 2.2, dry: 0.3, highCut: 600 });
    expect(toneParams({ ...DEFAULT_TONE, bass: 1 }).lowBoostDb).toBe(6);
    expect(toneParams({ ...DEFAULT_TONE, room: 1 }).roomSeconds).toBe(26);
    expect(toneParams({ ...DEFAULT_TONE, bright: 0 }).highCut).toBeLessThan(p.highCut);
    const { result, unmount } = renderHook(() => usePad('D'));
    act(() => result.current.setTone({ bass: 0.8, room: 0.7 }));
    unmount();
    expect(renderHook(() => usePad('D')).result.current.tone).toMatchObject({ bass: 0.8, room: 0.7, bright: 0.5 });
  });

  it('is off until chosen, follows the key, and is remembered on this phone', () => {
    const { result, rerender, unmount } = renderHook(({ k }) => usePad(k), { initialProps: { k: 'D' } });
    expect(result.current.on).toBe(false);
    expect(FakeAudioContext.notes).toHaveLength(0);
    act(() => result.current.setOn(true));
    expect(FakeAudioContext.notes.some(f => Math.abs(f - 146.83) < 0.1)).toBe(true);
    expect(Math.min(...FakeAudioContext.notes)).toBeCloseTo(146.83 / 2, 1); // the low D
    FakeAudioContext.notes = [];
    rerender({ k: 'E' });
    // The new key comes in (the old one is cut).
    expect(FakeAudioContext.notes.some(f => Math.abs(f - 164.81) < 0.1)).toBe(true);
    unmount();
    expect(renderHook(() => usePad('E')).result.current.on).toBe(true);
  });
});

describe('metronome or pad buttons', () => {
  function Harness({ k = 'D' }: { k?: string }) {
    const m = useMetronome(90, 4, 1);
    const pad = usePad(k);
    const mode: SoundMode = pad.on ? 'pad' : m.sound ? 'metronome' : 'off';
    const change = (next: SoundMode) => { m.setSound(next === 'metronome'); pad.setOn(next === 'pad'); };
    return <SoundButtons m={m} pad={pad} padKey={k} mode={mode} onModeChange={change} />;
  }

  it('one at a time: choosing the pad turns the click off, and tapping the one on turns it off', async () => {
    render(<TestWrapper><Harness /></TestWrapper>);
    await act(async () => {});
    const pad = () => screen.getByRole('button', { name: /^(Play a pad|Pad in|Tap to hear the pad)/ });
    const metro = () => screen.getByRole('button', { name: /^(Metronome|Tap to hear the metronome)/ });
    expect(metro()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(pad());
    await act(async () => {});
    expect(pad()).toHaveAttribute('aria-pressed', 'true');
    expect(metro()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pad());
    expect(pad()).toHaveAttribute('aria-pressed', 'false');
    expect(metro()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(metro());
    expect(metro()).toHaveAttribute('aria-pressed', 'true');
  });

  it('the pad needs a key', () => {
    render(<TestWrapper><Harness k="" /></TestWrapper>);
    expect(screen.getByRole('button', { name: 'Pad: this song has no key' })).toBeDisabled();
  });
});
