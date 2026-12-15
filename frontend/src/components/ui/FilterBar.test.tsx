import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FilterBar } from './FilterBar';

describe('FilterBar', () => {
  it('forwards search, select changes, and reset action', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const onType = vi.fn();
    const onReset = vi.fn();

    render(
      <FilterBar
        search={{ label: 'Search roles', value: 'eng', onChange: onSearch }}
        selects={[
          {
            id: 'type',
            label: 'Role type',
            value: '',
            options: [
              { value: '', label: 'All types' },
              { value: 'placement', label: 'Placement' },
              { value: 'internship', label: 'Internship' },
            ],
            onChange: onType,
          },
        ]}
        hasActiveFilters
        onReset={onReset}
      />
    );

    await user.type(screen.getByLabelText('Search roles'), 'x');
    expect(onSearch).toHaveBeenCalledWith('engx');

    await user.selectOptions(screen.getByLabelText('Role type'), 'internship');
    expect(onType).toHaveBeenCalledWith('internship');

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
