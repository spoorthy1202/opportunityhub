import Link from 'next/link';
import Footer from '@/components/Footer';

export default function PrivacyPage() {
  return (
    <div className="app-shell">
      <header className="nav">
        <div className="nav-inner">
          <Link href="/" className="brand">
            <span className="brand-mark">OH</span>
            <span className="brand-name">OpportunityHub</span>
          </Link>
          <Link href="/login" className="btn secondary sm" style={{ textDecoration: 'none' }}>
            Back to sign in
          </Link>
        </div>
      </header>

      <main className="legal-doc">
        <div>
          <h1>Privacy Policy</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Effective date: December 2026
          </p>
        </div>

        <h2>1. Data Collected</h2>
        <p>
          We collect account identity details (name, email address, hashed password, role), student
          academic profile metrics (branch, CGPA, active backlogs, uploaded PDF resume), job postings,
          and application status history including administrative audit notes.
        </p>

        <h2>2. Session Cookies and Token Storage</h2>
        <p>
          Authentication uses short-lived access tokens kept strictly in browser memory and rotating
          refresh tokens stored in an httpOnly cookie scoped to /auth. Only SHA-256 hashes of refresh
          tokens are persisted in PostgreSQL, and reuse of a rotated token revokes active sessions.
        </p>

        <h2>3. Resume Document Access</h2>
        <p>
          Uploaded PDF resumes are served exclusively via short-lived HMAC-signed URLs (2-minute
          expiration). Resumes are accessible only to the owning student, placement administrators,
          and recruiters belonging to companies to which the student has applied.
        </p>

        <h2>4. Data Sharing and Retention</h2>
        <p>
          Student profiles and application records are never sold or shared with third-party
          advertisers. Records are retained for the duration of campus placement operations and
          institutional reporting requirements.
        </p>
      </main>

      <Footer />
    </div>
  );
}
