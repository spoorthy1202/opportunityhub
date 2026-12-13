import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from './page';
import { ApiError } from '@/lib/api';

const replaceMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
}));

const loginMock = vi.fn();
const setSessionMock = vi.fn();
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ login: loginMock, setSession: setSessionMock }),
}));

describe('LoginPage', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    loginMock.mockReset();
    setSessionMock.mockReset();
  });

  it('signs in a user and redirects to their role dashboard', async () => {
    const user = userEvent.setup();
    loginMock.mockResolvedValue({ id: '1', name: 'Asha', email: 'asha@oh.dev', role: 'student', companyId: null });

    render(<LoginPage />);
    await user.type(screen.getByLabelText('Email'), 'asha@oh.dev');
    await user.type(screen.getByLabelText('Password'), 'Password@123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(loginMock).toHaveBeenCalledWith('asha@oh.dev', 'Password@123');
    expect(replaceMock).toHaveBeenCalledWith('/student');
  });

  it('displays API errors cleanly on failed login', async () => {
    const user = userEvent.setup();
    loginMock.mockRejectedValue(new ApiError(401, 'Invalid credentials'));

    render(<LoginPage />);
    await user.type(screen.getByLabelText('Email'), 'bad@oh.dev');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
  });

  it('toggles into student registration mode with CGPA and branch fields', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByText('New student? Register'));
    expect(screen.getByText('Student registration')).toBeInTheDocument();
    expect(screen.getByLabelText('Branch')).toBeInTheDocument();
    expect(screen.getByLabelText('CGPA')).toBeInTheDocument();
  });
});
