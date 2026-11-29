import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { TestWrapper } from '../../test/wrappers';
import { DEFAULT_TONE, padKeyIndex, padSemitones, toneParams, usePad } from '../usePad';
import { useMetronome } from '../useMetronome';
import { SoundButtons, type SoundMode } from '../../components/MetronomeControl';

/** A Web Audio stand-in that records the pad loops playing (their pitch shift) and when they stop. */
class FakeAudioContext {
  static playing: number[] = [];
  static stops: number[] = [];
  currentTime = 0; state = 'running'; sampleRate = 8000; destination = {}; onstatechange: (() => void) | null = null;
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  private param() { return { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }; }
  createGain() { return { gain: this.param(), connect: (d: unknown) => d, disconnect() {} }; }
  createBiquadFilter() { return { type: '', frequency: this.param(), Q: this.param(), gain: this.param(), connect: (d: unknown) => d }; }
  createDynamicsCompressor() { return { threshold: this.param(), knee: this.param(), ratio: this.param(), attack: this.param(), release: this.param(), connect: (d: unknown) => d }; }
  decodeAudioData(_data: ArrayBuffer, ok: (b: unknown) => void) { ok({ duration: 19 }); return undefined; }
  createBufferSource() {
    const rate = this.param();
    const src = {
      buffer: null, loop: false, playbackRate: rate, connect: (d: unknown) => d,
      start: () => { FakeAudioContext.playing.push(Math.round(12 * Math.log2(rate.value))); },
      stop: (at: number) => { FakeAudioContext.stops.push(at); FakeAudioContext.playing.splice(FakeAudioContext.playing.indexOf(Math.round(12 * Math.log2(rate.value))), 1); },
    };
    return src;
  }
  createOscillator() {
    return { type: '', frequency: this.param(), detune: this.param(), connect: (d: unknown) => d, start() {}, stop() {} };
  }
}

const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

beforeEach(() => {
  FakeAudioContext.playing = [];
  FakeAudioContext.stops = [];
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
  localStorage.clear();
});

describe('pad', () => {
  it('shifts the F# recording to each key the nearest way; minor keys use their relative major', () => {
    expect(padSemitones('F#')).toBe(0);
    expect(padSemitones('D')).toBe(-4);
    expect(padSemitones('G')).toBe(1);
    expect(padSemitones('B')).toBe(5);
    expect(padSemitones('C')).toBe(-6);
    expect(padSemitones('Bb')).toBe(4);
    expect(padKeyIndex('Bm')).toBe(padKeyIndex('D')); // B minor plays the D pad
    expect(padKeyIndex('F#m')).toBe(padKeyIndex('A'));
    expect(padKeyIndex('Cmaj7')).toBe(padKeyIndex('C')); // maj is major
    expect(padSemitones('')).toBeNull();
  });

  it('is off until chosen, plays the song key, follows it, and is remembered on this phone', async () => {
    const { result, rerender, unmount } = renderHook(({ k }) => usePad(k), { initialProps: { k: 'D' } });
    expect(result.current.on).toBe(false);
    expect(FakeAudioContext.playing).toHaveLength(0);
    act(() => result.current.setOn(true));
    await flush();
    expect(FakeAudioContext.playing).toEqual([-4]);
    rerender({ k: 'E' });
    await flush();
    expect(FakeAudioContext.playing).toContain(-2);
    unmount();
    expect(renderHook(() => usePad('E')).result.current.on).toBe(true);
  });

  it('a song change fades the old key out in about half a second; turning it off fades gently', async () => {
    const { result, rerender } = renderHook(({ k }) => usePad(k), { initialProps: { k: 'D' } });
    act(() => result.current.setOn(true));
    await flush();
    FakeAudioContext.stops = [];
    rerender({ k: 'G' });
    await flush();
    expect(FakeAudioContext.stops).toHaveLength(1);
    expect(FakeAudioContext.stops[0]).toBeLessThan(0.7);
    FakeAudioContext.stops = [];
    act(() => result.current.setOn(false));
    expect(FakeAudioContext.stops[0]).toBeGreaterThan(2.5);
  });

  it('tone (bass, brightness) and volume are per phone; standard is the recording as it is', () => {
    expect(toneParams(DEFAULT_TONE)).toEqual({ bassDb: 0, brightDb: 0 });
    expect(toneParams({ bass: 1, bright: 0 })).toEqual({ bassDb: 9, brightDb: -9 });
    const { result, unmount } = renderHook(() => usePad('D'));
    expect(result.current.volume).toBe(0.8);
    act(() => { result.current.setTone({ bass: 0.7 }); result.current.setVolume(0.6); });
    unmount();
    const again = renderHook(() => usePad('D')).result.current;
    expect(again.tone).toEqual({ bass: 0.7, bright: 0.5 });
    expect(again.volume).toBe(0.6);
  });

  it('says so when the recording cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { result } = renderHook(() => usePad('D'));
    act(() => result.current.setOn(true));
    await flush();
    expect(result.current.failed).toBe(true);
    expect(FakeAudioContext.playing).toHaveLength(0);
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
