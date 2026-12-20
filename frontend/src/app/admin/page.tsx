'use client';

import { useCallback, useEffect, useState } from 'react';
import RoleGuard from '@/components/RoleGuard';
import { AlertBanner, DashboardSkeleton, Tabs } from '@/components/ui';
import { ApiError, getAdminAnalytics, listAdminCgpaRequests } from '@/lib/api';
import type { AdminAnalytics, AdminStudentRow } from '@/types/domain';
import { AdminApplicationsPanel } from '@/features/admin/AdminApplicationsPanel';
import { AdminApplyOnBehalfModal } from '@/features/admin/AdminApplyOnBehalfModal';
import { AdminCgpaRequestsPanel } from '@/features/admin/AdminCgpaRequestsPanel';
import { AdminOpportunitiesPanel } from '@/features/admin/AdminOpportunitiesPanel';
import { AdminOverviewPanel } from '@/features/admin/AdminOverviewPanel';
import { AdminRecruitersPanel } from '@/features/admin/AdminRecruitersPanel';
import { AdminStudentsPanel } from '@/features/admin/AdminStudentsPanel';

type AdminTab = 'overview' | 'opportunities' | 'applications' | 'students' | 'cgpa' | 'recruiters';

function AdminDashboard() {
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [pendingCgpaCount, setPendingCgpaCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [applyModalStudent, setApplyModalStudent] = useState<AdminStudentRow | null>(null);

  const loadAnalytics = useCallback(async () => {
    setError(null);
    try {
      const [data, cgpaRes] = await Promise.all([
        getAdminAnalytics(),
        listAdminCgpaRequests({ status: 'pending', page: 1, limit: 1 }),
      ]);
      setAnalytics(data);
      setPendingCgpaCount(cgpaRes.pendingCount);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load placement analytics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleMutated = useCallback(
    (message: string) => {
      setBanner({ kind: 'success', message });
      setRefreshSignal((n) => n + 1);
      void loadAnalytics();
    },
    [loadAnalytics]
  );

  const openApplyModal = useCallback((student?: AdminStudentRow) => {
    setApplyModalStudent(student ?? null);
    setApplyModalOpen(true);
  }, []);

  if (loading && !analytics) return <DashboardSkeleton />;

  const placementRate =
    analytics && analytics.overview.students > 0
      ? Math.round((analytics.overview.studentsPlaced / analytics.overview.students) * 100)
      : 0;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Placement Cell Administration</h1>
          <p className="page-subtitle">
            Monitor campus placement outcomes, manage opportunity deadlines, audit overrides, and
            provision recruiter accounts.
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => openApplyModal()}>
            Add student to role
          </button>
        </div>
      </div>

      {error && <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />}
      {banner && (
        <AlertBanner
          kind={banner.kind}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      )}

      {analytics && (
        <section className="metrics-strip" aria-label="Campus placement overview">
          <div className="metric-cell">
            <span className="metric-label">Students</span>
            <span className="metric-value">{analytics.overview.students}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Students Placed ({placementRate}%)</span>
            <span className="metric-value">{analytics.overview.studentsPlaced}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Companies</span>
            <span className="metric-value">{analytics.overview.companies}</span>
          </div>
          <div
            className="metric-cell"
            title="Count of roles marked open (is_open = true). Roles whose deadlines have passed are flagged separately in Opportunities."
          >
            <span className="metric-label">Marked Open Roles</span>
            <span className="metric-value">{analytics.overview.openJobs}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Applications (non-withdrawn)</span>
            <span className="metric-value">{analytics.overview.applications}</span>
          </div>
        </section>
      )}

      <Tabs<AdminTab>
        active={activeTab}
        onChange={setActiveTab}
        ariaLabel="Admin workspace sections"
        items={[
          { id: 'overview', label: 'Overview & Audit' },
          {
            id: 'opportunities',
            label: 'Opportunities',
            count: analytics?.perJob.length,
          },
          {
            id: 'applications',
            label: 'Applications',
            count: analytics?.overview.applications,
          },
          {
            id: 'students',
            label: 'Students',
            count: analytics?.overview.students,
          },
          {
            id: 'cgpa',
            label: 'CGPA Requests',
            count: pendingCgpaCount,
          },
          {
            id: 'recruiters',
            label: 'Recruiters & Companies',
            count: analytics?.overview.companies,
          },
        ]}
      />

      {activeTab === 'overview' && analytics && <AdminOverviewPanel analytics={analytics} />}

      {activeTab === 'opportunities' && (
        <AdminOpportunitiesPanel
          perJob={analytics?.perJob ?? []}
          refreshSignal={refreshSignal}
          onMutated={handleMutated}
        />
      )}

      {activeTab === 'applications' && (
        <AdminApplicationsPanel
          refreshSignal={refreshSignal}
          onOpenApplyModal={() => openApplyModal()}
          onMutated={handleMutated}
        />
      )}

      {activeTab === 'students' && (
        <AdminStudentsPanel
          refreshSignal={refreshSignal}
          onAddStudentToRole={(student) => openApplyModal(student)}
        />
      )}

      {activeTab === 'cgpa' && (
        <AdminCgpaRequestsPanel
          refreshSignal={refreshSignal}
          onMutated={handleMutated}
          onPendingCountChange={setPendingCgpaCount}
        />
      )}

      {activeTab === 'recruiters' && (
        <AdminRecruitersPanel
          totalCompanies={analytics?.overview.companies ?? 0}
          perJob={analytics?.perJob ?? []}
          onCreated={handleMutated}
        />
      )}

      <AdminApplyOnBehalfModal
        open={applyModalOpen}
        initialStudent={applyModalStudent}
        onClose={() => setApplyModalOpen(false)}
        onCreated={handleMutated}
      />
    </>
  );
}

export default function AdminPage() {
  return (
    <RoleGuard role="admin">
      <AdminDashboard />
    </RoleGuard>
  );
}
