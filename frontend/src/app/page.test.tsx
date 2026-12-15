import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Home from './page';

const useAuthMock = vi.fn();
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

describe('Landing Page', () => {
  beforeEach(() => {
    useAuthMock.mockReset();
  });

  it('renders placement platform overview and sign-in / registration links when signed out', () => {
    useAuthMock.mockReturnValue({ user: null, ready: true });
    render(<Home />);

    expect(
      screen.getByRole('heading', {
        name: /Structured placement coordination for students, recruiters, and placement cells/i,
      })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in to workspace' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Register as a student' })).toHaveAttribute(
      'href',
      '/login?mode=register'
    );
    expect(screen.getByRole('link', { name: 'Terms of Use' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Privacy Notice' })).toHaveAttribute('href', '/privacy');
  });

  it('renders direct workspace CTA when already signed in', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'u1', name: 'Asha Rao', email: 'asha@oh.dev', role: 'student', companyId: null },
      ready: true,
    });
    render(<Home />);

    expect(screen.getByRole('link', { name: 'Go to student workspace' })).toHaveAttribute('href', '/student');
    expect(screen.getByRole('link', { name: 'Open workspace' })).toHaveAttribute('href', '/student');
  });
});
