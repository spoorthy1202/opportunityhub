'use client';

import { ReactNode, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Role } from '@/lib/api';
import { useAuth } from './AuthProvider';
import Nav from './Nav';
import Footer from './Footer';
import { PageBootstrapSkeleton } from './Skeleton';

/** Redirects to /login if signed out, or to the user's own dashboard if the role doesn't match. */
export default function RoleGuard({ role, children }: { role: Role; children: ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;
    if (!user) router.replace('/login');
    else if (user.role !== role) router.replace(`/${user.role}`);
  }, [ready, user, role, router]);

  if (!ready || !user || user.role !== role) return <PageBootstrapSkeleton />;

  return (
    <div className="app-shell">
      <Nav />
      <main id="main-content" className="container">
        {children}
      </main>
      <Footer />
    </div>
  );
}
