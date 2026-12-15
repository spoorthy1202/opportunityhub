'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from './AuthProvider';

export default function Nav() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <header className="nav">
        <div className="nav-inner">
          <div className="nav-links">
            <Link href={user ? `/${user.role}` : '/'} className="brand">
              <span className="brand-mark">OH</span>
              <span className="brand-name">OpportunityHub</span>
            </Link>
            {user && (
              <Link href="/" className="nav-link">
                Overview
              </Link>
            )}
          </div>

          <nav className="nav-meta" aria-label="Account">
            {user && <span className="role-chip">{user.role}</span>}
            {user && <span className="muted">{user.name}</span>}
            <button
              type="button"
              className="btn secondary sm"
              disabled={signingOut}
              onClick={async () => {
                if (signingOut) return;
                setSigningOut(true);
                try {
                  await logout();
                  router.replace('/login');
                } finally {
                  setSigningOut(false);
                }
              }}
            >
              {signingOut ? 'Signing out...' : 'Sign out'}
            </button>
          </nav>
        </div>
      </header>
    </>
  );
}
