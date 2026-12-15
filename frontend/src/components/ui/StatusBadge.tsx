import type { ApplicationStatus } from '@/types/domain';

const DOT_COLORS: Record<string, string> = {
  applied: '#2c4a6e',
  shortlisted: '#6c4f3d',
  interview: '#8a5a00',
  selected: '#1b4332',
  rejected: '#8c2d19',
  withdrawn: '#6b665e',
};

export default function StatusBadge({ status }: { status: string }) {
  return (
    <span className="badge">
      <span className="badge-dot" style={{ backgroundColor: DOT_COLORS[status] ?? '#6b665e' }} aria-hidden="true" />
      {status}
    </span>
  );
}

/** Mirrors the backend lifecycle graph so recruiters only see valid next steps. */
export const NEXT_STATUSES: Record<string, ApplicationStatus[]> = {
  applied: ['shortlisted', 'rejected'],
  shortlisted: ['interview', 'rejected'],
  interview: ['selected', 'rejected'],
  selected: [],
  rejected: [],
  withdrawn: [],
};
