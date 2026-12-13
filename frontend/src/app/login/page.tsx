'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import Footer from '@/components/Footer';
import { ApiError, AuthResponse, api } from '@/lib/api';

const DEMO_ACCOUNTS = [
  { role: 'Student (Eligible)', email: 'asha@oh.dev', note: 'CSE, 8.70 CGPA, 0 backlogs' },
  { role: 'Student (Ineligible)', email: 'chitra@oh.dev', note: 'CSE, 6.40 CGPA, 0 backlogs' },
  { role: 'Recruiter', email: 'recruiter@oh.dev', note: 'Acme Technologies' },
  { role: 'Placement Admin', email: 'admin@oh.dev', note: 'Campus-wide analytics & overrides' },
];

export default function LoginPage() {
  const { login, setSession } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      if (mode === 'login') {
        const u = await login(String(f.get('email')), String(f.get('password')));
        router.replace(`/${u.role}`);
      } else {
        const res = await api<AuthResponse>('/auth/register', {
          method: 'POST',
          json: {
            name: f.get('name'),
            email: f.get('email'),
            password: f.get('password'),
            branch: f.get('branch'),
            cgpa: Number(f.get('cgpa')),
            backlogs: Number(f.get('backlogs') || 0),
          },
        });
        setSession(res);
        router.replace('/student');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <header className="nav">
        <div className="nav-inner">
          <div className="brand">
            <span className="brand-mark">OH</span>
            <span className="brand-name">OpportunityHub</span>
          </div>
          <span className="muted mono">Campus Placement Portal</span>
        </div>
      </header>

      <main className="auth-main">
        <section className="auth-intro">
          <div>
            <p className="role-chip" style={{ display: 'inline-block', margin: '0 0 12px' }}>
              Placement Operations
            </p>
            <h1 className="auth-heading">Campus placement and internship portal</h1>
            <p className="muted" style={{ marginTop: 10, fontSize: 14, maxWidth: 460 }}>
              Automated CGPA, backlog, and branch eligibility evaluation, structured hiring
              lifecycles, signed PDF resume exchange, and audited administrative overrides.
            </p>
          </div>

          <div className="demo-table">
            <div className="panel-header">
              <span className="panel-title">Demo accounts (password: Password@123)</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Email</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {DEMO_ACCOUNTS.map((acc) => (
                    <tr key={acc.email}>
                      <td>
                        <strong>{acc.role}</strong>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {acc.note}
                        </div>
                      </td>
                      <td className="mono">{acc.email}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn secondary sm"
                          onClick={() => {
                            setMode('login');
                            setEmail(acc.email);
                            setPassword('Password@123');
                            setError('');
                          }}
                        >
                          Fill
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              {mode === 'login' ? 'Sign in to continue' : 'Student registration'}
            </h2>
            <span className="muted mono">{mode === 'login' ? 'AUTH' : 'NEW ACCOUNT'}</span>
          </div>

          <div className="panel-body stack" style={{ gap: 14 }}>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}

            <form onSubmit={onSubmit} className="stack" style={{ gap: 12 }}>
              {mode === 'register' && (
                <>
                  <label>
                    Name
                    <input name="name" placeholder="Full name" required />
                  </label>
                  <label>
                    Branch
                    <input name="branch" placeholder="CSE" required />
                  </label>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <label style={{ flex: 1 }}>
                      CGPA
                      <input name="cgpa" type="number" step="0.01" min="0" max="10" required />
                    </label>
                    <label style={{ flex: 1 }}>
                      Backlogs
                      <input name="backlogs" type="number" min="0" defaultValue={0} />
                    </label>
                  </div>
                </>
              )}
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@oh.dev"
                  required
                />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
              <button className="btn" disabled={busy} style={{ marginTop: 4 }}>
                {busy ? 'Working...' : mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            <div
              className="row-between"
              style={{ paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 13 }}
            >
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setError('');
                  setMode(mode === 'login' ? 'register' : 'login');
                }}
              >
                {mode === 'login' ? 'New student? Register' : 'Have an account? Sign in'}
              </a>
              <span className="muted" style={{ fontSize: 12 }}>
                <Link href="/terms">Terms</Link> / <Link href="/privacy">Privacy</Link>
              </span>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
