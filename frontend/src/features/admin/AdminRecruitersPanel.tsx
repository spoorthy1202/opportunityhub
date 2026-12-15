'use client';

import { FormEvent, useMemo, useState } from 'react';
import { AlertBanner, EmptyState } from '@/components/ui';
import { ApiError, createRecruiter } from '@/lib/api';
import type { JobFunnelStat } from '@/types/domain';

interface AdminRecruitersPanelProps {
  totalCompanies: number;
  perJob: JobFunnelStat[];
  onCreated: (message: string) => void;
}

interface CompanySummaryRow {
  companyName: string;
  roles: number;
  applied: number;
  selected: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AdminRecruitersPanel({
  totalCompanies,
  perJob,
  onCreated,
}: AdminRecruitersPanelProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const companies = useMemo<CompanySummaryRow[]>(() => {
    const byName = new Map<string, CompanySummaryRow>();
    for (const row of perJob) {
      const existing = byName.get(row.companyName);
      if (existing) {
        existing.roles += 1;
        existing.applied += row.applied;
        existing.selected += row.selected;
      } else {
        byName.set(row.companyName, {
          companyName: row.companyName,
          roles: 1,
          applied: row.applied,
          selected: row.selected,
        });
      }
    }
    return Array.from(byName.values()).sort((a, b) => a.companyName.localeCompare(b.companyName));
  }, [perJob]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedCompany = companyName.trim();

    if (trimmedName.length < 2) {
      setError('Recruiter name must be at least 2 characters.');
      return;
    }
    if (!EMAIL_RE.test(trimmedEmail)) {
      setError('Enter a valid recruiter email address.');
      return;
    }
    if (password.length < 8) {
      setError('Initial password must be at least 8 characters.');
      return;
    }
    if (trimmedCompany.length < 2) {
      setError('Company name must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      await createRecruiter({
        name: trimmedName,
        email: trimmedEmail,
        password,
        companyName: trimmedCompany,
      });
      // Immediately clear plaintext password and form inputs from component memory
      setName('');
      setEmail('');
      setPassword('');
      setCompanyName('');
      onCreated(`Provisioned recruiter account ${trimmedEmail} for ${trimmedCompany}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create recruiter account');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="split-grid">
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Provision Recruiter Account</h2>
        </div>
        <div className="panel-body">
          <form className="stack" onSubmit={handleSubmit} noValidate>
            {error && <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />}

            <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
              Creates a recruiter login and links it to the specified company. If the company does
              not exist yet, it is registered automatically.
            </p>

            <label>
              Recruiter name
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                disabled={submitting}
                required
              />
            </label>

            <label>
              Recruiter email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="recruiter@company.com"
                disabled={submitting}
                required
              />
            </label>

            <label>
              Initial password (at least 8 characters)
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                disabled={submitting}
                required
              />
            </label>

            <label>
              Company name
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Acme Systems"
                disabled={submitting}
                required
              />
            </label>

            <div>
              <button type="submit" className="btn" disabled={submitting}>
                {submitting ? 'Creating recruiter...' : 'Create recruiter account'}
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Companies with Posted Roles</h2>
          <span className="muted mono">{totalCompanies} registered total</span>
        </div>
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>
            Derived from posted campus opportunities. Newly provisioned companies without posted
            roles are included in the {totalCompanies} registered total above.
          </p>
        </div>
        <div className="panel-body-flush table-wrap" style={{ marginTop: 12 }}>
          {companies.length === 0 ? (
            <div className="panel-body">
              <EmptyState
                title="No companies have posted roles yet"
                description="Once a recruiter publishes an opportunity, company activity will appear here."
              />
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Company</th>
                  <th className="num">Roles</th>
                  <th className="num">Applications (non-withdrawn)</th>
                  <th className="num">Selected</th>
                </tr>
              </thead>
              <tbody>
                {companies.map((c) => (
                  <tr key={c.companyName}>
                    <td>
                      <strong>{c.companyName}</strong>
                    </td>
                    <td className="num">{c.roles}</td>
                    <td className="num">{c.applied}</td>
                    <td className="num">{c.selected}</td>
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
