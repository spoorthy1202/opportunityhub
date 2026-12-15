import Link from 'next/link';

export default function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <span>OpportunityHub Prototype Placement Portal</span>
        <nav className="footer-links" aria-label="Footer navigation">
          <Link href="/">Overview</Link>
          <Link href="/terms">Terms of Use</Link>
          <Link href="/privacy">Privacy Notice</Link>
        </nav>
      </div>
    </footer>
  );
}
