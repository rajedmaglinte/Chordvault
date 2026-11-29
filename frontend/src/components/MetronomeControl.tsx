import { UnstyledButton } from '@mantine/core';
import { IconMetronome, IconWaveSine } from '@tabler/icons-react';
import type { Metronome } from '../hooks/useMetronome';
import type { Pad } from '../hooks/usePad';

/** A small beat light: bright on every beat, red on the first beat of the bar. */
function BeatLight({ m, size = 10 }: { m: Metronome; size?: number }) {
  const on = m.running && m.beat >= 0;
  const accent = on && m.beat === 0;
  return (
    // A new key on every beat restarts the flash animation.
    <span aria-hidden className={`metro-light${on ? ' on' : ''}${accent ? ' accent' : ''}`} key={on ? m.beat : 'off'}
      style={{ width: size, height: size }} />
  );
}

/**
 * Tap to start, tap to stop (the song page). Tempo and beats per bar are set ahead of time, and
 * sound/volume in the settings menu, so nothing opens over the lyrics.
 */
export function MetronomeControl({ m, size = 'input-md' }: { m: Metronome; size?: 'input-md' | 'input-sm' }) {
  if (!m.supported) return null;
  const label = m.running ? `Stop metronome (${m.bpm} bpm)` : `Start metronome at ${m.bpm} bpm${m.hasTempo ? '' : ' (song has no tempo)'}`;
  return (
    <UnstyledButton className={`metro-button${m.running ? ' running' : ''}`} aria-label={label} title={label} aria-pressed={m.running}
      onClick={m.toggle} style={{ height: size === 'input-md' ? 42 : 36 }} data-no-swipe>
      <IconMetronome size={20} aria-hidden />
      <span className="metro-bpm">{m.bpm}</span>
      <BeatLight m={m} />
    </UnstyledButton>
  );
}

export type SoundMode = 'metronome' | 'pad' | 'off';

interface SoundButtonsProps {
  m: Metronome;
  pad: Pad;
  /** The key the pad plays in. */
  padKey: string;
  mode: SoundMode;
  onModeChange: (mode: SoundMode) => void;
  /** Following live: the beat comes from the leader. */
  following?: boolean;
  /** Narrow top bar: icons, beat light and key only. */
  compact?: boolean;
}

/**
 * What this phone plays during a setlist: the metronome click or the pad (one at a time), or
 * nothing. Tapping the one that is on turns it off. The beat keeps running underneath either way,
 * so a leader on pad still sends the click to the team.
 */
export function SoundButtons({ m, pad, padKey, mode, onModeChange, following, compact }: SoundButtonsProps) {
  if (!m.supported) return null;
  const height = 42;
  const metroOn = mode === 'metronome';
  const padOn = mode === 'pad';
  // Phones play sound only after a tap on the page: until then the button asks for one.
  const metroNeedsTap = metroOn && !m.audioRunning;
  const padNeedsTap = padOn && !pad.audioRunning;
  const source = following ? "leader's metronome" : 'metronome';
  const metroLabel = metroNeedsTap ? `Tap to hear the ${source}`
    : metroOn ? `Metronome on this phone, ${m.bpm} bpm${following ? ' (from the leader)' : ''}. Tap to turn off`
      : `Metronome off on this phone. Tap to hear the ${source}${padOn ? ' instead of the pad' : ''}`;
  const padLabel = !pad.playable ? 'Pad: this song has no key'
    : padOn && pad.failed ? 'The pad could not be loaded. Check the connection, then turn it off and on to try again'
    : padOn && pad.loading ? `Loading the pad in ${padKey}\u2026`
    : padNeedsTap ? `Tap to hear the pad in ${padKey}`
      : padOn ? `Pad in ${padKey} on this phone. Tap to turn off` : `Play a pad in ${padKey}${metroOn ? ' instead of the metronome' : ''}`;
  const tapMetro = () => {
    if (metroNeedsTap) { m.unlock(); return; }
    onModeChange(metroOn ? 'off' : 'metronome');
  };
  const tapPad = () => {
    if (padNeedsTap) { pad.unlock(); return; }
    onModeChange(padOn ? 'off' : 'pad');
  };
  return (
    <div className="sound-buttons" role="group" aria-label="Sound on this phone" data-no-swipe>
      <UnstyledButton className={`metro-button${metroOn && !metroNeedsTap ? ' running' : ''}${metroNeedsTap && m.running ? ' attention' : ''}`}
        aria-label={metroLabel} title={metroLabel} aria-pressed={metroOn} onClick={tapMetro} style={{ height }}>
        <IconMetronome size={20} aria-hidden />
        {!compact && <span className="metro-bpm">{m.bpm}</span>}
        <BeatLight m={m} />
      </UnstyledButton>
      <UnstyledButton className={`metro-button pad-button${padOn && !padNeedsTap ? ' running' : ''}${padNeedsTap ? ' attention' : ''}`}
        aria-label={padLabel} title={padLabel} aria-pressed={padOn} onClick={tapPad} disabled={!pad.playable} style={{ height }}>
        <IconWaveSine size={20} aria-hidden />
        <span className="metro-bpm">{compact ? padKey || 'Pad' : `Pad ${padKey}`}</span>
      </UnstyledButton>
    </div>
  );
}
