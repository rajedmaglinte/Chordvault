import { useEffect, useState } from 'react';
import { ActionIcon, Button, Group, SegmentedControl, Slider, Stack, Switch, Text } from '@mantine/core';
import type { SoundMode } from './MetronomeControl';
import type { PadTone } from '../hooks/usePad';
import { IconRestore } from '@tabler/icons-react';

const switchStyles = { body: { justifyContent: 'space-between' } };

interface SettingsPanelProps {
  nashville: boolean;
  onNashvilleChange: (val: boolean) => void;
  hideYt: boolean;
  onHideYtChange: (val: boolean) => void;
  twoCol: boolean;
  onTwoColChange: (val: boolean) => void;
  fontSize: number;
  onFontChange: (delta: number) => void;
  onFontReset: () => void;
  keepScreenOn?: boolean;
  onKeepScreenOnChange?: (val: boolean) => void;
  /** What this phone plays: metronome click, pad, or nothing (the beat light keeps going); and volumes. */
  soundMode?: SoundMode;
  onSoundModeChange?: (mode: SoundMode) => void;
  metronomeVolume?: number;
  onMetronomeVolumeChange?: (val: number) => void;
  padVolume?: number;
  onPadVolumeChange?: (val: number) => void;
  /** The pad's tone on this phone (each 0 to 1; 0.5 is the standard sound). */
  padTone?: PadTone;
  onPadToneChange?: (patch: Partial<PadTone>) => void;
  onPadToneReset?: () => void;
  /** Add a higher layer that phone speakers can play (they cannot play the pad's low notes). */
  padPhoneSpeaker?: boolean;
  onPadPhoneSpeakerChange?: (on: boolean) => void;
}

export function SettingsPanel({
  nashville,
  onNashvilleChange,
  hideYt,
  onHideYtChange,
  twoCol,
  onTwoColChange,
  fontSize,
  onFontChange,
  onFontReset,
  keepScreenOn,
  onKeepScreenOnChange,
  soundMode,
  onSoundModeChange,
  metronomeVolume,
  onMetronomeVolumeChange,
  padVolume,
  onPadVolumeChange,
  padTone,
  onPadToneChange,
  onPadToneReset,
  padPhoneSpeaker,
  onPadPhoneSpeakerChange,
}: SettingsPanelProps) {
  return (
    <>
      <Text size="sm" fw={600} c="dimmed" mb="md">Setlist defaults for all songs</Text>
      <Stack gap="md">
        {keepScreenOn !== undefined && onKeepScreenOnChange && (
          <Switch labelPosition="left" label="Keep screen on" checked={keepScreenOn} onChange={(e) => onKeepScreenOnChange(e.target.checked)} styles={switchStyles} />
        )}
        {soundMode !== undefined && onSoundModeChange && (
          <Stack gap={6}>
            <Group justify="space-between" wrap="nowrap" gap="md">
              <Text size="sm" id="sound-mode-label">Sound on this phone</Text>
              <SegmentedControl size="xs" value={soundMode} onChange={(v) => onSoundModeChange(v as SoundMode)} aria-labelledby="sound-mode-label"
                data={[{ value: 'metronome', label: 'Metronome' }, { value: 'pad', label: 'Pad' }, { value: 'off', label: 'Off' }]} />
            </Group>
            <Text size="xs" c="dimmed">Only this phone. The beat light keeps going, and a leader on Pad or Off still sends the click to the team.</Text>
          </Stack>
        )}
        {soundMode === 'metronome' && metronomeVolume !== undefined && onMetronomeVolumeChange && (
          <Group justify="space-between" wrap="nowrap" gap="md">
            <Text size="sm">Metronome volume</Text>
            <Slider flex={1} maw={160} min={0} max={1} step={0.05} value={metronomeVolume} onChange={onMetronomeVolumeChange} label={null} thumbLabel="Metronome volume" />
          </Group>
        )}
        {soundMode === 'pad' && padVolume !== undefined && onPadVolumeChange && (
          <Group justify="space-between" wrap="nowrap" gap="md">
            <Text size="sm">Pad volume</Text>
            <Slider flex={1} maw={160} min={0} max={1} step={0.05} value={padVolume} onChange={onPadVolumeChange} label={null} thumbLabel="Pad volume" />
          </Group>
        )}
        {soundMode === 'pad' && padPhoneSpeaker !== undefined && onPadPhoneSpeakerChange && (
          <Switch labelPosition="left" checked={padPhoneSpeaker} onChange={(e) => onPadPhoneSpeakerChange(e.currentTarget.checked)} styles={switchStyles}
            label="Pad on the phone speaker"
            description="Phone speakers cannot play the pad's low notes. On: adds a soft higher layer so they can. Leave off for the main speakers or headphones." />
        )}
        {soundMode === 'pad' && padTone && onPadToneChange && (
          <PadToneControls tone={padTone} onChange={onPadToneChange} onReset={onPadToneReset} />
        )}
        <Switch labelPosition="left" label="Number notation" checked={nashville} onChange={(e) => onNashvilleChange(e.target.checked)} styles={switchStyles} />
        <Switch labelPosition="left" label="Hide YouTube" checked={hideYt} onChange={(e) => onHideYtChange(e.target.checked)} styles={switchStyles} />
        <Switch labelPosition="left" label="Multi-column layout" checked={twoCol} onChange={(e) => onTwoColChange(e.target.checked)} styles={switchStyles} />
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm">Font size</Text>
          <Group gap={6} wrap="nowrap">
            <Button.Group>
              <Button size="md" px="sm" aria-label="Decrease default font size" onClick={() => onFontChange(-1)}>A&#8722;</Button>
              <Button size="md" px="sm" aria-label="Increase default font size" onClick={() => onFontChange(1)}>A+</Button>
            </Button.Group>
            <ActionIcon size="input-md" aria-label="Reset default font size" title="Reset" disabled={fontSize === 0} onClick={onFontReset}>
              <IconRestore size={18} aria-hidden />
            </ActionIcon>
          </Group>
        </Group>
      </Stack>
    </>
  );
}

