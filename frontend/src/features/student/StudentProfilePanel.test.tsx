import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentProfilePanel } from './StudentProfilePanel';

const updateStudentProfileMock = vi.fn();
const uploadResumeMock = vi.fn();
const openResumeMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    updateStudentProfile: (...args: unknown[]) => updateStudentProfileMock(...args),
    uploadResume: (...args: unknown[]) => uploadResumeMock(...args),
    openResume: (...args: unknown[]) => openResumeMock(...args),
  };
});

const BASE_PROFILE = {
  name: 'Asha Rao',
  email: 'asha@oh.dev',
  branch: 'CSE',
  cgpa: 8.7,
  backlogs: 0,
  resumeKey: null as string | null,
};

describe('StudentProfilePanel', () => {
  beforeEach(() => {
    updateStudentProfileMock.mockReset();
    uploadResumeMock.mockReset();
    openResumeMock.mockReset();
  });

  it('validates CGPA and branch matching backend rules before submitting', async () => {
    const user = userEvent.setup();
    render(
      <StudentProfilePanel
        studentId="stu-1"
        profile={BASE_PROFILE}
        onProfileUpdated={vi.fn()}
      />
    );

    const branchInput = screen.getByLabelText('Branch');
    const cgpaInput = screen.getByLabelText('CGPA');

    await user.clear(branchInput);
    await user.type(branchInput, '   ');
    await user.clear(cgpaInput);
    await user.type(cgpaInput, '10.5');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(screen.getByText('Enter your academic branch.')).toBeInTheDocument();
    expect(screen.getByText('CGPA must be between 0.00 and 10.00.')).toBeInTheDocument();
    expect(updateStudentProfileMock).not.toHaveBeenCalled();
  });

  it('saves valid profile updates and supports resume preview when uploaded', async () => {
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

    const cgpaInput = screen.getByLabelText('CGPA');
    await user.clear(cgpaInput);
    await user.type(cgpaInput, '8.95');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(updateStudentProfileMock).toHaveBeenCalledWith({
        branch: 'CSE',
        cgpa: 8.95,
        backlogs: 0,
      });
      expect(onUpdated).toHaveBeenCalledWith('Academic profile updated.');
    });

    await user.click(screen.getByRole('button', { name: 'Preview / Download PDF' }));
    expect(openResumeMock).toHaveBeenCalledWith('stu-1');
  });
});
