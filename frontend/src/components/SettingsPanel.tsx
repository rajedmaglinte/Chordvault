import { ActionIcon, Button, Group, SegmentedControl, Slider, Stack, Switch, Text } from '@mantine/core';
import type { SoundMode } from './MetronomeControl';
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
            <Slider flex={1} maw={160} min={0} max={1} step={0.05} value={metronomeVolume} onChange={onMetronomeVolumeChange} label={null} aria-label="Metronome volume" />
          </Group>
        )}
        {soundMode === 'pad' && padVolume !== undefined && onPadVolumeChange && (
          <Group justify="space-between" wrap="nowrap" gap="md">
            <Text size="sm">Pad volume</Text>
            <Slider flex={1} maw={160} min={0} max={1} step={0.05} value={padVolume} onChange={onPadVolumeChange} label={null} aria-label="Pad volume" />
          </Group>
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
