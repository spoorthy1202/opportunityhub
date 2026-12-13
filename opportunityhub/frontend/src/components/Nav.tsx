'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from './AuthProvider';

export default function Nav() {
  const { user, logout } = useAuth();
  const router = useRouter();

  return (
    <header className="nav">
      <div className="nav-inner">
        <Link href={user ? `/${user.role}` : '/'} className="brand">
          <span className="brand-mark">OH</span>
          <span className="brand-name">OpportunityHub</span>
        </Link>
        <div className="nav-meta">
          {user && <span className="role-chip">{user.role}</span>}
          <span className="muted">{user?.name}</span>
          <button
            className="btn secondary sm"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
