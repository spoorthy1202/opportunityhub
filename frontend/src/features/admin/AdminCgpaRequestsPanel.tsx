'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertBanner,
  EmptyState,
  FilterBar,
  Modal,
  Pagination,
  TableSkeleton,
} from '@/components/ui';
import {
  approveCgpaRequest,
  getApiErrorMessage,
  listAdminCgpaRequests,
  openCgpaSupportingDoc,
  rejectCgpaRequest,
} from '@/lib/api';
import type { AdminCgpaRequest, CgpaRequestStatus, PaginationMeta } from '@/types/domain';

interface AdminCgpaRequestsPanelProps {
  refreshSignal: number;
  onMutated: (message: string) => void;
  onPendingCountChange?: (count: number) => void;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function statusClass(status: CgpaRequestStatus): string {
  switch (status) {
    case 'approved':
      return 'tag-pass';
    case 'rejected':
      return 'tag-fail';
    case 'pending':
      return 'badge status-interview';
    case 'withdrawn':
      return 'badge status-withdrawn';
  }
}

export function AdminCgpaRequestsPanel({
  refreshSignal,
  onMutated,
  onPendingCountChange,
}: AdminCgpaRequestsPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CgpaRequestStatus | ''>('');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<AdminCgpaRequest[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);

  const [decisionTarget, setDecisionTarget] = useState<{
    mode: 'approve' | 'reject';
    req: AdminCgpaRequest;
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionFieldError, setDecisionFieldError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const reqSeqRef = useRef(0);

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
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminCgpaRequests(
          {
            search: search || undefined,
            status: statusFilter || undefined,
            page,
            limit: 20,
          },
          signal
        );
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setRows(res.data);
        setPagination(res.pagination);
        setPendingCount(res.pendingCount);
        onPendingCountChange?.(res.pendingCount);
      } catch (e) {
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setError(getApiErrorMessage(e, 'Unable to load CGPA change requests.'));
      } finally {
        if (seq === reqSeqRef.current && !signal?.aborted) setLoading(false);
      }
    },
    [search, statusFilter, page, onPendingCountChange]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshSignal]);

  function openDecisionModal(mode: 'approve' | 'reject', req: AdminCgpaRequest) {
    setDecisionNote('');
    setDecisionFieldError('');
    setActionError(null);
    setDecisionTarget({ mode, req });
  }

  async function handleConfirmDecision() {
    if (!decisionTarget || submitting) return;

    const trimmedNote = decisionNote.trim();
    if (decisionTarget.mode === 'reject' && trimmedNote.length < 3) {
      setDecisionFieldError('Provide a rejection reason of at least 3 characters.');
      return;
    }

    setDecisionFieldError('');
    setSubmitting(true);
    try {
      if (decisionTarget.mode === 'approve') {
        await approveCgpaRequest(decisionTarget.req.id, trimmedNote || undefined);
        const msg = `Approved CGPA change for ${decisionTarget.req.studentName} (${decisionTarget.req.previousCgpa.toFixed(2)} -> ${decisionTarget.req.requestedCgpa.toFixed(2)}).`;
        setDecisionTarget(null);
        onMutated(msg);
        await load();
      } else {
        await rejectCgpaRequest(decisionTarget.req.id, trimmedNote);
        const msg = `Rejected CGPA change request for ${decisionTarget.req.studentName}.`;
        setDecisionTarget(null);
        onMutated(msg);
        await load();
      }
    } catch (e) {
      setDecisionTarget(null);
      setActionError(getApiErrorMessage(e, 'Unable to process CGPA change decision.'));
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenDoc(requestId: string) {
    if (openingDocId) return;
    setActionError(null);
    setOpeningDocId(requestId);
    try {
      await openCgpaSupportingDoc(requestId);
    } catch (e) {
      setActionError(getApiErrorMessage(e, 'Unable to open supporting academic document.'));
    } finally {
      setOpeningDocId(null);
    }
  }

  const hasActiveFilters = Boolean(searchInput.trim() || statusFilter);

  return (
    <>
      <section className="panel" aria-labelledby="admin-cgpa-heading">
        <div className="panel-header">
          <div>
            <h2 id="admin-cgpa-heading" className="panel-title">
              CGPA Change Requests
            </h2>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.84rem' }}>
              Review student academic update requests. Approving updates the student&apos;s verified
              CGPA atomically for future eligibility checks.
            </p>
          </div>
          <span className="muted mono">{pendingCount} pending</span>
        </div>

        <FilterBar
          search={{
            label: 'Search student',
            placeholder: 'Name, email, or reg. no...',
            value: searchInput,
            onChange: setSearchInput,
          }}
          selects={[
            {
              id: 'admin-cgpa-status-filter',
              label: 'Status',
              value: statusFilter,
              options: [
                { value: '', label: 'All statuses' },
                { value: 'pending', label: 'Pending' },
                { value: 'approved', label: 'Approved' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'withdrawn', label: 'Withdrawn' },
              ],
              onChange: (val) => {
                setStatusFilter(val as CgpaRequestStatus | '');
                setPage(1);
              },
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

        {actionError && (
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <AlertBanner
              kind="error"
              message={actionError}
              onDismiss={() => setActionError(null)}
            />
          </div>
        )}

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
                title={hasActiveFilters ? 'No matching CGPA requests' : 'No CGPA change requests'}
                description={
                  hasActiveFilters
                    ? 'Try clearing your search or status filter.'
                    : 'Student requests to update verified CGPA will appear here for review.'
                }
              />
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Branch / Cohort</th>
                  <th className="num">Verified</th>
                  <th className="num">Requested</th>
                  <th>Reason & Document</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  <th>Actions / Review</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.studentName}</strong>
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {r.registrationNumber ? `${r.registrationNumber} · ` : ''}
                        {r.studentEmail}
                      </div>
                    </td>
                    <td className="mono">
                      {r.branch}
                      {r.graduationYear ? ` · ${r.graduationYear}` : ''}
                    </td>
                    <td className="num">
                      {r.currentVerifiedCgpa.toFixed(2)}
                      {Math.round(r.currentVerifiedCgpa * 100) !== Math.round(r.previousCgpa * 100) && (
                        <div className="muted" style={{ fontSize: '0.75rem' }}>
                          was {r.previousCgpa.toFixed(2)}
                        </div>
                      )}
                    </td>
                    <td className="num">
                      <strong>{r.requestedCgpa.toFixed(2)}</strong>
                    </td>
                    <td>
                      <div>{r.reason}</div>
                      {r.hasDocument && (
                        <div style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={openingDocId === r.id}
                            onClick={() => handleOpenDoc(r.id)}
                          >
                            {openingDocId === r.id ? 'Opening...' : 'Inspect PDF'}
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="mono">{formatDate(r.createdAt)}</td>
                    <td>
                      <span className={statusClass(r.status)}>{r.status}</span>
                    </td>
                    <td>
                      {r.status === 'pending' ? (
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => openDecisionModal('approve', r)}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="btn danger sm"
                            onClick={() => openDecisionModal('reject', r)}
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.82rem' }}>
                          {r.reviewNote ? <div>{r.reviewNote}</div> : <span className="muted">—</span>}
                          {r.reviewedByName && (
                            <div className="muted">
                              {r.reviewedByName} · {formatDate(r.reviewedAt)}
                            </div>
                          )}
                        </div>
                      )}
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
        open={Boolean(decisionTarget)}
        title={
          decisionTarget?.mode === 'approve'
            ? 'Approve CGPA change request'
            : 'Reject CGPA change request'
        }
        onClose={() => {
          if (!submitting) setDecisionTarget(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn secondary"
              disabled={submitting}
              onClick={() => setDecisionTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className={decisionTarget?.mode === 'reject' ? 'btn danger' : 'btn'}
              disabled={submitting}
              onClick={handleConfirmDecision}
            >
              {submitting
                ? 'Saving...'
                : decisionTarget?.mode === 'approve'
                  ? 'Confirm approval'
                  : 'Confirm rejection'}
            </button>
          </>
        }
      >
        {decisionTarget && (
          <div className="stack" style={{ gap: 12 }}>
            <p style={{ margin: 0 }}>
              {decisionTarget.mode === 'approve' ? (
                <>
                  Update <strong>{decisionTarget.req.studentName}</strong>&apos;s verified CGPA from{' '}
                  <strong className="mono">{decisionTarget.req.currentVerifiedCgpa.toFixed(2)}</strong> to{' '}
                  <strong className="mono">{decisionTarget.req.requestedCgpa.toFixed(2)}</strong>?
                  Future eligibility calculations will immediately use the updated verified CGPA.
                  Existing applications remain untouched.
                </>
              ) : (
                <>
                  Reject <strong>{decisionTarget.req.studentName}</strong>&apos;s request for{' '}
                  <strong className="mono">{decisionTarget.req.requestedCgpa.toFixed(2)}</strong>?
                  Their verified CGPA will remain{' '}
                  <strong className="mono">{decisionTarget.req.currentVerifiedCgpa.toFixed(2)}</strong>.
                </>
              )}
            </p>

            <label>
              {decisionTarget.mode === 'approve'
                ? 'Approval note (optional)'
                : 'Rejection reason (required, visible to the student)'}
              <textarea
                rows={3}
                maxLength={500}
                value={decisionNote}
                onChange={(e) => {
                  setDecisionNote(e.target.value);
                  if (decisionFieldError) setDecisionFieldError('');
                }}
                placeholder={
                  decisionTarget.mode === 'approve'
                    ? 'e.g. Verified against official semester grade sheet'
                    : 'Explain why this CGPA request cannot be approved'
                }
                aria-invalid={Boolean(decisionFieldError)}
              />
              {decisionFieldError && <span className="field-error">{decisionFieldError}</span>}
            </label>
          </div>
        )}
      </Modal>
    </>
  );
}
