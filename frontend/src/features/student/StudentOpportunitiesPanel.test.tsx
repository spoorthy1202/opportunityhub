import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentOpportunitiesPanel } from './StudentOpportunitiesPanel';
import { ApiError } from '@/lib/api';

const listStudentJobsMock = vi.fn();
const applyToJobMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listStudentJobs: (...args: unknown[]) => listStudentJobsMock(...args),
    applyToJob: (...args: unknown[]) => applyToJobMock(...args),
  };
});

const SAMPLE_JOBS = [
  {
    id: 'job-1',
    title: 'Software Engineer',
    description: 'Backend platform engineering',
    type: 'placement' as const,
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'ISE'],
    deadline: '2027-01-15T12:00:00.000Z',
    isOpen: true,
    createdAt: '2026-12-01T12:00:00.000Z',
    companyId: 'comp-1',
    companyName: 'Acme Technologies',
    hasApplied: false,
    applicationStatus: null,
    deadlinePassed: false,
    eligibility: {
      eligible: true,
      summary: 'You are eligible to apply.',
      criteria: [
        { criterion: 'cgpa' as const, passed: true, message: 'Your CGPA 8.70 meets the minimum of 7.50.' },
        { criterion: 'backlogs' as const, passed: true, message: 'You have 0 active backlog(s); up to 0 allowed.' },
        { criterion: 'branch' as const, passed: true, message: 'Your branch (CSE) is eligible.' },
      ],
    },
  },
  {
    id: 'job-2',
    title: 'Analytics Intern',
    description: 'Data internship',
    type: 'internship' as const,
    minCgpa: 8.9,
    maxBacklogs: 0,
    allowedBranches: [],
    deadline: '2027-01-20T12:00:00.000Z',
    isOpen: true,
    createdAt: '2026-12-02T12:00:00.000Z',
    companyId: 'comp-2',
    companyName: 'Meridian Analytics',
    hasApplied: true,
    applicationStatus: 'withdrawn' as const,
    deadlinePassed: false,
    eligibility: {
      eligible: false,
      summary: 'Not eligible: Your CGPA 8.70 is below the required 8.90 (short by 0.20).',
      criteria: [
        { criterion: 'cgpa' as const, passed: false, message: 'Your CGPA 8.70 is below the required 8.90 (short by 0.20).' },
      ],
    },
  },
];

describe('StudentOpportunitiesPanel', () => {
  beforeEach(() => {
    listStudentJobsMock.mockReset();
    applyToJobMock.mockReset();
  });

  it('renders opportunities, criteria inspection, withdrawn status badge, and submits applications', async () => {
    const user = userEvent.setup();
    const onApplied = vi.fn();

    listStudentJobsMock.mockResolvedValue({
      data: SAMPLE_JOBS,
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
    });
    applyToJobMock.mockResolvedValueOnce({ id: 'app-new', status: 'applied' });

    render(
      <StudentOpportunitiesPanel
        hasResume
        refreshKey={0}
        onApplied={onApplied}
        onGoToProfile={vi.fn()}
      />
    );

    expect(await screen.findByText('Software Engineer')).toBeInTheDocument();
    expect(screen.getByText('withdrawn')).toBeInTheDocument();
    expect(screen.getByText(/below the required 8.90/i)).toBeInTheDocument();

    // Expand criteria details
    const inspectButtons = screen.getAllByRole('button', { name: 'Inspect criteria' });
    await user.click(inspectButtons[0]);
    expect(screen.getByText(/Your CGPA 8.70 meets the minimum of 7.50/i)).toBeInTheDocument();

    // Apply to eligible job
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(applyToJobMock).toHaveBeenCalledWith('job-1');
    await waitFor(() => expect(onApplied).toHaveBeenCalledWith('Software Engineer'));
  });

  it('forwards role type and sort filters and shows empty state when no results match', async () => {
    const user = userEvent.setup();
    listStudentJobsMock.mockResolvedValueOnce({
      data: SAMPLE_JOBS,
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
    });
    listStudentJobsMock.mockResolvedValueOnce({
      data: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
    });

    render(
      <StudentOpportunitiesPanel
        hasResume
        refreshKey={0}
        onApplied={vi.fn()}
        onGoToProfile={vi.fn()}
      />
    );

    await screen.findByText('Software Engineer');
    await user.selectOptions(screen.getByLabelText('Role type'), 'internship');

    await waitFor(() => {
      expect(listStudentJobsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, limit: 10, type: 'internship', sort: 'deadline_asc' }),
        expect.any(AbortSignal)
      );
    });
    expect(await screen.findByText('No matching opportunities')).toBeInTheDocument();
  });

  it('surfaces load failure with retry option', async () => {
    listStudentJobsMock.mockRejectedValueOnce(new ApiError(500, 'Database unreachable'));

    render(
      <StudentOpportunitiesPanel
        hasResume
        refreshKey={0}
        onApplied={vi.fn()}
        onGoToProfile={vi.fn()}
      />
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Database unreachable');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
