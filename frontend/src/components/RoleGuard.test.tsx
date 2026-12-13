import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RoleGuard from './RoleGuard';

const replaceMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
}));

const useAuthMock = vi.fn();
vi.mock('./AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

describe('RoleGuard', () => {
  beforeEach(() => {
    replaceMock.mockReset();
    useAuthMock.mockReset();
  });

  it('redirects unauthenticated visitors to /login', () => {
    useAuthMock.mockReturnValue({ user: null, ready: true, logout: vi.fn() });
    render(
      <RoleGuard role="student">
        <div>Student Content</div>
      </RoleGuard>
    );
    expect(replaceMock).toHaveBeenCalledWith('/login');
    expect(screen.queryByText('Student Content')).not.toBeInTheDocument();
  });

  it('redirects mismatched roles to their own dashboard', () => {
    useAuthMock.mockReturnValue({
      user: { id: '1', name: 'Rita', email: 'r@oh.dev', role: 'recruiter', companyId: 'c1' },
      ready: true,
      logout: vi.fn(),
    });
    render(
      <RoleGuard role="admin">
        <div>Admin Only</div>
      </RoleGuard>
    );
    expect(replaceMock).toHaveBeenCalledWith('/recruiter');
    expect(screen.queryByText('Admin Only')).not.toBeInTheDocument();
  });

  it('renders Nav and protected content when role matches', () => {
    useAuthMock.mockReturnValue({
      user: { id: '1', name: 'Asha Rao', email: 'asha@oh.dev', role: 'student', companyId: null },
      ready: true,
      logout: vi.fn(),
    });
    render(
      <RoleGuard role="student">
        <div>Student Dashboard</div>
      </RoleGuard>
    );
    expect(replaceMock).not.toHaveBeenCalled();
    expect(screen.getByText('Student Dashboard')).toBeInTheDocument();
    expect(screen.getByText(/Asha Rao/)).toBeInTheDocument();
  });
});
