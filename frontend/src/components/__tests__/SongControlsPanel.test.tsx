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

  it('the leader sets the tempo and beats for everyone; the team only sees it', () => {
    const onChange = vi.fn();
    const { unmount } = render(<TestWrapper><SongControlsPanel toolbar={toolbar({ leaderKey: true, tempo: { bpm: 90, beats: 4, onChange } })} /></TestWrapper>);
    fireEvent.click(screen.getByRole('button', { name: 'Faster' }));
    expect(onChange).toHaveBeenLastCalledWith(91, 4);
    fireEvent.change(screen.getByLabelText('Beats per bar'), { target: { value: '3' } });
    expect(onChange).toHaveBeenLastCalledWith(90, 3);
    unmount();
    render(<TestWrapper><SongControlsPanel toolbar={toolbar({ tempo: { bpm: 90, beats: 4 } })} /></TestWrapper>);
    expect(screen.queryByRole('button', { name: 'Faster' })).toBeNull();
    expect(screen.getByText(/Metronome/, { selector: 'p' })).toHaveTextContent('Metronome 90 bpm · 4/4, set by the leader');
  });
});
