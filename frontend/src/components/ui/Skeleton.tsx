export function SkeletonLine({ width = '100%', height = 14 }: { width?: string | number; height?: number }) {
  return <div className="skeleton-bar" style={{ width, height }} aria-hidden="true" />;
}

export function TableSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="panel-body stack" style={{ gap: 14 }} role="status" aria-label="Loading records">
      {Array.from({ length: rows }, (_, idx) => (
        <div className="row-between" key={idx}>
          <SkeletonLine width="38%" height={14} />
          <SkeletonLine width="22%" height={14} />
          <SkeletonLine width="16%" height={14} />
        </div>
      ))}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="stack" style={{ gap: 24 }} role="status" aria-label="Loading workspace">
      <div className="page-header">
        <div className="stack" style={{ gap: 8 }}>
          <SkeletonLine width={220} height={26} />
          <SkeletonLine width={320} height={14} />
        </div>
      </div>

      <div className="metrics-strip">
        {[1, 2, 3, 4].map((i) => (
          <div className="metric-cell" key={i}>
            <SkeletonLine width={88} height={11} />
            <SkeletonLine width={64} height={26} />
          </div>
        ))}
      </div>

      <div className="panel">
        <div className="panel-header">
          <SkeletonLine width={160} height={14} />
        </div>
        <TableSkeleton rows={4} />
      </div>
    </div>
  );
}

export function PageBootstrapSkeleton() {
  return (
    <div className="app-shell">
      <header className="nav">
        <div className="nav-inner">
          <div className="row">
            <span className="brand-mark">OH</span>
            <SkeletonLine width={120} height={14} />
          </div>
          <SkeletonLine width={140} height={26} />
        </div>
      </header>
      <main className="container">
        <DashboardSkeleton />
      </main>
    </div>
  );
}
