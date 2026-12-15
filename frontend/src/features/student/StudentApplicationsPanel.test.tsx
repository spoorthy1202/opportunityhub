import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentApplicationsPanel } from './StudentApplicationsPanel';
import { ApiError } from '@/lib/api';

const listMyApplicationsMock = vi.fn();
const changeApplicationStatusMock = vi.fn();
const openResumeMock = vi.fn();
const getApplicationHistoryMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listMyApplications: (...args: unknown[]) => listMyApplicationsMock(...args),
    changeApplicationStatus: (...args: unknown[]) => changeApplicationStatusMock(...args),
    openResume: (...args: unknown[]) => openResumeMock(...args),
    getApplicationHistory: (...args: unknown[]) => getApplicationHistoryMock(...args),
  };
});

const ACTIVE_APP = {
  id: 'app-active',
  status: 'applied' as const,
  appliedAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  jobId: 'job-1',
  title: 'Software Engineer',
  type: 'placement' as const,
  deadline: '2027-06-01T12:00:00.000Z',
  companyName: 'Acme Technologies',
};

const TERMINAL_APP = {
  id: 'app-selected',
  status: 'selected' as const,
  appliedAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  jobId: 'job-2',
  title: 'Systems Engineer',
  type: 'placement' as const,
  deadline: '2027-06-01T12:00:00.000Z',
  companyName: 'Northstar Systems',
};

const PAST_DEADLINE_APP = {
  id: 'app-past',
  status: 'shortlisted' as const,
  appliedAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
  jobId: 'job-3',
  title: 'Legacy Role',
  type: 'internship' as const,
  deadline: '2025-01-01T12:00:00.000Z',
  companyName: 'Meridian Analytics',
};

describe('StudentApplicationsPanel', () => {
  beforeEach(() => {
    listMyApplicationsMock.mockReset();
    changeApplicationStatusMock.mockReset();
    openResumeMock.mockReset();
    getApplicationHistoryMock.mockReset();
  });

  it('requires withdrawal confirmation and only allows withdrawing active pre-deadline applications', async () => {
    const user = userEvent.setup();
    const onWithdrawn = vi.fn();

    listMyApplicationsMock.mockResolvedValue({
      data: [ACTIVE_APP, TERMINAL_APP, PAST_DEADLINE_APP],
      pagination: { page: 1, limit: 10, total: 3, totalPages: 1 },
    });
    changeApplicationStatusMock.mockResolvedValueOnce({
      id: 'app-active',
      from: 'applied',
      to: 'withdrawn',
      override: false,
    });

    render(<StudentApplicationsPanel studentId="stu-1" refreshKey={0} onWithdrawn={onWithdrawn} />);

    expect(await screen.findByText('Software Engineer')).toBeInTheDocument();
    // Only the active pre-deadline app renders a Withdraw button
    const withdrawButtons = screen.getAllByRole('button', { name: 'Withdraw' });
    expect(withdrawButtons).toHaveLength(1);

    // Clicking Withdraw opens confirmation modal; Cancel does not submit
    await user.click(withdrawButtons[0]);
    expect(screen.getByRole('dialog', { name: 'Withdraw application' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(changeApplicationStatusMock).not.toHaveBeenCalled();

    // Re-open and confirm withdrawal
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getByRole('button', { name: 'Confirm withdrawal' }));

    expect(changeApplicationStatusMock).toHaveBeenCalledWith('app-active', { status: 'withdrawn' });
    await waitFor(() => expect(onWithdrawn).toHaveBeenCalledWith('Software Engineer'));
  });

  it('filters by status and passes applicationId to openResume for authoritative snapshot download', async () => {
    const user = userEvent.setup();
    listMyApplicationsMock.mockResolvedValueOnce({
      data: [ACTIVE_APP],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    listMyApplicationsMock.mockResolvedValueOnce({
      data: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
    });
    openResumeMock.mockResolvedValueOnce(undefined);

    render(<StudentApplicationsPanel studentId="stu-1" refreshKey={0} onWithdrawn={vi.fn()} />);

    await screen.findByText('Software Engineer');

    // Snapshot preview passes BOTH studentId and applicationId
    await user.click(screen.getByRole('button', { name: 'Submitted PDF' }));
    expect(openResumeMock).toHaveBeenCalledWith('stu-1', 'app-active');

    // Status filtering forwards status param and renders filtered empty state
    await user.selectOptions(screen.getByLabelText('Status'), 'withdrawn');
    await waitFor(() => {
      expect(listMyApplicationsMock).toHaveBeenLastCalledWith(
        { page: 1, limit: 10, status: 'withdrawn' },
        expect.any(AbortSignal)
      );
    });
    expect(await screen.findByText('No applications with this status')).toBeInTheDocument();
  });

  it('handles failed load, failed withdrawal, and missing snapshot PDF errors cleanly', async () => {
    const user = userEvent.setup();

    // 1. Initial load failure
    listMyApplicationsMock.mockRejectedValueOnce(new ApiError(500, 'Failed to load applications'));
    const { rerender } = render(
      <StudentApplicationsPanel studentId="stu-1" refreshKey={0} onWithdrawn={vi.fn()} />
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load applications');

    // 2. Retry succeeds, then withdrawal and snapshot preview fail
    listMyApplicationsMock.mockResolvedValue({
      data: [ACTIVE_APP],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Software Engineer');

    openResumeMock.mockRejectedValueOnce(new ApiError(404, 'No resume was submitted with this application'));
    await user.click(screen.getByRole('button', { name: 'Submitted PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No resume was submitted with this application'
    );

    changeApplicationStatusMock.mockRejectedValueOnce(new ApiError(400, 'Cannot withdraw after the deadline'));
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    await user.click(screen.getByRole('button', { name: 'Confirm withdrawal' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot withdraw after the deadline');

    rerender(<StudentApplicationsPanel studentId="stu-1" refreshKey={1} onWithdrawn={vi.fn()} />);
    expect(await screen.findByText('Software Engineer')).toBeInTheDocument();
  });
});
