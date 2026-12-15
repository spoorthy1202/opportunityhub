'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { ApplicationHistoryModal } from '@/components/ApplicationHistoryModal';
import {
  AlertBanner,
  EmptyState,
  FilterBar,
  Modal,
  Pagination,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui';
import {
  ApiError,
  changeApplicationStatus,
  listAdminApplications,
  openResume,
} from '@/lib/api';
import type { AdminApplicationRow, ApplicationStatus, PaginationMeta } from '@/types/domain';

interface AdminApplicationsPanelProps {
  refreshSignal: number;
  onOpenApplyModal: () => void;
  onMutated: (message: string) => void;
}

const ALL_STATUSES: ApplicationStatus[] = [
  'applied',
  'shortlisted',
  'interview',
  'selected',
  'rejected',
  'withdrawn',
];

export function AdminApplicationsPanel({
  refreshSignal,
  onOpenApplyModal,
  onMutated,
}: AdminApplicationsPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | ''>('');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<AdminApplicationRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resumeBusyId, setResumeBusyId] = useState<string | null>(null);

  // History modal state
  const [historyTarget, setHistoryTarget] = useState<AdminApplicationRow | null>(null);

  // Accessible status override modal state (replaces window.prompt)
  const [overrideTarget, setOverrideTarget] = useState<AdminApplicationRow | null>(null);
  const [targetStatus, setTargetStatus] = useState<ApplicationStatus>('shortlisted');
  const [overrideNote, setOverrideNote] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [submittingOverride, setSubmittingOverride] = useState(false);

  // Debounce search (only reset page when search text actually changes)
  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchInput.trim();
      setSearch((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminApplications(
          {
            search: search || undefined,
            status: statusFilter || undefined,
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
        setError(e instanceof ApiError ? e.message : 'Unable to load applications');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [search, statusFilter, page]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshSignal]);

  const openOverrideModal = (app: AdminApplicationRow) => {
    const firstAlternate = ALL_STATUSES.find((s) => s !== app.status) ?? 'applied';
    setOverrideTarget(app);
    setTargetStatus(firstAlternate);
    setOverrideNote('');
    setOverrideError(null);
  };

  const handleOverrideSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    setOverrideError(null);

    const trimmedNote = overrideNote.trim();
    if (!trimmedNote) {
      setOverrideError('An audit reason is required for every administrative status override.');
      return;
    }

    setSubmittingOverride(true);
    try {
      await changeApplicationStatus(overrideTarget.id, {
        status: targetStatus,
        note: trimmedNote,
        override: true,
      });
      const summary = `Overrode ${overrideTarget.studentName} (${overrideTarget.jobTitle}) from ${overrideTarget.status} to ${targetStatus}.`;
      setOverrideTarget(null);
      onMutated(summary);
    } catch (err) {
      setOverrideError(err instanceof ApiError ? err.message : 'Unable to apply status override');
    } finally {
      setSubmittingOverride(false);
    }
  };

  const handleOpenSnapshot = async (app: AdminApplicationRow) => {
    if (!app.studentId) return;
    setError(null);
    setResumeBusyId(app.id);
    try {
      await openResume(app.studentId, app.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open submitted resume snapshot');
    } finally {
      setResumeBusyId(null);
    }
  };

  const hasActiveFilters = Boolean(searchInput || statusFilter);

  return (
    <>
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Campus Applications &amp; Status Overrides</h2>
          </div>
          <div className="row" style={{ gap: 10 }}>
            {pagination && <span className="muted mono">{pagination.total} matching</span>}
            <button type="button" className="btn sm" onClick={onOpenApplyModal}>
              Add student to role
            </button>
          </div>
        </div>

        <FilterBar
          search={{
            label: 'Search applications',
            placeholder: 'Student, role, or company...',
            value: searchInput,
            onChange: setSearchInput,
          }}
          selects={[
            {
              id: 'admin-app-status',
              label: 'Status',
              value: statusFilter,
              onChange: (v) => {
                setStatusFilter(v as ApplicationStatus | '');
                setPage(1);
              },
              options: [
                { value: '', label: 'All statuses' },
                ...ALL_STATUSES.map((s) => ({ value: s, label: s })),
              ],
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={() => {
            setSearchInput('');
            setSearch('');
            setStatusFilter('');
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
                title={hasActiveFilters ? 'No matching applications' : 'No applications recorded yet'}
                description={
                  hasActiveFilters
                    ? 'Try clearing or widening your search or status filter.'
                    : 'Student applications and administrative overrides will appear here.'
                }
              />
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Role &amp; Company</th>
                  <th>Status</th>
                  <th>Resume Snapshot</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((app) => (
                  <tr key={app.id}>
                    <td>
                      <strong>{app.studentName}</strong>
                    </td>
                    <td>
                      {app.jobTitle} <span className="muted">({app.companyName})</span>
                      {app.firstPreferenceTitle && (
                        <div className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>
                          1st: {app.firstPreferenceTitle}
                          {app.secondPreferenceTitle ? ` | 2nd: ${app.secondPreferenceTitle}` : ''}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={app.status} />
                    </td>
                    <td>
                      {app.hasResume && app.studentId ? (
                        <button
                          type="button"
                          className="btn secondary sm"
                          disabled={resumeBusyId === app.id}
                          onClick={() => handleOpenSnapshot(app)}
                        >
                          {resumeBusyId === app.id ? 'Opening...' : 'Submitted PDF'}
                        </button>
                      ) : (
                        <span className="muted">No resume</span>
                      )}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn secondary sm"
                          onClick={() => setHistoryTarget(app)}
                        >
                          History
                        </button>
                        <button
                          type="button"
                          className="btn secondary sm"
                          onClick={() => openOverrideModal(app)}
                        >
                          Override status
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <Pagination pagination={pagination} onPageChange={setPage} />
      </section>

      <Modal
        open={Boolean(overrideTarget)}
        title="Administrative status override"
        onClose={() => {
          if (!submittingOverride) setOverrideTarget(null);
        }}
      >
        {overrideTarget && (
          <form className="stack" onSubmit={handleOverrideSubmit} noValidate>
            {overrideError && (
              <AlertBanner
                kind="error"
                message={overrideError}
                onDismiss={() => setOverrideError(null)}
              />
            )}

            <p className="muted" style={{ margin: 0 }}>
              Forcing a status transition for <strong>{overrideTarget.studentName}</strong> on{' '}
              <strong>{overrideTarget.jobTitle}</strong> ({overrideTarget.companyName}). Current
              status:{' '}
              <strong className="mono">{overrideTarget.status}</strong>. This bypasses normal
              lifecycle rules and is permanently recorded in the override audit log.
            </p>

            <label>
              Target status
              <select
                value={targetStatus}
                onChange={(e) => setTargetStatus(e.target.value as ApplicationStatus)}
                disabled={submittingOverride}
              >
                {ALL_STATUSES.filter((s) => s !== overrideTarget.status).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Audit reason (required)
              <textarea
                rows={3}
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="Explain why this administrative override is being applied..."
                disabled={submittingOverride}
                required
              />
            </label>

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setOverrideTarget(null)}
                disabled={submittingOverride}
              >
                Cancel
              </button>
              <button type="submit" className="btn" disabled={submittingOverride}>
                {submittingOverride ? 'Applying override...' : 'Confirm status override'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ApplicationHistoryModal
        applicationId={historyTarget?.id ?? null}
        subtitle={
          historyTarget
            ? `${historyTarget.studentName} — ${historyTarget.jobTitle} (${historyTarget.companyName})`
            : undefined
        }
        onClose={() => setHistoryTarget(null)}
      />
    </>
  );
}
