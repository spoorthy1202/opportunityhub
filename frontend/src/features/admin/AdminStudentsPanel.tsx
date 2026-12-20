'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertBanner,
  EmptyState,
  FilterBar,
  Pagination,
  TableSkeleton,
} from '@/components/ui';
import { ApiError, listAdminStudents } from '@/lib/api';
import type { AdminStudentRow, PaginationMeta } from '@/types/domain';

interface AdminStudentsPanelProps {
  refreshSignal: number;
  onAddStudentToRole: (student: AdminStudentRow) => void;
}

export function AdminStudentsPanel({
  refreshSignal,
  onAddStudentToRole,
}: AdminStudentsPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [branchInput, setBranchInput] = useState('');
  const [branch, setBranch] = useState('');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<AdminStudentRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const nextSearch = searchInput.trim();
      const nextBranch = branchInput.trim();
      setSearch((prev) => {
        if (prev !== nextSearch) setPage(1);
        return nextSearch;
      });
      setBranch((prev) => {
        if (prev !== nextBranch) setPage(1);
        return nextBranch;
      });
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput, branchInput]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminStudents(
          {
            search: search || undefined,
            branch: branch || undefined,
            page,
            limit: 20,
          },
          signal
        );
        if (signal?.aborted) return;
        setRows(res.data);
        setPagination(res.pagination);
      } catch (e) {
        if (signal?.aborted) return;
        setError(e instanceof ApiError ? e.message : 'Unable to load students');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [search, branch, page]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshSignal]);

  const hasActiveFilters = Boolean(searchInput || branchInput);

  return (
    <section className="panel">
      <div className="panel-header">
        <h2 className="panel-title">Registered Students</h2>
        {pagination && <span className="muted mono">{pagination.total} matching</span>}
      </div>

      <FilterBar
        search={{
          label: 'Search students',
          placeholder: 'Name, email, or reg. no...',
          value: searchInput,
          onChange: setSearchInput,
        }}
        actions={
          <label className="filter-field">
            Branch
            <input
              type="text"
              value={branchInput}
              onChange={(e) => setBranchInput(e.target.value)}
              placeholder="e.g. CSE"
            />
          </label>
        }
        hasActiveFilters={hasActiveFilters}
        onReset={() => {
          setSearchInput('');
          setSearch('');
          setBranchInput('');
          setBranch('');
          setPage(1);
        }}
      />

      {error && (
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      <div className="panel-body-flush table-wrap">
        {loading ? (
          <div className="panel-body">
            <TableSkeleton rows={5} />
          </div>
        ) : rows.length === 0 ? (
          <div className="panel-body">
            <EmptyState
              title={hasActiveFilters ? 'No matching students' : 'No registered students yet'}
              description={
                hasActiveFilters
                  ? 'Try clearing or adjusting your name, email, or branch filter.'
                  : 'Students who register will appear here.'
              }
            />
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Branch</th>
                <th className="num">CGPA</th>
                <th className="num">Backlogs</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.name}</strong>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>
                      {s.registrationNumber ? `${s.registrationNumber} · ` : ''}
                      {s.email}
                    </div>
                  </td>
                  <td className="mono">
                    {s.branch}
                    {s.graduationYear ? ` · ${s.graduationYear}` : ''}
                  </td>
                  <td className="num">{s.cgpa.toFixed(2)}</td>
                  <td className="num">{s.backlogs}</td>
                  <td>
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => onAddStudentToRole(s)}
                    >
                      Add to role
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Pagination pagination={pagination} onPageChange={setPage} />
    </section>
  );
}
