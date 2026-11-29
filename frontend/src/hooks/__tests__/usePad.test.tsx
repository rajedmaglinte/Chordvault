import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { TestWrapper } from '../../test/wrappers';
import { DEFAULT_TONE, padNotes, padRoot, toneParams, usePad } from '../usePad';
import { useMetronome } from '../useMetronome';
import { SoundButtons, type SoundMode } from '../../components/MetronomeControl';

/** A Web Audio stand-in that records which notes are playing. */
class FakeAudioContext {
  static playing: number[] = [];
  static stops: number[] = [];
  currentTime = 0; state = 'running'; sampleRate = 8000; destination = {}; onstatechange: (() => void) | null = null;
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  private param() { return { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }; }
  createGain() { return { gain: this.param(), connect: (d: unknown) => d, disconnect() {} }; }
  createBiquadFilter() { return { type: '', frequency: this.param(), Q: this.param(), gain: this.param(), connect: (d: unknown) => d }; }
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
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  localStorage.clear();
});

describe('pad', () => {
  it('holds the key note, with a low note an octave down and a soft shimmer an octave up', () => {
    const notes = padNotes('D');
    const main = notes.find(n => n.part === 'main')!.freq;
    expect(main).toBeCloseTo(146.83, 1); // D3
    expect(notes.find(n => n.part === 'bass')!.freq).toBeCloseTo(main / 2, 5);
    expect(notes.find(n => n.part === 'shimmer')!.freq).toBeCloseTo(main * 2, 5);
    // Warm, not bright: the shimmer is far quieter than the key note and the low note.
    expect(notes.find(n => n.part === 'shimmer')!.level).toBeLessThan(notes.find(n => n.part === 'main')!.level / 3);
    expect(padRoot('Bm')).toBeCloseTo(123.47, 1); // B2: high keys go down an octave
    expect(padRoot('F#')).toBeCloseTo(185, 0);
    expect(padRoot('Bb')).toBeCloseTo(116.54, 1);
    expect(padNotes('')).toEqual([]);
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
    expect(p).toMatchObject({ lowBoostDb: 6, bassLevel: 1, roomSeconds: 16, wet: 2.6, dry: 0.28 });
    expect(p.highCut).toBeCloseTo(2662, -1);
    expect(p.soft).toBeGreaterThan(640); expect(p.soft).toBeLessThan(660); // about 650 Hz, as in 4F
    expect(toneParams({ ...DEFAULT_TONE, bass: 1 }).lowBoostDb).toBe(12);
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
    expect(FakeAudioContext.playing).toHaveLength(0);
    act(() => result.current.setOn(true));
    expect(FakeAudioContext.playing.length).toBeGreaterThan(0);
    expect(Math.min(...FakeAudioContext.playing)).toBeCloseTo(146.83 / 2, 1); // the low D
    rerender({ k: 'E' });
    // The new key comes in (the old one fades out).
    expect(FakeAudioContext.playing.some(f => Math.abs(f - 164.81 / 2) < 0.1)).toBe(true);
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
