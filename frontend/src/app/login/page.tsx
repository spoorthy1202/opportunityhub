'use client';

import { FormEvent, Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import Footer from '@/components/Footer';
import { AlertBanner, PageBootstrapSkeleton, Tabs } from '@/components/ui';
import { ApiError, registerStudent } from '@/lib/api';

type AuthMode = 'login' | 'register';

const DEMO_ACCOUNTS = [
  { role: 'Student (Eligible)', email: 'asha@oh.dev', note: 'CSE, 8.70 CGPA, 0 backlogs' },
  { role: 'Student (ECE / 1 backlog)', email: 'ben@oh.dev', note: 'ECE, 7.10 CGPA, 1 backlog' },
  { role: 'Student (Low CGPA)', email: 'chitra@oh.dev', note: 'CSE, 6.40 CGPA, 0 backlogs' },
  { role: 'Recruiter', email: 'recruiter@oh.dev', note: 'Acme Technologies' },
  { role: 'Placement Admin', email: 'admin@oh.dev', note: 'Operations & overrides' },
];

interface FieldErrors {
  name?: string;
  email?: string;
  password?: string;
  branch?: string;
  cgpa?: string;
  backlogs?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateForm(
  mode: AuthMode,
  values: { name: string; email: string; password: string; branch: string; cgpa: string; backlogs: string }
): FieldErrors {
  const errs: FieldErrors = {};

  const trimmedEmail = values.email.trim();
  if (!EMAIL_PATTERN.test(trimmedEmail)) {
    errs.email = 'Enter a valid email address.';
  }

  if (mode === 'login') {
    if (values.password.length < 1) {
      errs.password = 'Enter your password.';
    }
    return errs;
  }

  if (values.name.trim().length < 2) {
    errs.name = 'Name must be at least 2 characters.';
  }
  if (values.password.length < 8) {
    errs.password = 'Password must be at least 8 characters.';
  }
  if (values.branch.trim().length < 1) {
    errs.branch = 'Enter your academic branch (for example, CSE or ECE).';
  }

  const parsedCgpa = Number(values.cgpa);
  if (values.cgpa.trim() === '' || Number.isNaN(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 10) {
    errs.cgpa = 'CGPA must be between 0.00 and 10.00.';
  }

  const parsedBacklogs = Number(values.backlogs === '' ? '0' : values.backlogs);
  if (Number.isNaN(parsedBacklogs) || !Number.isInteger(parsedBacklogs) || parsedBacklogs < 0) {
    errs.backlogs = 'Backlogs must be a whole number (0 or higher).';
  }

  return errs;
}

function LoginContent() {
  const { user, ready, login, setSession } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const paramMode = searchParams?.get('mode');
  const initialMode: AuthMode = paramMode === 'register' ? 'register' : 'login';
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('');
  const [cgpa, setCgpa] = useState('');
  const [backlogs, setBacklogs] = useState('0');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (paramMode === 'register') setMode('register');
    else if (paramMode === 'login') setMode('login');
  }, [paramMode]);

  useEffect(() => {
    if (ready && user) {
      router.replace(`/${user.role}`);
    }
  }, [ready, user, router]);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError('');
    setFieldErrors({});
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;

    const errs = validateForm(mode, { name, email, password, branch, cgpa, backlogs });
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setError('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const signedInUser = await login(email.trim(), password);
        router.replace(`/${signedInUser.role}`);
      } else {
        const res = await registerStudent({
          name: name.trim(),
          email: email.trim(),
          password,
          branch: branch.trim(),
          cgpa: Number(cgpa),
          backlogs: Number(backlogs === '' ? 0 : backlogs),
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
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <header className="nav">
        <div className="nav-inner">
          <Link href="/" className="brand">
            <span className="brand-mark">OH</span>
            <span className="brand-name">OpportunityHub</span>
          </Link>
          <nav className="nav-links" aria-label="Primary">
            <Link href="/" className="nav-link">
              Overview
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" className="auth-main">
        <section className="auth-intro">
          <div>
            <p className="landing-eyebrow" style={{ marginBottom: 10 }}>
              Account Access
            </p>
            <h1 className="auth-heading">Sign in to OpportunityHub</h1>
            <p className="muted" style={{ marginTop: 10, fontSize: 14, maxWidth: 460 }}>
              Students can register directly to check eligibility and apply for openings. Recruiter
              and placement administrator accounts are provisioned by placement coordinators.
            </p>
          </div>

          <div className="demo-table">
            <div className="panel-header">
              <span className="panel-title">Demonstration accounts</span>
              <span className="muted mono">Password@123</span>
            </div>
            <div className="demo-notice">
              For local and evaluation demos only. These are seeded sample accounts, not production
              credentials.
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
                          aria-label={`Fill demo credentials for ${acc.email}`}
                          onClick={() => {
                            setMode('login');
                            setEmail(acc.email);
                            setPassword('Password@123');
                            setFieldErrors({});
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
          <div style={{ padding: '0 20px', backgroundColor: 'var(--bg-subtle)' }}>
            <Tabs
              ariaLabel="Authentication mode"
              active={mode}
              onChange={switchMode}
              items={[
                { id: 'login', label: 'Sign in' },
                { id: 'register', label: 'Student registration' },
              ]}
            />
          </div>

          <div className="panel-body stack" style={{ gap: 14 }}>
            <div className="row-between">
              <h2 className="panel-title">
                {mode === 'login' ? 'Sign in to continue' : 'Student registration'}
              </h2>
              <span className="muted mono">{mode === 'login' ? 'SIGN IN' : 'NEW STUDENT'}</span>
            </div>

            {error && <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />}

            <form onSubmit={onSubmit} noValidate className="stack" style={{ gap: 12 }}>
              {mode === 'register' && (
                <>
                  <label>
                    Name
                    <input
                      name="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Full name"
                      autoComplete="name"
                      aria-invalid={Boolean(fieldErrors.name)}
                      aria-describedby={fieldErrors.name ? 'err-name' : undefined}
                      required
                    />
                    {fieldErrors.name && (
                      <span id="err-name" className="field-error">
                        {fieldErrors.name}
                      </span>
                    )}
                  </label>

                  <label>
                    Branch
                    <input
                      name="branch"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder="CSE"
                      aria-invalid={Boolean(fieldErrors.branch)}
                      aria-describedby={fieldErrors.branch ? 'err-branch' : undefined}
                      required
                    />
                    {fieldErrors.branch && (
                      <span id="err-branch" className="field-error">
                        {fieldErrors.branch}
                      </span>
                    )}
                  </label>

                  <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'start' }}>
                    <label style={{ flex: 1 }}>
                      CGPA
                      <input
                        name="cgpa"
                        type="number"
                        step="0.01"
                        min="0"
                        max="10"
                        value={cgpa}
                        onChange={(e) => setCgpa(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.cgpa)}
                        aria-describedby={fieldErrors.cgpa ? 'err-cgpa' : undefined}
                        required
                      />
                      {fieldErrors.cgpa && (
                        <span id="err-cgpa" className="field-error">
                          {fieldErrors.cgpa}
                        </span>
                      )}
                    </label>
                    <label style={{ flex: 1 }}>
                      Backlogs
                      <input
                        name="backlogs"
                        type="number"
                        min="0"
                        step="1"
                        value={backlogs}
                        onChange={(e) => setBacklogs(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.backlogs)}
                        aria-describedby={fieldErrors.backlogs ? 'err-backlogs' : undefined}
                      />
                      {fieldErrors.backlogs && (
                        <span id="err-backlogs" className="field-error">
                          {fieldErrors.backlogs}
                        </span>
                      )}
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
                  autoComplete="email"
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'err-email' : undefined}
                  required
                />
                {fieldErrors.email && (
                  <span id="err-email" className="field-error">
                    {fieldErrors.email}
                  </span>
                )}
              </label>

              <label>
                Password
                <input
                  name="password"
                  type="password"
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? 'err-password' : undefined}
                  required
                />
                {fieldErrors.password && (
                  <span id="err-password" className="field-error">
                    {fieldErrors.password}
                  </span>
                )}
              </label>

              {mode === 'register' && (
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                  Academic details entered during registration are self-reported in this prototype
                  and are used to evaluate opportunity eligibility.
                </p>
              )}

              <button type="submit" className="btn" disabled={busy} style={{ marginTop: 4 }}>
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
                  switchMode(mode === 'login' ? 'register' : 'login');
                }}
              >
                {mode === 'login' ? 'New student? Register' : 'Have an account? Sign in'}
              </a>
              <span className="muted" style={{ fontSize: 12 }}>
                <Link href="/terms">Terms of Use</Link> / <Link href="/privacy">Privacy Notice</Link>
              </span>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<PageBootstrapSkeleton />}>
      <LoginContent />
    </Suspense>
  );
}
