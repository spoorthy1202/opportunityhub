import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecruiterApplicantsPanel } from './RecruiterApplicantsPanel';
import { ApiError } from '@/lib/api';

const listJobApplicantsMock = vi.fn();
const changeApplicationStatusMock = vi.fn();
const openResumeMock = vi.fn();
const getApplicationHistoryMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listJobApplicants: (...args: unknown[]) => listJobApplicantsMock(...args),
    changeApplicationStatus: (...args: unknown[]) => changeApplicationStatusMock(...args),
    openResume: (...args: unknown[]) => openResumeMock(...args),
    getApplicationHistory: (...args: unknown[]) => getApplicationHistoryMock(...args),
  };
});

const ALL_JOBS = [
  {
    jobId: 'job-1',
    title: 'Software Engineer',
    companyName: 'Acme Technologies',
    deadline: '2027-06-01T12:00:00.000Z',
    eligible: 5,
    applied: 2,
    shortlisted: 0,
    interview: 1,
    selected: 0,
  },
  {
    jobId: 'job-2',
    title: 'Summer Intern',
    companyName: 'Acme Technologies',
    deadline: '2027-06-15T12:00:00.000Z',
    eligible: 8,
    applied: 1,
    shortlisted: 0,
    interview: 0,
    selected: 0,
  },
];

const APPLICANT_INTERVIEW = {
  id: 'app-1',
  status: 'interview' as const,
  appliedAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
  studentId: 'stu-1',
  name: 'Asha Rao',
  email: 'asha@oh.dev',
  branch: 'CSE',
  cgpa: 8.7,
  backlogs: 0,
  hasResume: true,
};

const APPLICANT_NO_RESUME = {
  id: 'app-2',
  status: 'applied' as const,
  appliedAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
  studentId: 'stu-2',
  name: 'Dev Patel',
  email: 'dev@oh.dev',
  branch: 'ISE',
  cgpa: 8.3,
  backlogs: 0,
  hasResume: false,
};

describe('RecruiterApplicantsPanel', () => {
  beforeEach(() => {
    listJobApplicantsMock.mockReset();
    changeApplicationStatusMock.mockReset();
    openResumeMock.mockReset();
    getApplicationHistoryMock.mockReset();
  });

  it('shows all company jobs in selector, opens authoritative snapshot PDF, and confirms terminal selection with note', async () => {
    const user = userEvent.setup();
    const onStatusChanged = vi.fn();

    listJobApplicantsMock.mockResolvedValue({
      data: [APPLICANT_INTERVIEW, APPLICANT_NO_RESUME],
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
    });
    openResumeMock.mockResolvedValueOnce(undefined);
    changeApplicationStatusMock.mockResolvedValueOnce({
      id: 'app-1',
      from: 'interview',
      to: 'selected',
      override: false,
    });

    render(
      <RecruiterApplicantsPanel
        allJobs={ALL_JOBS}
        selectedJobId="job-1"
        onChangeSelectedJob={vi.fn()}
        refreshKey={0}
        onStatusChanged={onStatusChanged}
      />
    );

    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('No resume')).toBeInTheDocument();
    // Role selector contains all company roles
    expect(screen.getByRole('option', { name: /Software Engineer/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Summer Intern/ })).toBeInTheDocument();

    // Submitted PDF passes applicationId (authoritative snapshot)
    await user.click(screen.getByRole('button', { name: 'Submitted PDF' }));
    expect(openResumeMock).toHaveBeenCalledWith('stu-1', 'app-1');

    // Selecting candidate opens confirmation dialog with optional note
    await user.click(screen.getByRole('button', { name: 'selected' }));
    expect(screen.getByRole('dialog', { name: 'Confirm candidate selection' })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Decision note/i), 'Strong systems design round');
    await user.click(screen.getByRole('button', { name: 'Confirm selection' }));

    await waitFor(() => {
      expect(changeApplicationStatusMock).toHaveBeenCalledWith('app-1', {
        status: 'selected',
        note: 'Strong systems design round',
      });
      expect(onStatusChanged).toHaveBeenCalledWith('Moved Asha Rao to selected.');
    });
  });

  it('forwards status/sort filters and surfaces failed API errors cleanly', async () => {
    const user = userEvent.setup();
    listJobApplicantsMock.mockResolvedValueOnce({
      data: [APPLICANT_NO_RESUME],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    listJobApplicantsMock.mockResolvedValueOnce({
      data: [APPLICANT_NO_RESUME],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    changeApplicationStatusMock.mockRejectedValueOnce(new ApiError(403, 'Application belongs to another company'));

    render(
      <RecruiterApplicantsPanel
        allJobs={ALL_JOBS}
        selectedJobId="job-1"
        onChangeSelectedJob={vi.fn()}
        refreshKey={0}
        onStatusChanged={vi.fn()}
      />
    );

    await screen.findByText('Dev Patel');

    await user.selectOptions(screen.getByLabelText('Sort by'), 'cgpa_desc');
    await waitFor(() => {
      expect(listJobApplicantsMock).toHaveBeenLastCalledWith(
        'job-1',
        expect.objectContaining({ sort: 'cgpa_desc', page: 1, limit: 10 }),
        expect.any(AbortSignal)
      );
    });

    await user.click(screen.getByRole('button', { name: 'shortlisted' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Application belongs to another company');
  });
});
