'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import RoleGuard from '@/components/RoleGuard';
import { AlertBanner, DashboardSkeleton, Tabs } from '@/components/ui';
import { StudentApplicationsPanel } from '@/features/student/StudentApplicationsPanel';
import { StudentOpportunitiesPanel } from '@/features/student/StudentOpportunitiesPanel';
import { StudentProfilePanel } from '@/features/student/StudentProfilePanel';
import { ApiError, getStudentProfile, listMyApplications, listStudentJobs } from '@/lib/api';
import type { StudentProfile } from '@/types/domain';

type StudentTab = 'opportunities' | 'applications' | 'profile';

function StudentDashboard() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<StudentTab>('opportunities');
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [totalOpenJobs, setTotalOpenJobs] = useState<number>(0);
  const [totalApplications, setTotalApplications] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  /**
   * Loads the student's profile and complete-dataset counts (unfiltered) so KPI
   * metrics and tab badges always reflect the full dataset rather than the
   * currently loaded or filtered page.
   */
  const loadSummary = useCallback(async () => {
    setError('');
    try {
      const [p, jobsCount, appsCount] = await Promise.all([
        getStudentProfile(),
        listStudentJobs({ page: 1, limit: 1 }),
        listMyApplications({ page: 1, limit: 1 }),
      ]);
      setProfile(p);
      setTotalOpenJobs(jobsCount.pagination.total);
      setTotalApplications(appsCount.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load student workspace.');
    }
  }, []);

  useEffect(() => {
    loadSummary().finally(() => setLoading(false));
  }, [loadSummary]);

  const handleMutation = useCallback(
    async (successText: string) => {
      setNotice(successText);
      await loadSummary();
      setRefreshKey((k) => k + 1);
    },
    [loadSummary]
  );

  if (loading && !profile) return <DashboardSkeleton />;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Student Workspace</h1>
          <p className="page-subtitle">
            Discover eligible opportunities, track submitted applications, and maintain your profile.
          </p>
        </div>
        {profile && (
          <span className={profile.resumeKey ? 'tag-pass' : 'tag-fail'}>
            Resume: {profile.resumeKey ? 'Uploaded' : 'Missing'}
          </span>
        )}
      </div>

      {error && (
        <div className="stack" style={{ gap: 10 }}>
          <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />
          <div>
            <button type="button" className="btn secondary sm" onClick={() => loadSummary()}>
              Retry
            </button>
          </div>
        </div>
      )}

      {notice && <AlertBanner kind="success" message={notice} onDismiss={() => setNotice('')} />}

      {profile && (
        <section className="metrics-strip" aria-label="Academic and placement summary">
          <div className="metric-cell">
            <span className="metric-label">Branch</span>
            <span className="metric-value">{profile.branch}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Verified CGPA</span>
            <span className="metric-value">{profile.cgpa.toFixed(2)}</span>
            {profile.pendingCgpaRequest && (
              <span className="muted" style={{ fontSize: '0.75rem', marginTop: 2 }}>
                Change in progress ({profile.pendingCgpaRequest.requestedCgpa.toFixed(2)})
              </span>
            )}
          </div>
          <div className="metric-cell">
            <span className="metric-label">Active Backlogs</span>
            <span className="metric-value">{profile.backlogs}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Open Opportunities</span>
            <span className="metric-value">{totalOpenJobs}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">My Applications</span>
            <span className="metric-value">{totalApplications}</span>
          </div>
        </section>
      )}

      <Tabs
        ariaLabel="Student workspace sections"
        active={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'opportunities', label: 'Opportunities', count: totalOpenJobs },
          { id: 'applications', label: 'My Applications', count: totalApplications },
          { id: 'profile', label: 'Profile & Resume' },
        ]}
      />

      {activeTab === 'opportunities' && (
        <div role="tabpanel" id="panel-opportunities" aria-labelledby="tab-opportunities">
          <StudentOpportunitiesPanel
            hasResume={Boolean(profile?.resumeKey)}
            refreshKey={refreshKey}
            onApplied={(title) => handleMutation(`Applied to ${title}.`)}
            onGoToProfile={() => setActiveTab('profile')}
          />
        </div>
      )}

      {activeTab === 'applications' && user && (
        <div role="tabpanel" id="panel-applications" aria-labelledby="tab-applications">
          <StudentApplicationsPanel
            studentId={user.id}
            refreshKey={refreshKey}
            onWithdrawn={(title) => handleMutation(`Withdrew application for ${title}.`)}
          />
        </div>
      )}

      {activeTab === 'profile' && user && profile && (
        <div role="tabpanel" id="panel-profile" aria-labelledby="tab-profile">
          <StudentProfilePanel
            studentId={user.id}
            profile={profile}
            refreshKey={refreshKey}
            onProfileUpdated={(msg) => handleMutation(msg)}
          />
        </div>
      )}
    </>
  );
}

export default function StudentPage() {
  return (
    <RoleGuard role="student">
      <StudentDashboard />
    </RoleGuard>
  );
}
