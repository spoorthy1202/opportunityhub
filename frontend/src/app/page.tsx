'use client';

import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import Footer from '@/components/Footer';
import { SkeletonLine, StatusBadge } from '@/components/ui';

const WORKSPACES = [
  {
    role: 'Students',
    tag: 'STUDENT',
    summary:
      'Maintain your branch, CGPA, backlog record, and PDF resume; review open placement and internship listings with clear eligibility feedback before applying; submit and track applications or withdraw before the closing deadline.',
  },
  {
    role: 'Recruiters',
    tag: 'RECRUITER',
    summary:
      'Publish full-time placement and internship roles with academic criteria and deadlines, view eligible pool and application funnel counts, inspect submitted candidate resumes, and advance applicants across hiring stages.',
  },
  {
    role: 'Placement Coordinators',
    tag: 'ADMIN',
    summary:
      'Oversee campus-wide placement activity by role and branch, create recruiter accounts for partner organizations, extend deadlines when needed, and record audited administrative exceptions with mandatory notes.',
  },
];

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Publish opportunities with clear requirements',
    detail: 'Recruiters specify role type, eligible branches, minimum CGPA, backlog limits, and application deadlines.',
  },
  {
    num: '02',
    title: 'Check eligibility before applying',
    detail: 'Students see immediately whether they qualify for each open role and which requirements pass or fall short.',
  },
  {
    num: '03',
    title: 'Review applicants and progress stages',
    detail: 'Recruiters inspect candidate resumes submitted with each application and advance candidates step by step.',
  },
  {
    num: '04',
    title: 'Coordinate placement operations',
    detail: 'Placement administrators monitor branch-wise outcomes and maintain a complete record of status updates and overrides.',
  },
];

const LIFECYCLE_STAGES = ['applied', 'shortlisted', 'interview', 'selected', 'rejected', 'withdrawn'];

export default function Home() {
  const { user, ready } = useAuth();

  return (
    <div className="app-shell">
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
            {!ready ? (
              <SkeletonLine width={140} height={28} />
            ) : user ? (
              <>
                <span className="role-chip">{user.role}</span>
                <Link href={`/${user.role}`} className="btn sm" style={{ textDecoration: 'none' }}>
                  Open workspace
                </Link>
              </>
            ) : (
              <>
                <Link href="/login" className="nav-link">
                  Sign in
                </Link>
                <Link href="/login?mode=register" className="btn sm" style={{ textDecoration: 'none' }}>
                  Student registration
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main id="main-content" className="landing-main">
        <section className="landing-hero">
          <p className="landing-eyebrow">Campus Placement &amp; Internship Management</p>
          <h1 className="landing-title">
            Structured placement coordination for students, recruiters, and placement cells.
          </h1>
          <p className="landing-lead">
            OpportunityHub brings campus job discovery, eligibility verification, resume submission,
            recruiter review, and placement office oversight into dedicated role-based workspaces.
          </p>
          <div className="row" style={{ marginTop: 6 }}>
            {!ready ? (
              <SkeletonLine width={220} height={36} />
            ) : user ? (
              <Link href={`/${user.role}`} className="btn" style={{ textDecoration: 'none' }}>
                Go to {user.role} workspace
              </Link>
            ) : (
              <>
                <Link href="/login" className="btn" style={{ textDecoration: 'none' }}>
                  Sign in to workspace
                </Link>
                <Link href="/login?mode=register" className="btn secondary" style={{ textDecoration: 'none' }}>
                  Register as a student
                </Link>
              </>
            )}
          </div>
        </section>

        <div className="landing-columns">
          <section className="panel" aria-labelledby="workspaces-heading">
            <div className="panel-header">
              <h2 id="workspaces-heading" className="panel-title">
                Role-based workspaces
              </h2>
              <span className="muted mono">3 roles</span>
            </div>
            <ul className="role-list">
              {WORKSPACES.map((item) => (
                <li key={item.tag} className="role-list-item">
                  <div className="role-list-heading">
                    <strong>{item.role}</strong>
                    <span className="role-chip">{item.tag}</span>
                  </div>
                  <p className="muted" style={{ margin: 0 }}>
                    {item.summary}
                  </p>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel" aria-labelledby="workflow-heading">
            <div className="panel-header">
              <h2 id="workflow-heading" className="panel-title">
                How placement drives run
              </h2>
              <span className="muted mono">Workflow</span>
            </div>
            <ol className="step-list">
              {WORKFLOW_STEPS.map((step) => (
                <li key={step.num} className="step-item">
                  <span className="step-num">{step.num}</span>
                  <div>
                    <strong>{step.title}</strong>
                    <p className="muted" style={{ margin: '3px 0 0' }}>
                      {step.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="stage-strip">
              <span className="metric-label">Tracked application stages</span>
              <div className="row">
                {LIFECYCLE_STAGES.map((stage) => (
                  <StatusBadge key={stage} status={stage} />
                ))}
              </div>
            </div>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
