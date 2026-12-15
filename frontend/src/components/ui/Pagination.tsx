import type { PaginationMeta } from '@/types/domain';

interface Props {
  pagination: PaginationMeta | null;
  onPageChange: (page: number) => void;
}

export default function Pagination({ pagination, onPageChange }: Props) {
  if (!pagination || pagination.totalPages <= 1) return null;
  const { page, totalPages, total } = pagination;
  return (
    <div className="pagination-bar" role="navigation" aria-label="Pagination">
      <span className="muted mono">
        Page {page} of {totalPages} ({total} total)
      </span>
      <div className="row">
        <button className="btn secondary sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          Previous
        </button>
        <button className="btn secondary sm" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
