'use client';

import { EmptyState } from '@/components/ui';
import type { AdminAnalytics } from '@/types/domain';

interface AdminOverviewPanelProps {
  analytics: AdminAnalytics;
}

export function AdminOverviewPanel({ analytics }: AdminOverviewPanelProps) {
  const now = Date.now();

  return (
    <div className="stack">
      <div className="split-grid">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Placement by Branch</h2>
            <span className="muted mono">{analytics.byBranch.length} branches</span>
          </div>
          <div className="panel-body-flush table-wrap">
            {analytics.byBranch.length === 0 ? (
              <div className="panel-body">
                <EmptyState
                  title="No student profiles yet"
                  description="Branch-wise placement rates appear once students register and complete profiles."
                />
              </div>
            ) : (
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
                  {analytics.byBranch.map((b) => (
                    <tr key={b.branch}>
                      <td className="mono">{b.branch}</td>
                      <td className="num">{b.students}</td>
                      <td className="num">{b.placed}</td>
                      <td className="num">
                        {b.students > 0 ? Math.round((b.placed / b.students) * 100) : 0}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Funnel by Opportunity</h2>
            <span className="muted mono">{analytics.perJob.length} roles</span>
          </div>
          <div className="panel-body-flush table-wrap">
            {analytics.perJob.length === 0 ? (
              <div className="panel-body">
                <EmptyState
                  title="No opportunities posted yet"
                  description="Application funnels will populate once recruiters publish roles."
                />
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Company</th>
                    <th className="num">Eligible</th>
                    <th className="num">Applied</th>
                    <th className="num">Shortlisted</th>
                    <th className="num">Interview</th>
                    <th className="num">Selected</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.perJob.map((j) => {
                    const expired = new Date(j.deadline).getTime() < now;
                    return (
                      <tr key={j.jobId}>
                        <td>
                          <strong>{j.title}</strong>
                          <div className="muted mono" style={{ fontSize: '0.78rem' }}>
                            {expired ? 'Deadline passed' : `Closes ${new Date(j.deadline).toLocaleDateString()}`}
                          </div>
                        </td>
                        <td>{j.companyName}</td>
                        <td className="num">{j.eligible}</td>
                        <td className="num">{j.applied}</td>
                        <td className="num">{j.shortlisted}</td>
                        <td className="num">{j.interview}</td>
                        <td className="num">{j.selected}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Recent Administrative Overrides</h2>
          <span className="muted mono">Latest {analytics.overrides.length} of up to 20 events</span>
        </div>
        <div className="panel-body-flush table-wrap">
          {analytics.overrides.length === 0 ? (
            <div className="panel-body">
              <EmptyState
                title="No administrative overrides recorded"
                description="Every manual status override and application submitted on behalf of a student is logged here."
              />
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
                {analytics.overrides.map((o) => (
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
    </div>
  );
}
