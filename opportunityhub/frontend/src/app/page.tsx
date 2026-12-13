'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { PageBootstrapSkeleton } from '@/components/Skeleton';

export default function Home() {
  const { user, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready) router.replace(user ? `/${user.role}` : '/login');
  }, [ready, user, router]);
  return <PageBootstrapSkeleton />;
}
