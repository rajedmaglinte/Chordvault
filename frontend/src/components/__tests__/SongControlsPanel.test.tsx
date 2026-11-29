import { fireEvent, render, screen } from '@testing-library/react';
import { TestWrapper } from '../../test/wrappers';
import { SongControlsPanel } from '../SongControlsPanel';
import type { ToolbarProps } from '../Toolbar';

const toolbar = (extra: Partial<ToolbarProps> = {}): ToolbarProps => ({
  currentKey: 'D', nashville: false, onNashvilleChange: vi.fn(), twoCol: false, onTwoColToggle: vi.fn(),
  fontSize: 0, onFontChange: vi.fn(), onReset: vi.fn(), onPickKey: vi.fn(), ...extra,
});

describe('song settings sheet: key', () => {
  it('the leader picks a key for everyone', () => {
    const onPickKey = vi.fn();
    render(<TestWrapper><SongControlsPanel toolbar={toolbar({ leaderKey: true, onPickKey })} /></TestWrapper>);
    fireEvent.click(screen.getByRole('button', { name: 'E' }));
    expect(onPickKey).toHaveBeenCalledWith('E');
    expect(screen.getByText(/for everyone with this setlist open/)).toBeInTheDocument();
  });

  it('team members see the key the leader set, with nothing to change it', () => {
    render(<TestWrapper><SongControlsPanel toolbar={toolbar()} /></TestWrapper>);
    expect(screen.queryByRole('group', { name: 'Transpose key' })).toBeNull();
    expect(screen.getByText(/Key D, set by the leader/)).toBeInTheDocument();
  });
});
