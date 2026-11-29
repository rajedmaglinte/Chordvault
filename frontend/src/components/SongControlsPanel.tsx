import { Button, Group, Stack, Text } from '@mantine/core';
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

