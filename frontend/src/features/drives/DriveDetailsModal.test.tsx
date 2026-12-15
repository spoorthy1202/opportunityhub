import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveDetailsModal } from './DriveDetailsModal';
import { openJobDescription } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    openJobDescription: vi.fn(),
  };
});

const mockedOpenJd = vi.mocked(openJobDescription);

describe('DriveDetailsModal', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('renders drive profiles (distinguishing undisclosed vs explicit compensation), rounds (including TBA), and opens JD PDF', async () => {
    const user = userEvent.setup();
    mockedOpenJd.mockResolvedValue(undefined);

    render(
      <DriveDetailsModal
        job={{
          id: 'job-1',
          title: 'Campus Engineering Drive',
          description: 'Full campus hiring details',
          type: 'placement',
          minCgpa: 7.5,
          maxBacklogs: 0,
          allowedBranches: ['CSE', 'ISE'],
          deadline: '2029-05-01T10:00:00.000Z',
          isOpen: true,
          createdAt: '2026-01-01T10:00:00.000Z',
          companyId: 'c-1',
          companyName: 'Acme Technologies',
          preferenceMode: 'ranked_two',
          hasJd: true,
          profiles: [
            { id: 'p-1', title: 'Backend Engineer', compensation: '14 - 16 LPA', description: 'API team', sortOrder: 0 },
            { id: 'p-2', title: 'Frontend Engineer', compensation: null, description: 'Web team', sortOrder: 1 },
          ],
          rounds: [
            { id: 'r-1', name: 'Online Test', scheduledAt: '2029-05-05T10:00:00.000Z', details: 'Proctored', sortOrder: 0 },
            { id: 'r-2', name: 'HR Round', scheduledAt: null, details: 'After technical panel', sortOrder: 1 },
          ],
        }}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText('Full campus hiring details')).toBeInTheDocument();
    expect(screen.getByText('14 - 16 LPA')).toBeInTheDocument();
    expect(screen.getByText('Undisclosed')).toBeInTheDocument();
    expect(screen.getByText(/Online Test/)).toBeInTheDocument();
    expect(screen.getByText('Schedule not yet announced')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open JD PDF' }));
    expect(mockedOpenJd).toHaveBeenCalledWith('job-1');
  });
});
