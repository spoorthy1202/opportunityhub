import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudentApplyPreferencesModal } from './StudentApplyPreferencesModal';
import type { StudentJob } from '@/types/domain';

const rankedJob: StudentJob = {
  id: 'job-multi',
  title: 'Campus Drive',
  description: '',
  type: 'placement',
  minCgpa: 7.0,
  maxBacklogs: 0,
  allowedBranches: ['CSE'],
  deadline: '2029-05-01T10:00:00.000Z',
  isOpen: true,
  createdAt: '2026-01-01T10:00:00.000Z',
  companyId: 'c-1',
  companyName: 'Acme',
  preferenceMode: 'ranked_two',
  hasJd: false,
  profiles: [
    { id: 'p-1', title: 'Backend Engineer', compensation: '14 LPA', description: '', sortOrder: 0 },
    { id: 'p-2', title: 'Frontend Engineer', compensation: '12 LPA', description: '', sortOrder: 1 },
  ],
  rounds: [],
  hasApplied: false,
  deadlinePassed: false,
  eligibility: { eligible: true, summary: 'Eligible', criteria: [] },
};

describe('StudentApplyPreferencesModal', () => {
  afterEach(cleanup);

  it('blocks duplicate 1st/2nd preferences and submits valid ranked preferences', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <StudentApplyPreferencesModal
        job={rankedJob}
        submitting={false}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    await user.selectOptions(screen.getByLabelText('First preference'), 'p-1');
    await user.selectOptions(screen.getByLabelText('Second preference'), 'p-1');
    await user.click(screen.getByRole('button', { name: 'Submit application' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/must be different/i);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText('Second preference'), 'p-2');
    await user.click(screen.getByRole('button', { name: 'Submit application' }));

    expect(onConfirm).toHaveBeenCalledWith(rankedJob, {
      firstPreferenceProfileId: 'p-1',
      secondPreferenceProfileId: 'p-2',
    });
  });
});
