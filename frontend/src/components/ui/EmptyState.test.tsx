import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('renders title, description, and optional action', () => {
    render(
      <EmptyState
        title="No matching roles"
        description="Try clearing your filters."
        action={<button type="button">Reset filters</button>}
      />
    );

    expect(screen.getByText('No matching roles')).toBeInTheDocument();
    expect(screen.getByText('Try clearing your filters.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeInTheDocument();
  });
});
