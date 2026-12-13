'use client';

import { useCallback, useEffect, useState } from 'react';
import RoleGuard from '@/components/RoleGuard';
import StatusBadge from '@/components/StatusBadge';
import Pagination from '@/components/Pagination';
import { DashboardSkeleton } from '@/components/Skeleton';
import { ApiError, PaginatedResponse, PaginationMeta, api } from '@/lib/api';

interface AdminAnalytics {
  overview: { students: number; companies: number; openJobs: number; applications: number; studentsPlaced: number };
  perJob: { jobId: string; title: string; companyName: string; eligible: number; applied: number; selected: number }[];
  byBranch: { branch: string; students: number; placed: number }[];
  overrides: {
    id: string;
    from: string | null;
    to: string;
    note: string;
    at: string;
    actorName: string;
    studentName: string;
    jobTitle: string;
  }[];
}
interface AppRow {
  id: string;
  status: string;
  studentName: string;
  jobTitle: string;
  companyName: string;
}
interface Student {
  id: string;
  name: string;
  email: string;
  branch: string;
}
interface Job {
  id: string;
  title: string;
  companyName: string;
}

const STATUSES = ['applied', 'shortlisted', 'interview', 'selected', 'rejected', 'withdrawn'];

function Dashboard() {
  const [data, setData] = useState<AdminAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [apps, setApps] = useState<AppRow[]>([]);
  const [appsPage, setAppsPage] = useState(1);
  const [appsMeta, setAppsMeta] = useState<PaginationMeta | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [d, a, s, j] = await Promise.all([
      api<AdminAnalytics>('/analytics/admin'),
      api<PaginatedResponse<AppRow>>(`/admin/applications?page=${appsPage}&limit=20`),
      api<PaginatedResponse<Student>>('/admin/students?page=1&limit=100'),
      api<PaginatedResponse<Job>>('/jobs?page=1&limit=100'),
    ]);
    setData(d);
    setApps(a.data);
    setAppsMeta(a.pagination);
    setStudents(s.data);
    setJobs(j.data);
  }, [appsPage]);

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

  if (loading && !data) return <DashboardSkeleton />;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Placement Cell Administration</h1>
          <p className="page-subtitle">
            Monitor campus placement outcomes, provision recruiter accounts, and audit manual overrides.
          </p>
        </div>
      </div>

      {msg && (
        <p className={msg.kind} role="status" aria-live="polite">
          {msg.text}
        </p>
      )}

      {data && (
        <section className="metrics-strip" aria-label="Campus overview">
          <div className="metric-cell">
            <span className="metric-label">Students</span>
            <span className="metric-value">{data.overview.students}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Placed</span>
            <span className="metric-value">{data.overview.studentsPlaced}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Companies</span>
            <span className="metric-value">{data.overview.companies}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Open Roles</span>
            <span className="metric-value">{data.overview.openJobs}</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Applications</span>
            <span className="metric-value">{data.overview.applications}</span>
          </div>
        </section>
      )}

      <div className="split-grid">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Funnel by Job</h2>
          </div>
          <div className="panel-body-flush table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Company</th>
                  <th className="num">Eligible</th>
                  <th className="num">Applied</th>
                  <th className="num">Selected</th>
                </tr>
              </thead>
              <tbody>
                {data?.perJob.map((j) => (
                  <tr key={j.jobId}>
                    <td>
                      <strong>{j.title}</strong>
                    </td>
                    <td>{j.companyName}</td>
                    <td className="num">{j.eligible}</td>
                    <td className="num">{j.applied}</td>
                    <td className="num">{j.selected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Placement by Branch</h2>
          </div>
          <div className="panel-body-flush table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th className="num">Students</th>
                  <th className="num">Placed</th>
                  <th className="num">Rate</th>
                </tr>
              </thead>
              <tbody>
                {data?.byBranch.map((b) => (
                  <tr key={b.branch}>
                    <td className="mono">{b.branch}</td>
                    <td className="num">{b.students}</td>
                    <td className="num">{b.placed}</td>
                    <td className="num">{b.students ? Math.round((b.placed / b.students) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Administrative Status Override</h2>
          <span className="muted">Forces any transition with a mandatory audit note</span>
        </div>
        <div className="panel-body-flush table-wrap">
          {apps.length === 0 ? (
            <div className="panel-body">
              <p className="muted" style={{ margin: 0 }}>
                No applications recorded yet.
              </p>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Force Transition</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.studentName}</strong>
                    </td>
                    <td>
                      {a.jobTitle} <span className="muted">({a.companyName})</span>
                    </td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td style={{ maxWidth: 180 }}>
                      <select
                        defaultValue=""
                        disabled={busy}
                        aria-label={`Override status for ${a.studentName}`}
                        onChange={(e) => {
                          const status = e.target.value;
                          e.target.value = '';
                          if (!status) return;
                          const note = window.prompt(`Reason for forcing ${a.studentName} to "${status}"?`);
                          if (!note) return;
                          run(
                            () =>
                              api(`/applications/${a.id}/status`, {
                                method: 'PATCH',
                                json: { status, note, override: true },
                              }),
                            'Override applied'
                          );
                        }}
                      >
                        <option value="">Select status...</option>
                        {STATUSES.filter((s) => s !== a.status).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <Pagination pagination={appsMeta} onPageChange={setAppsPage} />
      </section>

      <div className="split-grid">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Add Student to Role (Override)</h2>
          </div>
          <div className="panel-body">
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                run(
                  async () => {
                    await api('/applications/override', {
                      method: 'POST',
                      json: { jobId: f.get('jobId'), studentId: f.get('studentId'), note: f.get('note') },
                    });
                    form.reset();
                  },
                  'Student added via override'
                );
              }}
            >
              <label>
                Role
                <select name="jobId" required>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title} ({j.companyName})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Student
                <select name="studentId" required>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.branch})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Audit Reason
                <input name="note" required minLength={3} placeholder="Dean approval / deadline extension" />
              </label>
              <div>
                <button className="btn" disabled={busy}>
                  Add student
                </button>
              </div>
            </form>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Provision Recruiter Account</h2>
          </div>
          <div className="panel-body">
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                run(
                  async () => {
                    await api('/admin/recruiters', {
                      method: 'POST',
                      json: {
                        name: f.get('name'),
                        email: f.get('email'),
                        password: f.get('password'),
                        companyName: f.get('companyName'),
                      },
                    });
                    form.reset();
                  },
                  'Recruiter account created'
                );
              }}
            >
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Email
                <input name="email" type="email" required />
              </label>
              <label>
                Initial Password
                <input name="password" type="password" minLength={8} required />
              </label>
              <label>
                Company
                <input name="companyName" required />
              </label>
              <div>
                <button className="btn" disabled={busy}>
                  Create recruiter
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Override Audit Log</h2>
          <span className="muted mono">Latest 20 events</span>
        </div>
        <div className="panel-body-flush table-wrap">
          {data?.overrides.length === 0 ? (
            <div className="panel-body">
              <p className="muted" style={{ margin: 0 }}>
                No administrative overrides recorded yet.
              </p>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Candidate &amp; Role</th>
                  <th>Transition</th>
                  <th>Audit Note</th>
                </tr>
              </thead>
              <tbody>
                {data?.overrides.map((o) => (
                  <tr key={o.id}>
                    <td className="mono muted">{new Date(o.at).toLocaleString()}</td>
                    <td>{o.actorName}</td>
                    <td>
                      <strong>{o.studentName}</strong> / {o.jobTitle}
                    </td>
                    <td className="mono">
                      {o.from ?? 'none'} -&gt; {o.to}
                    </td>
                    <td className="muted">{o.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  );
}

export default function AdminPage() {
  return (
    <RoleGuard role="admin">
      <Dashboard />
    </RoleGuard>
  );
}
