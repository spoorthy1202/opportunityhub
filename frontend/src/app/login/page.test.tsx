import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from './page';
import { ApiError } from '@/lib/api';

const replaceMock = vi.fn();
let searchParamMode: string | null = null;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => ({
    get: (key: string) => (key === 'mode' ? searchParamMode : null),
  }),
}));

const loginMock = vi.fn();
const setSessionMock = vi.fn();
const registerStudentMock = vi.fn();

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ user: null, ready: true, login: loginMock, setSession: setSessionMock }),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    registerStudent: (...args: unknown[]) => registerStudentMock(...args),
  };
});

describe('LoginPage', () => {
  beforeEach(() => {
    searchParamMode = null;
    replaceMock.mockReset();
    loginMock.mockReset();
    setSessionMock.mockReset();
    registerStudentMock.mockReset();
  });

  it('lists student and recruiter demo accounts without exposing admin quick-fill or password', () => {
    render(<LoginPage />);
    for (const email of ['asha@oh.dev', 'ben@oh.dev', 'chitra@oh.dev', 'recruiter@oh.dev']) {
      expect(screen.getByText(email)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Fill demo credentials for ${email}` })).toBeInTheDocument();
    }
    expect(screen.getByText('Kaveri Cloud Systems')).toBeInTheDocument();
    expect(screen.queryByText('admin@oh.dev')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /admin@oh\.dev/i })).not.toBeInTheDocument();
    expect(screen.getByText(/not production credentials/i)).toBeInTheDocument();
    expect(screen.getByText(/placement administrator access requires private credentials/i)).toBeInTheDocument();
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

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
  });

  it('toggles into student registration mode and validates fields matching backend rules', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByText('New student? Register'));
    expect(screen.getByRole('heading', { name: 'Student registration' })).toBeInTheDocument();
    expect(screen.getByLabelText('Branch')).toBeInTheDocument();
    expect(screen.getByLabelText('CGPA')).toBeInTheDocument();

    // Submit with invalid values -> inline errors shown, API not called
    await user.type(screen.getByLabelText('Name'), 'A');
    await user.type(screen.getByLabelText('Branch'), '   ');
    await user.type(screen.getByLabelText('CGPA'), '12');
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByText(/at least 2 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/between 0.00 and 10.00/i)).toBeInTheDocument();
    expect(screen.getByText(/at least 8 characters/i)).toBeInTheDocument();
    expect(registerStudentMock).not.toHaveBeenCalled();
  });

  it('opens in registration mode via ?mode=register and fills demo credentials on Fill click', async () => {
    const user = userEvent.setup();
    searchParamMode = 'register';
    render(<LoginPage />);

    expect(screen.getByRole('heading', { name: 'Student registration' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Fill demo credentials for ben@oh.dev' }));
    expect(screen.getByLabelText('Email')).toHaveValue('ben@oh.dev');
    expect(screen.getByLabelText('Password')).toHaveValue('Password@123');
    expect(screen.getByRole('heading', { name: 'Sign in to continue' })).toBeInTheDocument();
  });
});
