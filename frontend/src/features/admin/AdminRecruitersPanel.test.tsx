import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminRecruitersPanel } from './AdminRecruitersPanel';
import { ApiError, createRecruiter } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    createRecruiter: vi.fn(),
  };
});

const mockedCreate = vi.mocked(createRecruiter);

describe('AdminRecruitersPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('validates recruiter inputs, clears password on success, and surfaces duplicate email errors', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();

    mockedCreate
      .mockRejectedValueOnce(new ApiError(409, 'Email already registered'))
      .mockResolvedValueOnce({ id: 'rec-new' });

    render(
      <AdminRecruitersPanel
        totalCompanies={3}
        perJob={[
          {
            jobId: 'j-1',
            title: 'SWE',
            companyName: 'Acme Technologies',
            deadline: '2029-01-01T10:00:00.000Z',
            eligible: 5,
            applied: 3,
            shortlisted: 1,
            interview: 1,
            selected: 1,
          },
        ]}
        onCreated={onCreated}
      />
    );

    expect(screen.getByText('Acme Technologies')).toBeInTheDocument();
    expect(screen.getByText('3 registered total')).toBeInTheDocument();

    // Short password rejected client-side
    await user.type(screen.getByLabelText('Recruiter name'), 'Priya Recruiter');
    await user.type(screen.getByLabelText('Recruiter email'), 'priya@vertex.dev');
    await user.type(screen.getByLabelText(/Initial password/i), 'short');
    await user.type(screen.getByLabelText('Company name'), 'Vertex Labs');
    await user.click(screen.getByRole('button', { name: 'Create recruiter account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 8 characters/i);
    expect(mockedCreate).not.toHaveBeenCalled();

    // Valid submit hits 409
    await user.clear(screen.getByLabelText(/Initial password/i));
    await user.type(screen.getByLabelText(/Initial password/i), 'StrongPass@123');
    await user.click(screen.getByRole('button', { name: 'Create recruiter account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email already registered');

    // Retry succeeds and clears password field immediately
    await user.click(screen.getByRole('button', { name: 'Create recruiter account' }));
    await waitFor(() =>
      expect(mockedCreate).toHaveBeenLastCalledWith({
        name: 'Priya Recruiter',
        email: 'priya@vertex.dev',
        password: 'StrongPass@123',
        companyName: 'Vertex Labs',
      })
    );
    expect(onCreated).toHaveBeenCalledWith(expect.stringMatching(/priya@vertex\.dev/));
    expect((screen.getByLabelText(/Initial password/i) as HTMLInputElement).value).toBe('');
  });
});
