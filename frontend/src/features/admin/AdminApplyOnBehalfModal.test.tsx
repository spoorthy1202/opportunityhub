import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminApplyOnBehalfModal } from './AdminApplyOnBehalfModal';
import { ApiError, adminApplyOnBehalf, listAdminStudents, listJobs } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listJobs: vi.fn(),
    listAdminStudents: vi.fn(),
    adminApplyOnBehalf: vi.fn(),
  };
});

const mockedListJobs = vi.mocked(listJobs);
const mockedListStudents = vi.mocked(listAdminStudents);
const mockedApply = vi.mocked(adminApplyOnBehalf);

describe('AdminApplyOnBehalfModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('communicates bypass scope, supports paginated role/student selectors, validates audit note, and handles conflicts', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onClose = vi.fn();

    mockedListJobs
      .mockResolvedValueOnce({
        data: [
          {
            id: 'job-1',
            title: 'Role Page One',
            description: '',
            type: 'placement',
            minCgpa: 7.5,
            maxBacklogs: 0,
            allowedBranches: ['CSE'],
            deadline: '2099-01-01T10:00:00.000Z',
            isOpen: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            companyId: 'c-1',
            companyName: 'Acme',
          },
        ],
        pagination: { page: 1, limit: 20, total: 25, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: 'job-2',
            title: 'Role Page Two',
            description: '',
            type: 'internship',
            minCgpa: 7.0,
            maxBacklogs: 1,
            allowedBranches: [],
            deadline: '2020-01-01T10:00:00.000Z',
            isOpen: false,
            createdAt: '2026-01-01T00:00:00.000Z',
            companyId: 'c-2',
            companyName: 'Northstar',
          },
        ],
        pagination: { page: 2, limit: 20, total: 25, totalPages: 2 },
      });

    mockedListStudents
      .mockResolvedValueOnce({
        data: [
          { id: 'stu-1', name: 'Student Page One', email: 's1@oh.dev', branch: 'CSE', cgpa: 8.1, backlogs: 0 },
        ],
        pagination: { page: 1, limit: 20, total: 22, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        data: [
          { id: 'stu-2', name: 'Student Page Two', email: 's2@oh.dev', branch: 'ECE', cgpa: 7.2, backlogs: 1 },
        ],
        pagination: { page: 2, limit: 20, total: 22, totalPages: 2 },
      });

    mockedApply
      .mockRejectedValueOnce(new ApiError(409, 'Student has already applied to this job'))
      .mockResolvedValueOnce({ id: 'app-new' });

    render(
      <AdminApplyOnBehalfModal
        open={true}
        onClose={onClose}
        onCreated={onCreated}
      />
    );

    // Explicit bypass notice
    expect(screen.getByText(/eligibility rules/i)).toBeInTheDocument();
    expect(screen.getByText(/application deadlines/i)).toBeInTheDocument();
    expect(screen.getByText(/closed availability status/i)).toBeInTheDocument();

    // Paginate to page 2 of roles and page 2 of students
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next roles' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Next roles' }));
    await waitFor(() =>
      expect(mockedListJobs).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, limit: 20 }),
        expect.any(AbortSignal)
      )
    );
    await user.selectOptions(screen.getByLabelText('Opportunity'), 'job-2');

    await user.click(screen.getByRole('button', { name: 'Next students' }));
    await waitFor(() =>
      expect(mockedListStudents).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, limit: 20 }),
        expect.any(AbortSignal)
      )
    );
    await user.selectOptions(screen.getByLabelText('Student'), 'stu-2');

    // Validation rejects short audit reason
    await user.type(screen.getByLabelText(/Audit reason/i), 'ok');
    await user.click(screen.getByRole('button', { name: 'Submit application override' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 3 characters/i);
    expect(mockedApply).not.toHaveBeenCalled();

    // First valid submit hits 409 conflict
    await user.clear(screen.getByLabelText(/Audit reason/i));
    await user.type(screen.getByLabelText(/Audit reason/i), 'Dean approved exception');
    await user.click(screen.getByRole('button', { name: 'Submit application override' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Student has already applied to this job');

    // Retry succeeds
    await user.click(screen.getByRole('button', { name: 'Submit application override' }));
    await waitFor(() =>
      expect(mockedApply).toHaveBeenLastCalledWith({
        jobId: 'job-2',
        studentId: 'stu-2',
        note: 'Dean approved exception',
      })
    );
    expect(onCreated).toHaveBeenCalledWith(expect.stringMatching(/Student Page Two/));
    expect(onClose).toHaveBeenCalled();
  }, 15000);
});
