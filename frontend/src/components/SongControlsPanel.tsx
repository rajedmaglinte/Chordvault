import { ActionIcon, Button, Group, NativeSelect, Stack, Switch, Text } from '@mantine/core';
import { IconMinus, IconPlus } from '@tabler/icons-react';
import { clampBpm } from '../hooks/useMetronome';
import { IconRestore } from '@tabler/icons-react';
import type { ToolbarProps } from './Toolbar';
import { KeyPicker } from './KeyPicker';
import { ColumnsToggle, FitButton, TextSizeGroup } from './ToolbarControls';

/**
 * Display controls for the song on screen (text size, fit, columns), kept in the settings
 * sheet on phones and tablets so the playing screen stays clear.
 */
export function SongControlsPanel({ toolbar, columns = true }: { toolbar: ToolbarProps; columns?: boolean }) {
  const overrides = toolbar.overrides ?? {};
  return (
    <Stack gap="md">
      <Text size="sm" fw={600} c="dimmed">This song</Text>
      {toolbar.leaderKey ? (
        <Stack gap={6}>
          <Text size="sm">Key <Text span fw={700} c="var(--cv-chord)" ff="var(--font-chord)">{toolbar.currentKey || '?'}</Text></Text>
          <KeyPicker currentKey={toolbar.currentKey} onPickKey={toolbar.onPickKey} />
          <Text size="xs" c="dimmed">
            Changes this song&rsquo;s key for everyone with this setlist open, saves it in the setlist and remembers it as your key for this song.
          </Text>
        </Stack>
      ) : (
        <Text size="xs" c="dimmed">
          Key {toolbar.currentKey || '?'}, set by the leader so the whole team plays in the same key.
        </Text>
      )}
      {toolbar.tempo && <TempoRow tempo={toolbar.tempo} />}
      {toolbar.tempo?.onRunningChange && (
        <Switch labelPosition="left" checked={!!toolbar.tempo.running} onChange={e => toolbar.tempo?.onRunningChange?.(e.currentTarget.checked)}
          styles={{ body: { justifyContent: 'space-between' } }}
          label={toolbar.tempo.forEveryone ? 'Metronome for this song (everyone)' : 'Metronome for this song'}
          description="Off for a song without a click; the next song starts it again." />
      )}
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm">Text size</Text>
        <Group gap={6} wrap="nowrap">
          <TextSizeGroup onFontChange={toolbar.onFontChange} overridden={overrides.font} />
          {toolbar.onAutoFit && <FitButton onAutoFit={toolbar.onAutoFit} />}
        </Group>
      </Group>
      {columns && (
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm">Columns</Text>
          <ColumnsToggle twoCol={toolbar.twoCol} onTwoColToggle={toolbar.onTwoColToggle} overridden={overrides.twoCol} />
        </Group>
      )}
      {toolbar.onReset && (
        <Group justify="flex-end">
          <Button variant="subtle" size="xs" leftSection={<IconRestore size={14} aria-hidden />} disabled={!toolbar.canReset} onClick={toolbar.onReset}>
            Reset this song&rsquo;s layout
          </Button>
        </Group>
      )}
    </Stack>
  );
}


/** The song's metronome tempo: the leader sets it for everyone; the team sees it. */
function TempoRow({ tempo }: { tempo: NonNullable<ToolbarProps['tempo']> }) {
  const { bpm, beats, onChange } = tempo;
  if (!onChange) {
    return <Text size="sm">Metronome <Text span fw={700}>{bpm} bpm</Text> &middot; {beats}/4, set by the leader</Text>;
  }
  const step = (d: number) => onChange(clampBpm(bpm + d), beats);
  return (
    <Group justify="space-between" wrap="nowrap" gap="xs">
      <Text size="sm">Metronome</Text>
      <Group gap={6} wrap="nowrap">
        <ActionIcon variant="default" size="lg" aria-label="Slower" onClick={() => step(-1)} onDoubleClick={() => step(-4)}><IconMinus size={16} aria-hidden /></ActionIcon>
        <Text fw={700} miw={64} ta="center" aria-live="polite">{bpm} bpm</Text>
        <ActionIcon variant="default" size="lg" aria-label="Faster" onClick={() => step(1)} onDoubleClick={() => step(4)}><IconPlus size={16} aria-hidden /></ActionIcon>
        <NativeSelect size="xs" aria-label="Beats per bar" value={String(beats)} w={64}
          data={['2', '3', '4', '6'].map(v => ({ value: v, label: `${v}/4` }))}
          onChange={e => onChange(bpm, Number(e.currentTarget.value))} />
      </Group>
    </Group>
  );
}
