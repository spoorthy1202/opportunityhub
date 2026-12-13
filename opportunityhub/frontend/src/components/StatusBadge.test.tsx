import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import StatusBadge, { NEXT_STATUSES } from './StatusBadge';

describe('StatusBadge', () => {
  it('renders the application status text with badge class', () => {
    render(<StatusBadge status="shortlisted" />);
    const el = screen.getByText('shortlisted');
    expect(el).toBeInTheDocument();
    expect(el).toHaveClass('badge');
  });

  it('exposes valid recruiter next transitions without terminal outgoing states', () => {
    expect(NEXT_STATUSES.applied).toEqual(['shortlisted', 'rejected']);
    expect(NEXT_STATUSES.shortlisted).toEqual(['interview', 'rejected']);
    expect(NEXT_STATUSES.interview).toEqual(['selected', 'rejected']);
    expect(NEXT_STATUSES.selected).toEqual([]);
    expect(NEXT_STATUSES.rejected).toEqual([]);
    expect(NEXT_STATUSES.withdrawn).toEqual([]);
  });
});
