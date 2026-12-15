import Link from 'next/link';
import Footer from '@/components/Footer';

export default function PrivacyPage() {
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
          <h1>Privacy Notice</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Last updated: December 2026
          </p>
        </div>

        <h2>1. Scope of This Prototype</h2>
        <p>
          This Privacy Notice explains what information the OpportunityHub prototype stores when you
          use it. OpportunityHub is an independent software prototype, not an official university
          service, and does not claim third-party security certifications or formal regulatory
          accreditation. Please avoid uploading real sensitive personal documents in public demo
          environments.
        </p>

        <h2>2. Information Stored</h2>
        <p>
          When you register or use the application, it stores your name, email address, hashed
          password, assigned role, and (for student accounts) the branch, CGPA, active backlog
          count, and PDF resume you provide. It also records job listings, submitted applications,
          status changes, and written notes entered for administrative overrides.
        </p>

        <h2>3. Sign-In Cookies</h2>
        <p>
          To keep you signed in across page reloads without saving long-lived credentials in browser
          local storage, the application sets an HTTP-only session cookie used solely for refreshing
          and ending your sign-in session. Signing out revokes the active session token and clears
          the cookie.
        </p>

        <h2>4. Resume Access and Application Snapshots</h2>
        <p>
          Uploaded PDF resumes are accessible only through short-lived download links to the student
          who uploaded them, placement administrators, and recruiters for companies to which the
          student has applied. Each application preserves a reference to the resume that was on file
          when that application was submitted.
        </p>

        <h2>5. Storage and Retention</h2>
        <p>
          Data is stored in the deployment&apos;s PostgreSQL database and local file storage used by
          the operator of that instance. On temporary or demonstration deployments, data and
          uploaded files may be reset or cleared at any time without notice. Information is not sold
          or shared with third-party advertising networks.
        </p>
      </main>

      <Footer />
    </div>
  );
}
