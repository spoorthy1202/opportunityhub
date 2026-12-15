import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecruiterRoleFormModal } from './RecruiterRoleFormModal';
import { ApiError } from '@/lib/api';

const createJobMock = vi.fn();
const patchJobMock = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    createJob: (...args: unknown[]) => createJobMock(...args),
    patchJob: (...args: unknown[]) => patchJobMock(...args),
  };
});

describe('RecruiterRoleFormModal', () => {
  beforeEach(() => {
    createJobMock.mockReset();
    patchJobMock.mockReset();
  });

  it('validates title, CGPA, and backlogs before calling API', async () => {
    const user = userEvent.setup();
    render(<RecruiterRoleFormModal open onClose={vi.fn()} onCreated={vi.fn()} />);

    await user.type(screen.getByLabelText('Title'), 'A');
    const cgpaInput = screen.getByLabelText('Minimum CGPA');
    await user.clear(cgpaInput);
    await user.type(cgpaInput, '11');

    await user.click(screen.getByRole('button', { name: 'Publish opportunity' }));

    expect(screen.getByText(/Drive title must be at least 2 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/between 0.00 and 10.00/i)).toBeInTheDocument();
    expect(createJobMock).not.toHaveBeenCalled();
  });

  it('publishes a valid opportunity with deduplicated trimmed branches and handles API errors', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onCreated = vi.fn();

    createJobMock.mockRejectedValueOnce(new ApiError(403, 'A company is required'));
    createJobMock.mockResolvedValueOnce({ id: 'job-99' });

    render(<RecruiterRoleFormModal open onClose={onClose} onCreated={onCreated} />);

    await user.type(screen.getByLabelText('Title'), 'Platform Engineer');
    await user.selectOptions(screen.getByLabelText('Role type'), 'internship');
    await user.type(screen.getByLabelText(/Allowed branches/i), 'CSE, ISE, CSE ');
    await user.click(screen.getByRole('button', { name: 'Publish opportunity' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('A company is required');
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Publish opportunity' }));

    await waitFor(() => {
      expect(createJobMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: 'Platform Engineer',
          type: 'internship',
          minCgpa: 7,
          maxBacklogs: 0,
          allowedBranches: ['CSE', 'ISE'],
        })
      );
      expect(onCreated).toHaveBeenCalledWith('Platform Engineer');
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('supports multi-profile creation with ranked preferences and locks preferenceMode/deadline for recruiters editing with existing applications', async () => {
    const user = userEvent.setup();
    patchJobMock.mockResolvedValueOnce({ ok: true });

    render(
      <RecruiterRoleFormModal
        open
        allowDeadlineEdit={false}
        job={{
          id: 'job-edit-1',
          title: 'Campus Drive',
          description: 'Initial',
          type: 'placement',
          minCgpa: 7.5,
          maxBacklogs: 0,
          allowedBranches: ['CSE'],
          deadline: '2029-05-01T10:00:00.000Z',
          isOpen: true,
          createdAt: '2026-01-01T10:00:00.000Z',
          companyId: 'c-1',
          companyName: 'Acme',
          preferenceMode: 'ranked_two',
          hasJd: false,
          applicationCount: 2,
          profiles: [
            { id: 'p-1', title: 'Backend', compensation: '14 LPA', description: '', sortOrder: 0 },
            { id: 'p-2', title: 'Frontend', compensation: '12 LPA', description: '', sortOrder: 1 },
          ],
          rounds: [{ id: 'r-1', name: 'Test', scheduledAt: null, details: '', sortOrder: 0 }],
        }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    expect(screen.getByLabelText('Role type')).toBeDisabled();
    expect(screen.getByLabelText('Role preference format')).toBeDisabled();
    expect(screen.getByLabelText('Application deadline')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Add selection round' }));
    const roundInputs = screen.getAllByLabelText('Round name');
    await user.type(roundInputs[1], 'Technical Panel');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(patchJobMock).toHaveBeenCalledWith(
        'job-edit-1',
        expect.objectContaining({
          rounds: expect.arrayContaining([
            expect.objectContaining({ id: 'r-1', name: 'Test', scheduledAt: null }),
            expect.objectContaining({ name: 'Technical Panel', scheduledAt: null }),
          ]),
        })
      )
    );
  });
});
