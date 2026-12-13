import Link from 'next/link';
import Footer from '@/components/Footer';

export default function TermsPage() {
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
          <h1>Terms of Service</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Effective date: December 2026
          </p>
        </div>

        <h2>1. Scope of Platform</h2>
        <p>
          OpportunityHub is a campus placement and internship workflow portal for registered students,
          verified company recruiters, and institutional placement administrators. Access is restricted
          to authorized participants of the hosting institution.
        </p>

        <h2>2. Account Accuracy and Academic Records</h2>
        <p>
          Students are responsible for providing accurate branch, CGPA, backlog counts, and resume
          documents. Misrepresentation of academic credentials may result in application revocation
          by placement administrators. All administrative overrides are permanently logged in the
          application audit history.
        </p>

        <h2>3. Application Deadlines and Withdrawals</h2>
        <p>
          Applications must be submitted before the published job deadline and require an eligible
          academic profile plus an uploaded PDF resume. Students may withdraw active applications
          prior to the deadline; recruiters and administrators manage selection stages thereafter.
        </p>

        <h2>4. Recruiter Access Boundaries</h2>
        <p>
          Recruiter accounts are strictly scoped to their assigned organization. Recruiters may only
          inspect applications and download student resumes for candidates who have applied to jobs
          posted by their company.
        </p>

        <h2>5. Acceptable Use</h2>
        <p>
          Automated credential stuffing, unauthorized cross-account access attempts, or uploading
          non-PDF/malicious files is prohibited and subject to rate limiting and account suspension.
        </p>
      </main>

      <Footer />
    </div>
  );
}
