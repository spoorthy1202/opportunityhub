'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import RoleGuard from '@/components/RoleGuard';
import { AlertBanner, DashboardSkeleton, EmptyState, Tabs } from '@/components/ui';
import { RecruiterApplicantsPanel } from '@/features/recruiter/RecruiterApplicantsPanel';
import { RecruiterOpportunitiesPanel } from '@/features/recruiter/RecruiterOpportunitiesPanel';
import { RecruiterRoleFormModal } from '@/features/recruiter/RecruiterRoleFormModal';
import { ApiError, getRecruiterAnalytics } from '@/lib/api';
import type { JobFunnelStat, RecruiterAnalytics } from '@/types/domain';

type RecruiterTab = 'opportunities' | 'applicants' | 'funnel';

function RecruiterDashboard() {
  const [activeTab, setActiveTab] = useState<RecruiterTab>('opportunities');
  const [analytics, setAnalytics] = useState<RecruiterAnalytics | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [createOpen, setCreateOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const loadAnalytics = useCallback(async () => {
    setError('');
    try {
      const data = await getRecruiterAnalytics();
      setAnalytics(data);
      setSelectedJobId((prev) => {
        if (prev && data.perJob.some((j) => j.jobId === prev)) return prev;
        return data.perJob[0]?.jobId ?? '';
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load recruiter console.');
    }
  }, []);

  useEffect(() => {
    loadAnalytics().finally(() => setLoading(false));
  }, [loadAnalytics]);

  const handleMutation = useCallback(
    async (successText: string) => {
      setNotice(successText);
      await loadAnalytics();
      setRefreshKey((k) => k + 1);
    },
    [loadAnalytics]
  );

  const funnelByJobId = useMemo(() => {
    const map: Record<string, JobFunnelStat> = {};
    for (const row of analytics?.perJob ?? []) {
      map[row.jobId] = row;
    }
    return map;
  }, [analytics]);

  function openApplicantsFor(jobId: string) {
    setSelectedJobId(jobId);
    setActiveTab('applicants');
  }

  if (loading && !analytics) return <DashboardSkeleton />;

  const allJobs = analytics?.perJob ?? [];

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Recruiter Console</h1>
          <p className="page-subtitle">
            Publish opportunities, manage availability, review submitted resumes, and progress candidates.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => setCreateOpen(true)}>
          Post opportunity
        </button>
      </div>

      {error && (
        <div className="stack" style={{ gap: 10 }}>
          <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />
          <div>
            <button type="button" className="btn secondary sm" onClick={() => loadAnalytics()}>
              Retry
            </button>
          </div>
        </div>
      )}

      {notice && <AlertBanner kind="success" message={notice} onDismiss={() => setNotice('')} />}

      {analytics && (
        <section className="metrics-strip" aria-label="Company recruitment summary">
          <div className="metric-cell">
            <span className="metric-label">Company Roles</span>
            <span className="metric-value">{allJobs.length}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Distinct Eligible Students</span>
            <span className="metric-value">{analytics.totals.eligible}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Applications (non-withdrawn)</span>
            <span className="metric-value">{analytics.totals.applied}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Selected</span>
            <span className="metric-value">{analytics.totals.selected}</span>
          </div>
        </section>
      )}

      <Tabs
        ariaLabel="Recruiter workspace sections"
        active={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'opportunities', label: 'Opportunities', count: allJobs.length },
          { id: 'applicants', label: 'Applicants', count: analytics?.totals.applied },
          { id: 'funnel', label: 'Funnel Overview' },
        ]}
      />

      {activeTab === 'opportunities' && (
        <div role="tabpanel" id="panel-opportunities" aria-labelledby="tab-opportunities">
          <RecruiterOpportunitiesPanel
            funnelByJobId={funnelByJobId}
            refreshKey={refreshKey}
            onSelectApplicants={openApplicantsFor}
            onStatusToggled={handleMutation}
            onOpenCreate={() => setCreateOpen(true)}
          />
        </div>
      )}

      {activeTab === 'applicants' && (
        <div role="tabpanel" id="panel-applicants" aria-labelledby="tab-applicants">
          <RecruiterApplicantsPanel
            allJobs={allJobs}
            selectedJobId={selectedJobId}
            onChangeSelectedJob={setSelectedJobId}
            refreshKey={refreshKey}
            onStatusChanged={handleMutation}
          />
        </div>
      )}

      {activeTab === 'funnel' && (
        <div role="tabpanel" id="panel-funnel" aria-labelledby="tab-funnel">
          <section className="panel" aria-labelledby="recruiter-funnel-heading">
            <div className="panel-header">
              <h2 id="recruiter-funnel-heading" className="panel-title">
                Company Hiring Funnel
              </h2>
              <span className="muted mono">{allJobs.length} roles</span>
            </div>
            {allJobs.length === 0 ? (
              <EmptyState
                title="No roles to report yet"
                description="Post an opportunity to track eligible pool and stage conversion."
                action={
                  <button type="button" className="btn sm" onClick={() => setCreateOpen(true)}>
                    Post opportunity
                  </button>
                }
              />
            ) : (
              <div className="panel-body-flush table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Role</th>
                      <th>Deadline</th>
                      <th className="num">Eligible</th>
                      <th className="num">Applied</th>
                      <th className="num">Shortlisted</th>
                      <th className="num">Interview</th>
                      <th className="num">Selected</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {allJobs.map((j) => (
                      <tr key={j.jobId}>
                        <td>
                          <strong>{j.title}</strong>
                        </td>
                        <td className="mono muted">{new Date(j.deadline).toLocaleDateString()}</td>
                        <td className="num">{j.eligible}</td>
                        <td className="num">{j.applied}</td>
                        <td className="num">{j.shortlisted}</td>
                        <td className="num">{j.interview}</td>
                        <td className="num">{j.selected}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn secondary sm"
                            onClick={() => openApplicantsFor(j.jobId)}
                          >
                            Applicants
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      <RecruiterRoleFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(title) => handleMutation(`Published opportunity: ${title}.`)}
      />
    </>
  );
}

export default function RecruiterPage() {
  return (
    <RoleGuard role="recruiter">
      <RecruiterDashboard />
    </RoleGuard>
  );
}
