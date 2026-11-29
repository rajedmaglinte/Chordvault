import { UnstyledButton } from '@mantine/core';
import { IconMetronome, IconVolumeOff } from '@tabler/icons-react';
import type { Metronome } from '../hooks/useMetronome';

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

/** While following live: whether this phone plays the leader's metronome. */
export interface FollowMetronome {
  /** Sound on for this phone (on by default). */
  on: boolean;
  /** The phone allows sound yet (some only after a tap on the page). */
  audioReady?: boolean;
  /** The leader's metronome is running now. */
  leaderPlaying: boolean;
  onToggle: () => void;
}

/**
 * Tap to start, tap to stop. Tempo and beats per bar are set ahead of time (per song in the
 * setlist editor), and sound/volume in the settings menu, so nothing opens over the lyrics.
 * While following live, the tap instead turns on (or off) the leader's metronome on this phone.
 */
export function MetronomeControl({ m, size = 'input-md', follow }: { m: Metronome; size?: 'input-md' | 'input-sm'; follow?: FollowMetronome }) {
  if (!m.supported) return null;
  const height = size === 'input-md' ? 42 : 36;
  if (follow) {
    const needsTap = follow.on && follow.audioReady === false;
    const label = needsTap ? "Tap to hear the leader's metronome"
      : !follow.on ? `Leader's metronome is off on this phone${follow.leaderPlaying ? ' (playing now)' : ''}. Tap to turn on`
        : follow.leaderPlaying ? `Leader's metronome, ${m.bpm} bpm. Tap to turn off on this phone` : "Leader's metronome is on for this phone; waiting for the leader. Tap to turn off";
    return (
      <UnstyledButton className={`metro-button${m.running ? ' running' : ''}${(!follow.on || needsTap) && follow.leaderPlaying ? ' attention' : ''}`}
        aria-label={label} title={label} aria-pressed={follow.on && !needsTap} onClick={follow.onToggle} style={{ height }} data-no-swipe>
        {follow.on && !needsTap ? <IconMetronome size={20} aria-hidden /> : <IconVolumeOff size={20} aria-hidden />}
        <span className="metro-tag">Leader</span>
        {m.running && <span className="metro-bpm">{m.bpm}</span>}
        <BeatLight m={m} />
      </UnstyledButton>
    );
  }
  const label = m.running ? `Stop metronome (${m.bpm} bpm)` : `Start metronome at ${m.bpm} bpm${m.hasTempo ? '' : ' (song has no tempo)'}`;
  return (
    <UnstyledButton className={`metro-button${m.running ? ' running' : ''}`} aria-label={label} title={label} aria-pressed={m.running}
      onClick={m.toggle} style={{ height }} data-no-swipe>
      <IconMetronome size={20} aria-hidden />
      <span className="metro-bpm">{m.bpm}</span>
      <BeatLight m={m} />
    </UnstyledButton>
  );
}
