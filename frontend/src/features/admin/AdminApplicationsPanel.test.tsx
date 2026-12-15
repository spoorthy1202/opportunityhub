import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminApplicationsPanel } from './AdminApplicationsPanel';
import {
  ApiError,
  changeApplicationStatus,
  getApplicationHistory,
  listAdminApplications,
  openResume,
} from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listAdminApplications: vi.fn(),
    changeApplicationStatus: vi.fn(),
    getApplicationHistory: vi.fn(),
    openResume: vi.fn(),
  };
});

const mockedList = vi.mocked(listAdminApplications);
const mockedChangeStatus = vi.mocked(changeApplicationStatus);
const mockedHistory = vi.mocked(getApplicationHistory);
const mockedOpenResume = vi.mocked(openResume);

describe('AdminApplicationsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('opens authoritative snapshot PDF, enforces audit note in accessible override modal, and loads history', async () => {
    const user = userEvent.setup();
    const promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => null);
    const onMutated = vi.fn();

    mockedList.mockResolvedValue({
      data: [
        {
          id: 'app-1',
          status: 'applied',
          studentId: 'stu-1',
          hasResume: true,
          studentName: 'Asha Student',
          jobTitle: 'Software Engineer',
          companyName: 'Acme Technologies',
        },
        {
          id: 'app-2',
          status: 'shortlisted',
          studentId: 'stu-2',
          hasResume: false,
          studentName: 'Ben Student',
          jobTitle: 'Data Analyst',
          companyName: 'Northstar Labs',
        },
      ],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
    });
    mockedOpenResume.mockResolvedValue(undefined);
    mockedChangeStatus.mockResolvedValue({
      id: 'app-1',
      from: 'applied',
      to: 'selected',
      override: true,
    });
    mockedHistory.mockResolvedValue([
      {
        from: null,
        to: 'applied',
        isOverride: false,
        note: 'Student applied',
        at: '2026-12-01T10:00:00.000Z',
        actorName: 'Asha Student',
        actorRole: 'student',
      },
    ]);

    render(
      <AdminApplicationsPanel
        refreshSignal={0}
        onOpenApplyModal={vi.fn()}
        onMutated={onMutated}
      />
    );

    expect(await screen.findByText('Asha Student')).toBeInTheDocument();
    expect(screen.getByText('No resume')).toBeInTheDocument();

    // Authoritative snapshot download uses (studentId, applicationId)
    await user.click(screen.getByRole('button', { name: 'Submitted PDF' }));
    expect(mockedOpenResume).toHaveBeenCalledWith('stu-1', 'app-1');

    // Open accessible override modal (never window.prompt)
    const overrideButtons = screen.getAllByRole('button', { name: 'Override status' });
    await user.click(overrideButtons[0]);
    expect(promptSpy).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog', { name: 'Administrative status override' });
    expect(dialog).toBeInTheDocument();

    // Reject empty/whitespace audit note
    await user.type(screen.getByLabelText(/Audit reason/i), '   ');
    await user.click(screen.getByRole('button', { name: 'Confirm status override' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/audit reason is required/i);
    expect(mockedChangeStatus).not.toHaveBeenCalled();

    // Select target status and provide valid audit reason
    await user.selectOptions(screen.getByLabelText('Target status'), 'selected');
    await user.clear(screen.getByLabelText(/Audit reason/i));
    await user.type(screen.getByLabelText(/Audit reason/i), 'Placement committee approval');
    await user.click(screen.getByRole('button', { name: 'Confirm status override' }));

    await waitFor(() =>
      expect(mockedChangeStatus).toHaveBeenCalledWith('app-1', {
        status: 'selected',
        note: 'Placement committee approval',
        override: true,
      })
    );
    expect(onMutated).toHaveBeenCalledWith(expect.stringMatching(/Overrode Asha Student/));

    // Open shared history modal
    const historyButtons = screen.getAllByRole('button', { name: 'History' });
    await user.click(historyButtons[0]);
    expect(await screen.findByRole('dialog', { name: 'Application status history' })).toBeInTheDocument();
    expect(await screen.findByText('Student applied')).toBeInTheDocument();

    promptSpy.mockRestore();
  }, 15000);

  it('forwards status filters and renders API load errors cleanly', async () => {
    const user = userEvent.setup();
    mockedList
      .mockResolvedValueOnce({
        data: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      })
      .mockRejectedValueOnce(new ApiError(500, 'Applications unavailable'));

    render(
      <AdminApplicationsPanel
        refreshSignal={0}
        onOpenApplyModal={vi.fn()}
        onMutated={vi.fn()}
      />
    );

    expect(await screen.findByText('No applications recorded yet')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Status'), 'selected');
    expect(await screen.findByRole('alert')).toHaveTextContent('Applications unavailable');
    expect(mockedList).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'selected', page: 1, limit: 20 }),
      expect.any(AbortSignal)
    );
  });
});
