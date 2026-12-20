import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { AdminCgpaRequestsPanel } from './AdminCgpaRequestsPanel';

const listAdminCgpaRequestsMock = vi.fn();
const approveCgpaRequestMock = vi.fn();
const rejectCgpaRequestMock = vi.fn();
const openCgpaSupportingDocMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listAdminCgpaRequests: (...args: unknown[]) => listAdminCgpaRequestsMock(...args),
    approveCgpaRequest: (...args: unknown[]) => approveCgpaRequestMock(...args),
    rejectCgpaRequest: (...args: unknown[]) => rejectCgpaRequestMock(...args),
    openCgpaSupportingDoc: (...args: unknown[]) => openCgpaSupportingDocMock(...args),
  };
});

const SAMPLE_REQ = {
  id: 'req-1',
  studentId: 'stu-1',
  studentName: 'Meera Nair',
  studentEmail: 'meera@uni.edu',
  registrationNumber: '2022CSE042',
  branch: 'CSE',
  graduationYear: 2026,
  currentVerifiedCgpa: 7.82,
  previousCgpa: 7.82,
  requestedCgpa: 8.34,
  reason: 'Semester 6 results published',
  hasDocument: true,
  status: 'pending' as const,
  reviewNote: null,
  reviewedByName: null,
  createdAt: '2026-06-01T10:00:00Z',
  reviewedAt: null,
  updatedAt: '2026-06-01T10:00:00Z',
};

describe('AdminCgpaRequestsPanel', () => {
  beforeEach(() => {
    listAdminCgpaRequestsMock.mockReset();
    approveCgpaRequestMock.mockReset();
    rejectCgpaRequestMock.mockReset();
    openCgpaSupportingDocMock.mockReset();
    listAdminCgpaRequestsMock.mockResolvedValue({
      data: [SAMPLE_REQ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      pendingCount: 1,
    });
  });

  it('requires a rejection reason before submitting a rejection', async () => {
    const user = userEvent.setup();
    render(<AdminCgpaRequestsPanel refreshSignal={0} onMutated={vi.fn()} />);

    await screen.findByText('Meera Nair');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));

    expect(
      screen.getByText('Provide a rejection reason of at least 3 characters.')
    ).toBeInTheDocument();
    expect(rejectCgpaRequestMock).not.toHaveBeenCalled();

    await user.type(screen.getByRole('textbox', { name: /Rejection reason/i }), 'Transcript missing stamp');
    rejectCgpaRequestMock.mockResolvedValueOnce({ id: 'req-1', status: 'rejected' });
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));

    await waitFor(() => {
      expect(rejectCgpaRequestMock).toHaveBeenCalledWith('req-1', 'Transcript missing stamp');
    });
  });

  it('approves request with optional note and handles concurrent 409 conflicts gracefully', async () => {
    const user = userEvent.setup();
    const onMutated = vi.fn();
    approveCgpaRequestMock.mockRejectedValueOnce(
      new ApiError(409, 'CGPA change request has already been withdrawn', undefined, 'CGPA_REQUEST_ALREADY_RESOLVED')
    );

    render(<AdminCgpaRequestsPanel refreshSignal={0} onMutated={onMutated} />);

    await screen.findByText('Meera Nair');
    await user.click(screen.getByRole('button', { name: 'Inspect PDF' }));
    expect(openCgpaSupportingDocMock).toHaveBeenCalledWith('req-1');

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await user.click(screen.getByRole('button', { name: 'Confirm approval' }));

    await screen.findByText('CGPA change request has already been withdrawn');
    expect(onMutated).not.toHaveBeenCalled();
  });
});
