import { fireEvent, render, screen } from '@testing-library/react';
import { TestWrapper } from '../../test/wrappers';
import { SongSortSelect, asSongSort } from '../SongSortSelect';
import { libraryQueryString } from '../../lib/libraryQuery';

describe('song list sort', () => {
  it('offers A-Z, Z-A and recently added', () => {
    const onChange = vi.fn();
    render(<TestWrapper><SongSortSelect value="az" onChange={onChange} /></TestWrapper>);
    const select = screen.getByLabelText('Sort');
    expect([...select.querySelectorAll('option')].map(o => o.textContent)).toEqual(['A–Z', 'Z–A', 'Recently added']);
    fireEvent.change(select, { target: { value: 'recent' } });
    expect(onChange).toHaveBeenCalledWith('recent');
  });

  it('defaults to A-Z and only sends other orders to the server', () => {
    expect(asSongSort(undefined)).toBe('az');
    expect(asSongSort('bogus')).toBe('az');
    expect(libraryQueryString({ sort: 'az' })).not.toContain('sort');
    expect(libraryQueryString({ sort: 'za' })).toContain('sort=za');
  });
});
