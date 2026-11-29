import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { TestWrapper } from '../../test/wrappers';
import { padNotes, usePad } from '../usePad';
import { useMetronome } from '../useMetronome';
import { SoundButtons, type SoundMode } from '../../components/MetronomeControl';

/** A Web Audio stand-in that records which notes are playing. */
class FakeAudioContext {
  static playing: number[] = [];
  currentTime = 0; state = 'running'; sampleRate = 8000; destination = {}; onstatechange: (() => void) | null = null;
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  private param() { return { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }; }
  createGain() { return { gain: this.param(), connect: (d: unknown) => d }; }
  createBiquadFilter() { return { type: '', frequency: this.param(), Q: this.param(), connect: (d: unknown) => d }; }
  createConvolver() { return { buffer: null, connect: (d: unknown) => d }; }
  createBuffer(_c: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
  createOscillator() {
    const osc = {
      type: '', frequency: this.param(), detune: this.param(), connect: (d: unknown) => d,
      start: () => { if (osc.type === 'sine' && osc.frequency.value > 50) FakeAudioContext.playing.push(osc.frequency.value); },
      stop: () => { if (osc.type === 'sine' && osc.frequency.value > 50) FakeAudioContext.playing = FakeAudioContext.playing.filter(f => f !== osc.frequency.value); },
    };
    return osc;
  }
}

beforeEach(() => {
  FakeAudioContext.playing = [];
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  localStorage.clear();
});

describe('pad', () => {
  it('plays just the key note (and the same note an octave up, quietly), low and warm', () => {
    const [root, octave] = padNotes('D').map(n => n.freq);
    expect(padNotes('D')).toHaveLength(2);
    expect(root).toBeCloseTo(146.83, 1); // D3
    expect(octave / root).toBeCloseTo(2, 5);
    expect(padNotes('Bm')[0].freq).toBeCloseTo(123.47, 1); // B2: high keys go down an octave
    expect(padNotes('F#')[0].freq).toBeCloseTo(185, 0);
    expect(padNotes('Bb')[0].freq).toBeCloseTo(116.54, 1);
    expect(padNotes('D')[1].level).toBeLessThan(padNotes('D')[0].level);
    expect(padNotes('')).toEqual([]);
  });

  it('is off until chosen, follows the key, and is remembered on this phone', () => {
    const { result, rerender, unmount } = renderHook(({ k }) => usePad(k), { initialProps: { k: 'D' } });
    expect(result.current.on).toBe(false);
    expect(FakeAudioContext.playing).toHaveLength(0);
    act(() => result.current.setOn(true));
    expect(FakeAudioContext.playing.length).toBeGreaterThan(0);
    expect(Math.min(...FakeAudioContext.playing)).toBeCloseTo(146.83, 1);
    rerender({ k: 'E' });
    // The new key comes in (the old one fades out).
    expect(FakeAudioContext.playing.some(f => Math.abs(f - 164.81) < 0.1)).toBe(true);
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
