import Link from 'next/link';
import Footer from '@/components/Footer';

export default function TermsPage() {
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
          <div className="nav-links">
            <Link href="/" className="nav-link">
              Overview
            </Link>
            <Link href="/login" className="btn secondary sm" style={{ textDecoration: 'none' }}>
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="legal-doc">
        <div>
          <p className="landing-eyebrow" style={{ marginBottom: 8 }}>
            Prototype Notice
          </p>
          <h1>Terms of Use</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Last updated: December 2026
          </p>
        </div>

        <h2>1. Prototype Status</h2>
        <p>
          OpportunityHub is an independent software prototype built to model campus placement and
          internship workflows. It is not affiliated with, operated by, or endorsed by any real
          university, college, or employer. Do not treat listings, sample accounts, or statuses in a
          demonstration environment as real employment offers.
        </p>

        <h2>2. Accounts and Self-Reported Academic Details</h2>
        <p>
          Students may create an account and enter their branch, CGPA, backlog count, and a PDF
          resume. In this prototype, academic details are self-reported and are not automatically
          verified against an external registrar system. Recruiter and administrator accounts are
          created by an administrator.
        </p>

        <h2>3. Applications, Deadlines, and Overrides</h2>
        <p>
          Open opportunities require a matching academic profile, an uploaded PDF resume, and
          submission before the closing deadline. Students may withdraw active applications before
          the role deadline. Administrators may record manual exceptions or status overrides; every
          override requires a written reason that is stored in the application history.
        </p>

        <h2>4. Recruiter Access Boundaries</h2>
        <p>
          Recruiter accounts are limited to opportunities published by their assigned company.
          Recruiters may review applicants and open resumes only for students who have applied to
          their company&apos;s roles.
        </p>

        <h2>5. Acceptable Use and Availability</h2>
        <p>
          Please do not upload confidential personal documents, attempt unauthorized access to other
          accounts, or send automated login bursts. Because this is a prototype provided as is, no
          uptime guarantee, legal warranty, or long-term record preservation is promised.
        </p>
      </main>

      <Footer />
    </div>
  );
}
