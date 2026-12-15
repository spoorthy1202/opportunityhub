import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecruiterOpportunitiesPanel } from './RecruiterOpportunitiesPanel';
import { ApiError } from '@/lib/api';

const listJobsMock = vi.fn();
const patchJobMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listJobs: (...args: unknown[]) => listJobsMock(...args),
    patchJob: (...args: unknown[]) => patchJobMock(...args),
  };
});

const OPEN_JOB = {
  id: 'job-open',
  title: 'Software Engineer',
  description: 'Backend platform',
  type: 'placement' as const,
  minCgpa: 7.5,
  maxBacklogs: 0,
  allowedBranches: ['CSE', 'ISE'],
  deadline: '2027-06-01T12:00:00.000Z',
  isOpen: true,
  createdAt: '2026-12-01T12:00:00.000Z',
  companyId: 'comp-1',
  companyName: 'Acme Technologies',
};

const CLOSED_EXPIRED_JOB = {
  id: 'job-closed-exp',
  title: 'Spring Intern',
  description: 'Past cohort',
  type: 'internship' as const,
  minCgpa: 7.0,
  maxBacklogs: 0,
  allowedBranches: [],
  deadline: '2025-01-01T12:00:00.000Z',
  isOpen: false,
  createdAt: '2026-11-01T12:00:00.000Z',
  companyId: 'comp-1',
  companyName: 'Acme Technologies',
};

describe('RecruiterOpportunitiesPanel', () => {
  beforeEach(() => {
    listJobsMock.mockReset();
    patchJobMock.mockReset();
  });

  it('distinguishes manually closed vs expired jobs and warns when reopening an expired deadline', async () => {
    const user = userEvent.setup();
    const onStatusToggled = vi.fn();
    const onSelectApplicants = vi.fn();

    listJobsMock.mockResolvedValue({
      data: [OPEN_JOB, CLOSED_EXPIRED_JOB],
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
    });
    patchJobMock.mockResolvedValueOnce({ ok: true });

    render(
      <RecruiterOpportunitiesPanel
        funnelByJobId={{
          'job-open': {
            jobId: 'job-open',
            title: 'Software Engineer',
            companyName: 'Acme Technologies',
            deadline: OPEN_JOB.deadline,
            eligible: 5,
            applied: 3,
            shortlisted: 1,
            interview: 1,
            selected: 1,
          },
        }}
        refreshKey={0}
        onSelectApplicants={onSelectApplicants}
        onStatusToggled={onStatusToggled}
        onOpenCreate={vi.fn()}
      />
    );

    expect(await screen.findByText('Software Engineer')).toBeInTheDocument();
    expect(screen.getByText('Deadline passed')).toBeInTheDocument();
    expect(screen.getByText('Eligible: 5')).toBeInTheDocument();

    // Selecting Applicants forwards jobId
    await user.click(screen.getByRole('button', { name: 'Applicants (3)' }));
    expect(onSelectApplicants).toHaveBeenCalledWith('job-open');

    // Reopening an expired closed job displays an explicit deadline warning
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(screen.getByRole('dialog', { name: 'Reopen opportunity' })).toBeInTheDocument();
    expect(screen.getByText(/reopening does not extend the deadline/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm reopen' }));
    await waitFor(() => {
      expect(patchJobMock).toHaveBeenCalledWith('job-closed-exp', { isOpen: true });
      expect(onStatusToggled).toHaveBeenCalledWith('Reopened Spring Intern.');
    });
  });

  it('forwards availability filter and renders error banner on load failure', async () => {
    const user = userEvent.setup();
    listJobsMock.mockRejectedValueOnce(new ApiError(500, 'Could not query jobs'));
    listJobsMock.mockResolvedValueOnce({
      data: [OPEN_JOB],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    listJobsMock.mockResolvedValueOnce({
      data: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
    });

    render(
      <RecruiterOpportunitiesPanel
        funnelByJobId={{}}
        refreshKey={0}
        onSelectApplicants={vi.fn()}
        onStatusToggled={vi.fn()}
        onOpenCreate={vi.fn()}
      />
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not query jobs');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Software Engineer');

    await user.selectOptions(screen.getByLabelText('Availability'), 'closed');
    await waitFor(() => {
      expect(listJobsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, limit: 10, status: 'closed' }),
        expect.any(AbortSignal)
      );
    });
    expect(await screen.findByText('No matching opportunities')).toBeInTheDocument();
  });
});
