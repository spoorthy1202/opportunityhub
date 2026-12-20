import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentProfilePanel } from './StudentProfilePanel';

const updateStudentProfileMock = vi.fn();
const uploadResumeMock = vi.fn();
const openResumeMock = vi.fn();
const listMyCgpaRequestsMock = vi.fn();
const withdrawCgpaRequestMock = vi.fn();
const openCgpaSupportingDocMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    updateStudentProfile: (...args: unknown[]) => updateStudentProfileMock(...args),
    uploadResume: (...args: unknown[]) => uploadResumeMock(...args),
    openResume: (...args: unknown[]) => openResumeMock(...args),
    listMyCgpaRequests: (...args: unknown[]) => listMyCgpaRequestsMock(...args),
    withdrawCgpaRequest: (...args: unknown[]) => withdrawCgpaRequestMock(...args),
    openCgpaSupportingDoc: (...args: unknown[]) => openCgpaSupportingDocMock(...args),
  };
});

const BASE_PROFILE = {
  name: 'Asha Rao',
  email: 'asha@oh.dev',
  branch: 'CSE',
  cgpa: 7.82,
  backlogs: 0,
  resumeKey: null as string | null,
  registrationNumber: '2022CSE001',
  graduationYear: 2026,
  pendingCgpaRequest: null,
};

describe('StudentProfilePanel', () => {
  beforeEach(() => {
    updateStudentProfileMock.mockReset();
    uploadResumeMock.mockReset();
    openResumeMock.mockReset();
    listMyCgpaRequestsMock.mockReset();
    withdrawCgpaRequestMock.mockReset();
    openCgpaSupportingDocMock.mockReset();
    listMyCgpaRequestsMock.mockResolvedValue({
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
  });

  it('displays Verified CGPA as read-only and validates branch and backlogs before submitting', async () => {
    const user = userEvent.setup();
    render(
      <StudentProfilePanel
        studentId="stu-1"
        profile={BASE_PROFILE}
        onProfileUpdated={vi.fn()}
      />
    );

    expect(screen.getByTestId('verified-cgpa-value')).toHaveTextContent('7.82');
    expect(screen.queryByRole('spinbutton', { name: /CGPA/i })).not.toBeInTheDocument();

    const branchInput = screen.getByLabelText('Branch');
    const backlogsInput = screen.getByLabelText('Backlogs');
    await user.clear(branchInput);
    await user.type(branchInput, '   ');
    await user.clear(backlogsInput);
    await user.type(backlogsInput, '-1');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(screen.getByText('Enter your academic branch.')).toBeInTheDocument();
    expect(screen.getByText('Backlogs must be a whole number (0 or higher).')).toBeInTheDocument();
    expect(updateStudentProfileMock).not.toHaveBeenCalled();
  });

  it('saves valid branch and backlogs without sending CGPA and supports resume preview', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    updateStudentProfileMock.mockResolvedValueOnce({ ok: true });
    openResumeMock.mockResolvedValueOnce(undefined);

    render(
      <StudentProfilePanel
        studentId="stu-1"
        profile={{ ...BASE_PROFILE, resumeKey: 'resumes/stu-1/file.pdf' }}
        onProfileUpdated={onUpdated}
      />
    );

    const branchInput = screen.getByLabelText('Branch');
    await user.clear(branchInput);
    await user.type(branchInput, 'ISE');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(updateStudentProfileMock).toHaveBeenCalledWith({
        branch: 'ISE',
        backlogs: 0,
      });
      expect(onUpdated).toHaveBeenCalledWith('Academic profile updated.');
    });

    await user.click(screen.getByRole('button', { name: 'Preview / Download PDF' }));
    expect(openResumeMock).toHaveBeenCalledWith('stu-1');
  });

  it('shows pending CGPA change in progress banner, disables new request button, and allows withdrawal', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    withdrawCgpaRequestMock.mockResolvedValueOnce({
      id: 'req-1',
      status: 'withdrawn',
      updatedAt: '2026-06-02T10:00:00Z',
    });

    const pending = {
      id: 'req-1',
      previousCgpa: 7.82,
      requestedCgpa: 8.34,
      reason: 'Semester 6 results published',
      hasDocument: true,
      status: 'pending' as const,
      createdAt: '2026-06-01T10:00:00Z',
    };

    listMyCgpaRequestsMock.mockResolvedValue({
      data: [{ ...pending, reviewNote: null, reviewedByName: null, reviewedAt: null, updatedAt: pending.createdAt }],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });

    render(
      <StudentProfilePanel
        studentId="stu-1"
        profile={{ ...BASE_PROFILE, pendingCgpaRequest: pending }}
        onProfileUpdated={onUpdated}
      />
    );

    expect(screen.getAllByText('CGPA change in progress').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Request CGPA Change' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Withdraw request' }));
    await user.click(screen.getByRole('button', { name: 'Confirm withdrawal' }));

    await waitFor(() => {
      expect(withdrawCgpaRequestMock).toHaveBeenCalledWith('req-1');
      expect(onUpdated).toHaveBeenCalledWith('CGPA change request withdrawn.');
    });
  });
});
