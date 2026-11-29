import { ActionIcon, Divider, Group } from '@mantine/core';
import { IconDownload, IconRestore } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { SetlistDefaultsButton } from './SetlistDefaultsButton';
import { ColumnsToggle, FitButton, KeyGroup, TextSizeGroup } from './ToolbarControls';

export interface ToolbarProps {
  currentKey: string;
  nashville: boolean;
  nashvilleDisabled?: boolean;
  onNashvilleChange: (checked: boolean) => void;
  twoCol: boolean;
  onTwoColToggle: () => void;
  fontSize: number;
  onFontChange: (delta: number) => void;
  onReset: () => void;
  onPickKey: (key: string) => void;
  onAutoFit?: () => void;
  onSaveOnline?: () => void;
  onSaveLocal?: () => void;
  onExportPdf?: () => void;
  isModified?: boolean;
  overrides?: { num?: boolean; twoCol?: boolean; font?: boolean };
  settingsPanel?: ReactNode;
  renderKey?: number | string;
  canReset?: boolean;
  /** The viewer leads this setlist: a key change goes to everyone and is saved. */
  leaderKey?: boolean;
  /** This song's metronome tempo; `onChange` only for the leader (it goes to everyone and is saved). */
  tempo?: {
    bpm: number; beats: number; onChange?: (bpm: number | null, beats: number | null) => void;
    /** Not following: whether the metronome runs for this song (off for a song without a click). */
    running?: boolean; onRunningChange?: (on: boolean) => void; forEveryone?: boolean;
  };
}

export function Toolbar({ dense, ...props }: ToolbarProps & { dense?: boolean }) {
  const { twoCol, fontSize, onReset, onAutoFit, onExportPdf, settingsPanel, canReset = fontSize !== 0 || twoCol, overrides = {} } = props;
  return (
    <Group className="transpose-bar" role="group" aria-label="Display" gap="xs">
      <KeyGroup {...props} dense={dense} numOverridden={overrides.num} />
      <TextSizeGroup dense={dense} onFontChange={props.onFontChange} overridden={overrides.font} />
      {onAutoFit && <FitButton dense={dense} onAutoFit={onAutoFit} />}
      <ColumnsToggle twoCol={twoCol} onTwoColToggle={props.onTwoColToggle} overridden={overrides.twoCol} />
      <Divider orientation="vertical" mx={4} />
      {onExportPdf && (
        <ActionIcon variant="subtle" size="input-md" aria-label="Export PDF" title="Export as PDF" onClick={onExportPdf}>
          <IconDownload size={20} aria-hidden />
        </ActionIcon>
      )}
      {settingsPanel && <SetlistDefaultsButton panel={settingsPanel} />}
      <ActionIcon variant="subtle" size="input-md" aria-label="Reset font and columns" title="Reset font and columns" onClick={onReset} disabled={!canReset}>
        <IconRestore size={20} aria-hidden />
      </ActionIcon>
    </Group>
  );
}
