'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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
import { ApiError, changeApplicationStatus, listMyApplications, openResume } from '@/lib/api';
import type { ApplicationStatus, PaginationMeta, StudentApplication } from '@/types/domain';

interface StudentApplicationsPanelProps {
  studentId: string;
  refreshKey: number;
  onWithdrawn: (jobTitle: string) => Promise<void> | void;
}

const PAGE_LIMIT = 10;
const WITHDRAWABLE_STATUSES: ApplicationStatus[] = ['applied', 'shortlisted', 'interview'];

export function StudentApplicationsPanel({
  studentId,
  refreshKey,
  onWithdrawn,
}: StudentApplicationsPanelProps) {
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | ''>('');
  const [page, setPage] = useState(1);

  const [applications, setApplications] = useState<StudentApplication[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const [historyTarget, setHistoryTarget] = useState<StudentApplication | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<StudentApplication | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [openingResumeId, setOpeningResumeId] = useState<string | null>(null);

  const reqSeqRef = useRef(0);

  const fetchApplications = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError('');
      try {
        const res = await listMyApplications(
          {
            page,
            limit: PAGE_LIMIT,
            status: statusFilter || undefined,
          },
          signal
        );
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setApplications(res.data);
        setMeta(res.pagination);
      } catch (err) {
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load your applications.');
      } finally {
        if (seq === reqSeqRef.current && !signal?.aborted) setLoading(false);
      }
    },
    [page, statusFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchApplications(controller.signal);
    return () => controller.abort();
  }, [fetchApplications, refreshKey]);

  function canWithdraw(app: StudentApplication): boolean {
    return WITHDRAWABLE_STATUSES.includes(app.status) && new Date(app.deadline) > new Date();
  }

  async function confirmWithdraw() {
    if (!withdrawTarget || withdrawing) return;
    setActionError('');
    setWithdrawing(true);
    const target = withdrawTarget;
    try {
      await changeApplicationStatus(target.id, { status: 'withdrawn' });
      setWithdrawTarget(null);
      await onWithdrawn(target.title);
      await fetchApplications();
    } catch (err) {
      setWithdrawTarget(null);
      setActionError(err instanceof ApiError ? err.message : 'Unable to withdraw application.');
    } finally {
      setWithdrawing(false);
    }
  }

  async function handleOpenSnapshot(app: StudentApplication) {
    if (openingResumeId) return;
    setActionError('');
    setOpeningResumeId(app.id);
    try {
      // Authoritative submitted snapshot for this specific application (never profile fallback).
      await openResume(studentId, app.id);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to open submitted resume.');
    } finally {
      setOpeningResumeId(null);
    }
  }

  const hasActiveFilters = Boolean(statusFilter);

  return (
    <>
      <section className="panel" aria-labelledby="student-applications-heading">
        <div className="panel-header">
          <h2 id="student-applications-heading" className="panel-title">
            My Applications
          </h2>
          <span className="muted mono">
            {meta ? `${meta.total} matching` : loading ? 'Loading...' : `${applications.length} matching`}
          </span>
        </div>

        <FilterBar
          selects={[
            {
              id: 'application-status-filter',
              label: 'Status',
              value: statusFilter,
              options: [
                { value: '', label: 'All statuses' },
                { value: 'applied', label: 'Applied' },
                { value: 'shortlisted', label: 'Shortlisted' },
                { value: 'interview', label: 'Interview' },
                { value: 'selected', label: 'Selected' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'withdrawn', label: 'Withdrawn' },
              ],
              onChange: (val) => {
                setStatusFilter(val as ApplicationStatus | '');
                setPage(1);
              },
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={() => {
            setStatusFilter('');
            setPage(1);
          }}
        />

        {actionError && (
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <AlertBanner kind="error" message={actionError} onDismiss={() => setActionError('')} />
          </div>
        )}

        {error ? (
          <div className="panel-body stack">
            <AlertBanner kind="error" message={error} />
            <div>
              <button type="button" className="btn secondary sm" onClick={() => fetchApplications()}>
                Retry
              </button>
            </div>
          </div>
        ) : loading ? (
          <TableSkeleton rows={4} />
        ) : applications.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? 'No applications with this status' : 'No applications submitted yet'}
            description={
              hasActiveFilters
                ? 'Clear the status filter to see all of your applications.'
                : 'Apply to eligible openings in the Opportunities tab to track them here.'
            }
            action={
              hasActiveFilters ? (
                <button
                  type="button"
                  className="btn secondary sm"
                  onClick={() => {
                    setStatusFilter('');
                    setPage(1);
                  }}
                >
                  Show all statuses
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="panel-body-flush table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Company</th>
                  <th>Applied</th>
                  <th>Deadline</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {applications.map((app) => (
                  <tr key={app.id}>
                    <td>
                      <strong>{app.title}</strong>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {app.type}
                      </div>
                      {app.firstPreferenceTitle && (
                        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                          1st: {app.firstPreferenceTitle}
                          {app.secondPreferenceTitle ? ` | 2nd: ${app.secondPreferenceTitle}` : ''}
                        </div>
                      )}
                    </td>
                    <td>{app.companyName}</td>
                    <td className="mono muted">{new Date(app.appliedAt).toLocaleDateString()}</td>
                    <td className="mono muted">{new Date(app.deadline).toLocaleDateString()}</td>
                    <td>
                      <StatusBadge status={app.status} />
                    </td>
                    <td>
                      <div className="row">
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
                          disabled={openingResumeId === app.id}
                          onClick={() => handleOpenSnapshot(app)}
                        >
                          {openingResumeId === app.id ? 'Opening...' : 'Submitted PDF'}
                        </button>
                        {canWithdraw(app) && (
                          <button
                            type="button"
                            className="btn danger sm"
                            onClick={() => setWithdrawTarget(app)}
                          >
                            Withdraw
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination pagination={meta} onPageChange={setPage} />
      </section>

      <ApplicationHistoryModal
        applicationId={historyTarget?.id ?? null}
        subtitle={
          historyTarget ? `${historyTarget.title} at ${historyTarget.companyName}` : undefined
        }
        onClose={() => setHistoryTarget(null)}
      />

      <Modal
        open={Boolean(withdrawTarget)}
        title="Withdraw application"
        onClose={() => {
          if (!withdrawing) setWithdrawTarget(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn secondary"
              disabled={withdrawing}
              onClick={() => setWithdrawTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={withdrawing}
              onClick={confirmWithdraw}
            >
              {withdrawing ? 'Withdrawing...' : 'Confirm withdrawal'}
            </button>
          </>
        }
      >
        {withdrawTarget && (
          <p style={{ margin: 0 }}>
            Withdraw your application for <strong>{withdrawTarget.title}</strong> at{' '}
            <strong>{withdrawTarget.companyName}</strong>? Withdrawing moves this application to a
            terminal state and cannot be undone by students.
          </p>
        )}
      </Modal>
    </>
  );
}
