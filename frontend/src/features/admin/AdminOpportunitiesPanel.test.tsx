import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminOpportunitiesPanel } from './AdminOpportunitiesPanel';
import { isoToLocalDateTimeInput, localDateTimeInputToIso } from './deadlineUtils';
import { listJobApplicants, listJobs, openResume, patchJob } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listJobs: vi.fn(),
    patchJob: vi.fn(),
    listJobApplicants: vi.fn(),
    openResume: vi.fn(),
  };
});

const mockedListJobs = vi.mocked(listJobs);
const mockedPatchJob = vi.mocked(patchJob);
const mockedListApplicants = vi.mocked(listJobApplicants);
const mockedOpenResume = vi.mocked(openResume);

describe('deadlineUtils', () => {
  it('round-trips local datetime strings and UTC ISO timestamps without unintended shifts', () => {
    const localInput = '2028-06-15T14:30';
    const iso = localDateTimeInputToIso(localInput);
    expect(iso).not.toBeNull();
    expect(iso!.endsWith('Z')).toBe(true);
    expect(isoToLocalDateTimeInput(iso!)).toBe(localInput);
    expect(localDateTimeInputToIso('2028-02-30T10:00')).toBeNull();
  });
});

describe('AdminOpportunitiesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('distinguishes marked-open expired roles, warns on reopen, updates deadlines, and previews applicant snapshots', async () => {
    const user = userEvent.setup();
    const onMutated = vi.fn();

    mockedListJobs.mockResolvedValue({
      data: [
        {
          id: 'job-expired-open',
          title: 'Expired Open Role',
          description: '',
          type: 'placement',
          minCgpa: 7.0,
          maxBacklogs: 0,
          allowedBranches: ['CSE'],
          deadline: '2022-05-01T10:00:00.000Z',
          isOpen: true,
          createdAt: '2022-04-01T10:00:00.000Z',
          companyId: 'c-1',
          companyName: 'Acme',
        },
        {
          id: 'job-expired-closed',
          title: 'Expired Closed Role',
          description: '',
          type: 'internship',
          minCgpa: 6.5,
          maxBacklogs: 1,
          allowedBranches: [],
          deadline: '2022-05-02T10:00:00.000Z',
          isOpen: false,
          createdAt: '2022-04-02T10:00:00.000Z',
          companyId: 'c-2',
          companyName: 'Northstar',
        },
      ],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
    });
    mockedPatchJob.mockResolvedValue({ ok: true });
    mockedListApplicants.mockResolvedValue({
      data: [
        {
          id: 'app-9',
          status: 'applied',
          appliedAt: '2026-01-01T10:00:00.000Z',
          updatedAt: '2026-01-01T10:00:00.000Z',
          studentId: 'stu-9',
          name: 'Chitra Student',
          email: 'chitra@oh.dev',
          branch: 'CSE',
          cgpa: 8.9,
          backlogs: 0,
          hasResume: true,
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
    mockedOpenResume.mockResolvedValue(undefined);

    render(
      <AdminOpportunitiesPanel
        perJob={[
          {
            jobId: 'job-expired-open',
            title: 'Expired Open Role',
            companyName: 'Acme',
            deadline: '2022-05-01T10:00:00.000Z',
            eligible: 4,
            applied: 1,
            shortlisted: 0,
            interview: 0,
            selected: 0,
          },
        ]}
        refreshSignal={0}
        onMutated={onMutated}
      />
    );

    expect(await screen.findByText('Expired Open Role')).toBeInTheDocument();
    expect(screen.getByText('Marked open', { selector: '.tag' })).toBeInTheDocument();
    expect(screen.getByText('Closed', { selector: '.tag' })).toBeInTheDocument();
    expect(screen.getAllByText('Deadline passed')).toHaveLength(2);

    // Reopen expired closed role shows explicit deadline warning
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/deadline has already passed/i);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // Update deadline modal rejects unchanged no-op, then saves new deadline + optional reopen
    const updateBtns = screen.getAllByRole('button', { name: 'Update deadline' });
    await user.click(updateBtns[1]); // Expired Closed Role
    await user.click(screen.getByRole('button', { name: 'Save deadline' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Modify the deadline/i);

    const input = screen.getByLabelText(/New deadline/i);
    await user.clear(input);
    await user.type(input, '2029-10-20T16:45');
    await user.click(screen.getByLabelText(/Also reopen this opportunity/i));
    await user.click(screen.getByRole('button', { name: 'Save deadline' }));

    const expectedIso = localDateTimeInputToIso('2029-10-20T16:45');
    await waitFor(() =>
      expect(mockedPatchJob).toHaveBeenCalledWith('job-expired-closed', {
        deadline: expectedIso,
        isOpen: true,
      })
    );
    expect(onMutated).toHaveBeenCalledWith(expect.stringMatching(/Updated deadline/));

    // Inspect role applicants modal & open authoritative resume snapshot
    await user.click(screen.getByRole('button', { name: 'Applicants (1)' }));
    expect(await screen.findByText('Chitra Student')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submitted PDF' }));
    expect(mockedOpenResume).toHaveBeenCalledWith('stu-9', 'app-9');
  });
});
