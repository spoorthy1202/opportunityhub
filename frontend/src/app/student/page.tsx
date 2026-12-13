'use client';

import { useCallback, useEffect, useState } from 'react';
import RoleGuard from '@/components/RoleGuard';
import StatusBadge from '@/components/StatusBadge';
import Pagination from '@/components/Pagination';
import { DashboardSkeleton } from '@/components/Skeleton';
import { ApiError, PaginatedResponse, PaginationMeta, api, uploadResume } from '@/lib/api';

interface Verdict {
  eligible: boolean;
  summary: string;
  criteria: { criterion: string; passed: boolean; message: string }[];
}
interface Job {
  id: string;
  title: string;
  companyName: string;
  type: string;
  description: string;
  deadline: string;
  deadlinePassed: boolean;
  hasApplied: boolean;
  eligibility: Verdict | null;
}
interface Application {
  id: string;
  status: string;
  title: string;
  companyName: string;
  deadline: string;
  appliedAt: string;
}
interface Profile {
  name: string;
  branch: string;
  cgpa: number;
  backlogs: number;
  resumeKey: string | null;
}

function Dashboard() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsPage, setJobsPage] = useState(1);
  const [jobsMeta, setJobsMeta] = useState<PaginationMeta | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [appsPage, setAppsPage] = useState(1);
  const [appsMeta, setAppsMeta] = useState<PaginationMeta | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [j, a, p] = await Promise.all([
      api<PaginatedResponse<Job>>(`/jobs?page=${jobsPage}&limit=10`),
      api<PaginatedResponse<Application>>(`/applications/mine?page=${appsPage}&limit=10`),
      api<Profile>('/students/me'),
    ]);
    setJobs(j.data);
    setJobsMeta(j.pagination);
    setApps(a.data);
    setAppsMeta(a.pagination);
    setProfile(p);
  }, [jobsPage, appsPage]);

  useEffect(() => {
    load()
      .catch((e) => setMsg({ kind: 'error', text: e.message }))
      .finally(() => setLoading(false));
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg({ kind: 'success', text: ok });
      await load();
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Something went wrong' });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !profile) return <DashboardSkeleton />;

  const eligibleCount = jobs.filter((j) => j.eligibility?.eligible).length;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Student Workspace</h1>
          <p className="page-subtitle">
            Maintain your academic profile, check eligibility criteria, and track submitted applications.
          </p>
        </div>
        {profile && (
          <span className={profile.resumeKey ? 'tag-pass' : 'tag-fail'}>
            Resume: {profile.resumeKey ? 'Uploaded' : 'Missing'}
          </span>
        )}
      </div>

      {msg && (
        <p className={msg.kind} role="status" aria-live="polite">
          {msg.text}
        </p>
      )}

      {profile && (
        <section className="metrics-strip" aria-label="Academic summary">
          <div className="metric-cell">
            <span className="metric-label">Branch</span>
            <span className="metric-value">{profile.branch}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">CGPA</span>
            <span className="metric-value">{profile.cgpa.toFixed(2)}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Active Backlogs</span>
            <span className="metric-value">{profile.backlogs}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Eligible Open Roles</span>
            <span className="metric-value">{eligibleCount}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Applications</span>
            <span className="metric-value">{appsMeta?.total ?? apps.length}</span>
          </div>
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Academic Profile &amp; Resume</h2>
          <span className="muted">PDF format only, max 5 MB</span>
        </div>
        <div className="panel-body stack" style={{ gap: 16 }}>
          {profile && (
            <form
              className="form-grid"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(
                  () =>
                    api('/students/me', {
                      method: 'PUT',
                      json: {
                        branch: f.get('branch'),
                        cgpa: Number(f.get('cgpa')),
                        backlogs: Number(f.get('backlogs')),
                      },
                    }),
                  'Profile updated'
                );
              }}
            >
              <label>
                Branch
                <input name="branch" defaultValue={profile.branch} required />
              </label>
              <label>
                CGPA
                <input
                  name="cgpa"
                  type="number"
                  step="0.01"
                  min="0"
                  max="10"
                  defaultValue={profile.cgpa}
                  required
                />
              </label>
              <label>
                Backlogs
                <input name="backlogs" type="number" min="0" defaultValue={profile.backlogs} required />
              </label>
              <button className="btn" disabled={busy}>
                Save profile
              </button>
            </form>
          )}

          <div
            className="row-between"
            style={{ paddingTop: 14, borderTop: '1px solid var(--border)' }}
          >
            <div className="row">
              <span className={profile?.resumeKey ? 'tag-pass' : 'tag-fail'}>
                {profile?.resumeKey ? 'Resume on file' : 'No resume uploaded'}
              </span>
              <span className="muted">Required before submitting any job application.</span>
            </div>
            <input
              type="file"
              accept="application/pdf"
              aria-label="Upload resume PDF"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) run(() => uploadResume(file), 'Resume uploaded');
              }}
            />
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Open Opportunities</h2>
          <span className="muted mono">{jobsMeta?.total ?? jobs.length} open</span>
        </div>
        <div className="panel-body-flush">
          {jobs.length === 0 && (
            <div className="panel-body">
              <p className="muted" style={{ margin: 0 }}>
                No open jobs right now.
              </p>
            </div>
          )}
          {jobs.map((j) => (
            <div className="job-row" key={j.id}>
              <div className="row-between">
                <div>
                  <div className="row">
                    <span className="job-title">{j.title}</span>
                    <span className="role-chip">{j.type}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 2 }}>
                    {j.companyName} / Closes{' '}
                    <span className="mono">{new Date(j.deadline).toLocaleString()}</span>
                  </div>
                </div>

                <div>
                  {j.hasApplied ? (
                    <span className="badge">Already applied</span>
                  ) : j.deadlinePassed ? (
                    <span className="tag-fail">Deadline passed</span>
                  ) : (
                    <button
                      className="btn"
                      disabled={busy || !j.eligibility?.eligible}
                      onClick={() =>
                        run(() => api(`/jobs/${j.id}/apply`, { method: 'POST' }), `Applied to ${j.title}`)
                      }
                    >
                      Apply
                    </button>
                  )}
                </div>
              </div>

              {j.description && <p className="muted" style={{ margin: 0 }}>{j.description}</p>}

              {j.eligibility && (
                <div>
                  <div className="row">
                    <span className={j.eligibility.eligible ? 'tag-pass' : 'tag-fail'}>
                      {j.eligibility.eligible ? 'Eligible' : 'Ineligible'}
                    </span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setOpenId(openId === j.id ? null : j.id)}
                    >
                      {openId === j.id ? 'Hide criteria' : 'Inspect criteria'}
                    </button>
                  </div>
                  {openId === j.id && (
                    <ul className="criteria-list">
                      {j.eligibility.criteria.map((c) => (
                        <li key={c.criterion} className="criteria-item">
                          <span className={c.passed ? 'tag-pass' : 'tag-fail'}>
                            {c.passed ? 'Pass' : 'Fail'}
                          </span>
                          <span>{c.message}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        <Pagination pagination={jobsMeta} onPageChange={setJobsPage} />
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">My Applications</h2>
          <span className="muted mono">{appsMeta?.total ?? apps.length} total</span>
        </div>
        <div className="panel-body-flush">
          {apps.length === 0 ? (
            <div className="panel-body">
              <p className="muted" style={{ margin: 0 }}>
                You have not applied to any roles yet.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Company</th>
                    <th>Deadline</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {apps.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.title}</strong>
                      </td>
                      <td>{a.companyName}</td>
                      <td className="mono muted">{new Date(a.deadline).toLocaleDateString()}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {['applied', 'shortlisted', 'interview'].includes(a.status) &&
                          new Date(a.deadline) > new Date() && (
                            <button
                              className="btn secondary sm"
                              disabled={busy}
                              onClick={() =>
                                run(
                                  () =>
                                    api(`/applications/${a.id}/status`, {
                                      method: 'PATCH',
                                      json: { status: 'withdrawn' },
                                    }),
                                  'Application withdrawn'
                                )
                              }
                            >
                              Withdraw
                            </button>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <Pagination pagination={appsMeta} onPageChange={setAppsPage} />
      </section>
    </>
  );
}

export default function StudentPage() {
  return (
    <RoleGuard role="student">
      <Dashboard />
    </RoleGuard>
  );
}
