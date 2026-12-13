'use client';

import { useCallback, useEffect, useState } from 'react';
import RoleGuard from '@/components/RoleGuard';
import StatusBadge, { NEXT_STATUSES } from '@/components/StatusBadge';
import Pagination from '@/components/Pagination';
import { DashboardSkeleton } from '@/components/Skeleton';
import { ApiError, PaginatedResponse, PaginationMeta, api, openResume } from '@/lib/api';

interface JobStat {
  jobId: string;
  title: string;
  deadline: string;
  eligible: number;
  applied: number;
  shortlisted: number;
  interview: number;
  selected: number;
}
interface Analytics {
  totals: { eligible: number; applied: number; selected: number };
  perJob: JobStat[];
}
interface Applicant {
  id: string;
  status: string;
  studentId: string;
  name: string;
  email: string;
  branch: string;
  cgpa: number;
  backlogs: number;
}

function Dashboard() {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectedJob, setSelectedJob] = useState<JobStat | null>(null);
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [appPage, setAppPage] = useState(1);
  const [appMeta, setAppMeta] = useState<PaginationMeta | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => setData(await api<Analytics>('/analytics/recruiter')), []);
  const loadApplicants = useCallback(async (jobId: string, page = 1) => {
    const res = await api<PaginatedResponse<Applicant>>(`/jobs/${jobId}/applications?page=${page}&limit=20`);
    setApplicants(res.data);
    setAppMeta(res.pagination);
    setAppPage(page);
  }, []);

  useEffect(() => {
    load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [load]);

  const guard = async (fn: () => Promise<unknown>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <DashboardSkeleton />;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Recruiter Console</h1>
          <p className="page-subtitle">
            Publish role criteria, inspect hiring funnel metrics, review resumes, and advance candidates.
          </p>
        </div>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {data && (
        <section className="metrics-strip" aria-label="Recruiter totals">
          <div className="metric-cell">
            <span className="metric-label">Active Roles</span>
            <span className="metric-value">{data.perJob.length}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Eligible Pool</span>
            <span className="metric-value">{data.totals.eligible}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Applications</span>
            <span className="metric-value">{data.totals.applied}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Selected</span>
            <span className="metric-value">{data.totals.selected}</span>
          </div>
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Post a New Role</h2>
        </div>
        <div className="panel-body">
          <form
            className="form-grid"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              guard(async () => {
                await api('/jobs', {
                  method: 'POST',
                  json: {
                    title: f.get('title'),
                    description: f.get('description'),
                    type: f.get('type'),
                    minCgpa: Number(f.get('minCgpa')),
                    maxBacklogs: Number(f.get('maxBacklogs')),
                    allowedBranches: String(f.get('branches') || '')
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    deadline: new Date(String(f.get('deadline'))).toISOString(),
                  },
                });
                form.reset();
                await load();
              });
            }}
          >
            <label>
              Title
              <input name="title" placeholder="Software Engineer" required />
            </label>
            <label>
              Type
              <select name="type">
                <option value="placement">Placement</option>
                <option value="internship">Internship</option>
              </select>
            </label>
            <label>
              Min CGPA
              <input name="minCgpa" type="number" step="0.01" min="0" max="10" defaultValue={6} required />
            </label>
            <label>
              Max backlogs
              <input name="maxBacklogs" type="number" min="0" defaultValue={0} required />
            </label>
            <label>
              Branches (comma-separated, blank = all)
              <input name="branches" placeholder="CSE, ISE" />
            </label>
            <label>
              Deadline
              <input name="deadline" type="datetime-local" required />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              Description
              <textarea name="description" rows={2} placeholder="Team, responsibilities, and location" />
            </label>
            <div>
              <button className="btn" disabled={busy}>
                Post job
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Roles &amp; Funnel</h2>
          <span className="muted mono">{data?.perJob.length ?? 0} roles</span>
        </div>
        <div className="panel-body-flush table-wrap">
          <table>
            <thead>
              <tr>
                <th>Role</th>
                <th className="num">Eligible</th>
                <th className="num">Applied</th>
                <th className="num">Shortlisted</th>
                <th className="num">Interview</th>
                <th className="num">Selected</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data?.perJob.map((j) => (
                <tr key={j.jobId}>
                  <td>
                    <strong>{j.title}</strong>
                  </td>
                  <td className="num">{j.eligible}</td>
                  <td className="num">{j.applied}</td>
                  <td className="num">{j.shortlisted}</td>
                  <td className="num">{j.interview}</td>
                  <td className="num">{j.selected}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="btn secondary sm"
                      onClick={() =>
                        guard(async () => {
                          setSelectedJob(j);
                          await loadApplicants(j.jobId, 1);
                        })
                      }
                    >
                      Applicants
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selectedJob && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Applicants: {selectedJob.title}</h2>
            <span className="muted mono">{appMeta?.total ?? applicants.length} candidates</span>
          </div>
          <div className="panel-body-flush">
            {applicants.length === 0 ? (
              <div className="panel-body">
                <p className="muted" style={{ margin: 0 }}>
                  No applications received for this role yet.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Candidate</th>
                      <th>Branch</th>
                      <th className="num">CGPA</th>
                      <th className="num">Backlogs</th>
                      <th>Status</th>
                      <th>Resume</th>
                      <th>Next Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {applicants.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <strong>{a.name}</strong>
                          <div className="muted" style={{ fontSize: 12 }}>
                            {a.email}
                          </div>
                        </td>
                        <td className="mono">{a.branch}</td>
                        <td className="num">{a.cgpa.toFixed(2)}</td>
                        <td className="num">{a.backlogs}</td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                        <td>
                          <button
                            className="btn secondary sm"
                            onClick={() => guard(() => openResume(a.studentId))}
                          >
                            View PDF
                          </button>
                        </td>
                        <td>
                          <div className="row">
                            {NEXT_STATUSES[a.status]?.map((s) => (
                              <button
                                key={s}
                                disabled={busy}
                                className={s === 'rejected' ? 'btn danger sm' : 'btn sm'}
                                onClick={() =>
                                  guard(async () => {
                                    await api(`/applications/${a.id}/status`, {
                                      method: 'PATCH',
                                      json: { status: s },
                                    });
                                    await Promise.all([loadApplicants(selectedJob.jobId, appPage), load()]);
                                  })
                                }
                              >
                                {s}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <Pagination
            pagination={appMeta}
            onPageChange={(p) => guard(() => loadApplicants(selectedJob.jobId, p))}
          />
        </section>
      )}
    </>
  );
}

export default function RecruiterPage() {
  return (
    <RoleGuard role="recruiter">
      <Dashboard />
    </RoleGuard>
  );
}