const TONE_ROWS: { key: keyof PadTone; label: string; low: string; high: string; /** Applied when the slider is let go (it rebuilds the room). */ onRelease?: boolean }[] = [
  { key: 'bass', label: 'Bass', low: 'Less', high: 'More' },
  { key: 'bright', label: 'Brightness', low: 'Darker', high: 'Brighter' },
  { key: 'room', label: 'Room size', low: 'Smaller', high: 'Bigger', onRelease: true },
  { key: 'reverb', label: 'Reverb', low: 'Drier', high: 'Wetter' },
];

/** The pad's tone on this phone: bass, brightness, room size and reverb, heard as you move them. */
function PadToneControls({ tone, onChange, onReset }: { tone: PadTone; onChange: (patch: Partial<PadTone>) => void; onReset?: () => void }) {
  const standard = Object.values(tone).every(v => Math.abs(v - 0.5) < 0.001);
  return (
    <Stack gap={8} pl="sm" style={{ borderLeft: '2px solid var(--mantine-color-default-border)' }}>
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" fw={600}>Pad tone</Text>
        {onReset && <Button size="compact-xs" variant="subtle" disabled={standard} onClick={onReset} leftSection={<IconRestore size={12} aria-hidden />}>Standard</Button>}
      </Group>
      {TONE_ROWS.map(row => (
        <Group key={row.key} justify="space-between" wrap="nowrap" gap="md">
          <Text size="sm" miw={84}>{row.label}</Text>
          <ToneSlider value={tone[row.key]} label={row.label} low={row.low} high={row.high}
            onChange={v => onChange({ [row.key]: v })} live={!row.onRelease} />
        </Group>
      ))}
    </Stack>
  );
}

function ToneSlider({ value, label, low, high, onChange, live }: { value: number; label: string; low: string; high: string; onChange: (v: number) => void; live: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Slider flex={1} maw={180} min={0} max={1} step={0.05} value={draft} label={null}
      thumbLabel={label} thumbProps={{ 'aria-valuetext': draft < 0.45 ? low : draft > 0.55 ? high : 'Standard' }}
      marks={[{ value: 0.5 }]}
      onChange={v => { setDraft(v); if (live) onChange(v); }}
      onChangeEnd={v => { if (!live) onChange(v); }} />
  );
}
