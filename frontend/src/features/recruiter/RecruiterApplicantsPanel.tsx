'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApplicationHistoryModal } from '@/components/ApplicationHistoryModal';
import {
  AlertBanner,
  EmptyState,
  FilterBar,
  Modal,
  NEXT_STATUSES,
  Pagination,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui';
import { ApiError, changeApplicationStatus, listJobApplicants, openResume } from '@/lib/api';
import type {
  ApplicationStatus,
  JobApplicant,
  JobApplicantsQuery,
  JobFunnelStat,
  PaginationMeta,
} from '@/types/domain';

interface RecruiterApplicantsPanelProps {
  /** Complete list of all company opportunities (unpaginated, from GET /analytics/recruiter). */
  allJobs: JobFunnelStat[];
  selectedJobId: string;
  onChangeSelectedJob: (jobId: string) => void;
  refreshKey: number;
  onStatusChanged: (message: string) => Promise<void> | void;
}

const PAGE_LIMIT = 10;
const TERMINAL_CONFIRM_STATUSES: ApplicationStatus[] = ['selected', 'rejected'];

export function RecruiterApplicantsPanel({
  allJobs,
  selectedJobId,
  onChangeSelectedJob,
  refreshKey,
  onStatusChanged,
}: RecruiterApplicantsPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [branchInput, setBranchInput] = useState('');
  const [debouncedBranch, setDebouncedBranch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | ''>('');
  const [sort, setSort] = useState<NonNullable<JobApplicantsQuery['sort']>>('applied_asc');
  const [page, setPage] = useState(1);

  const [applicants, setApplicants] = useState<JobApplicant[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const [updatingAppId, setUpdatingAppId] = useState<string | null>(null);
  const [openingResumeId, setOpeningResumeId] = useState<string | null>(null);
  const [historyTarget, setHistoryTarget] = useState<JobApplicant | null>(null);

  const [confirmDecision, setConfirmDecision] = useState<{
    applicant: JobApplicant;
    nextStatus: ApplicationStatus;
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');

  const reqSeqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setDebouncedBranch(branchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, branchInput]);

  // Reset pagination when switching to a different company role.
  useEffect(() => {
    setPage(1);
    setActionError('');
  }, [selectedJobId]);

  const selectedJob = allJobs.find((j) => j.jobId === selectedJobId) ?? null;

  const fetchApplicants = useCallback(
    async (signal?: AbortSignal) => {
      if (!selectedJobId) {
        setApplicants([]);
        setMeta(null);
        setLoading(false);
        return;
      }
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError('');
      try {
        const res = await listJobApplicants(
          selectedJobId,
          {
            page,
            limit: PAGE_LIMIT,
            status: statusFilter || undefined,
            branch: debouncedBranch || undefined,
            search: debouncedSearch || undefined,
            sort,
          },
          signal
        );
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setApplicants(res.data);
        setMeta(res.pagination);
      } catch (err) {
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load applicants.');
      } finally {
        if (seq === reqSeqRef.current && !signal?.aborted) setLoading(false);
      }
    },
    [selectedJobId, page, statusFilter, debouncedBranch, debouncedSearch, sort]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchApplicants(controller.signal);
    return () => controller.abort();
  }, [fetchApplicants, refreshKey]);

  const hasActiveFilters = Boolean(
    searchInput.trim() || branchInput.trim() || statusFilter || sort !== 'applied_asc'
  );

  function resetFilters() {
    setSearchInput('');
    setDebouncedSearch('');
    setBranchInput('');
    setDebouncedBranch('');
    setStatusFilter('');
    setSort('applied_asc');
    setPage(1);
  }

  async function applyTransition(applicant: JobApplicant, nextStatus: ApplicationStatus, note?: string) {
    if (updatingAppId) return;
    setActionError('');
    setUpdatingAppId(applicant.id);
    try {
      const trimmedNote = note?.trim();
      await changeApplicationStatus(applicant.id, {
        status: nextStatus,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      setConfirmDecision(null);
      setDecisionNote('');
      await onStatusChanged(`Moved ${applicant.name} to ${nextStatus}.`);
      await fetchApplicants();
    } catch (err) {
      setConfirmDecision(null);
      setActionError(err instanceof ApiError ? err.message : 'Unable to update application status.');
    } finally {
      setUpdatingAppId(null);
    }
  }

  function handleTransitionClick(applicant: JobApplicant, nextStatus: ApplicationStatus) {
    if (TERMINAL_CONFIRM_STATUSES.includes(nextStatus)) {
      setDecisionNote('');
      setConfirmDecision({ applicant, nextStatus });
    } else {
      applyTransition(applicant, nextStatus);
    }
  }

  async function handleOpenSnapshot(applicant: JobApplicant) {
    if (openingResumeId) return;
    setActionError('');
    setOpeningResumeId(applicant.id);
    try {
      // Authoritative submitted resume snapshot for this application (no profile fallback).
      await openResume(applicant.studentId, applicant.id);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to open submitted resume.');
    } finally {
      setOpeningResumeId(null);
    }
  }

  if (allJobs.length === 0) {
    return (
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Applicants</h2>
        </div>
        <EmptyState
          title="No opportunities available"
          description="Publish an opportunity first to review applicants here."
        />
      </section>
    );
  }

  return (
    <>
      <section className="panel" aria-labelledby="recruiter-applicants-heading">
        <div className="panel-header">
          <div>
            <h2 id="recruiter-applicants-heading" className="panel-title">
              Applicants{selectedJob ? `: ${selectedJob.title}` : ''}
            </h2>
          </div>
          <div className="row">
            <label style={{ minWidth: 220 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>
                Select opportunity (all company roles)
              </span>
              <select
                aria-label="Select opportunity"
                value={selectedJobId}
                onChange={(e) => onChangeSelectedJob(e.target.value)}
              >
                {allJobs.map((j) => (
                  <option key={j.jobId} value={j.jobId}>
                    {j.title} ({j.applied} applied)
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <FilterBar
          search={{
            label: 'Search candidate',
            placeholder: 'Name or email...',
            value: searchInput,
            onChange: (val) => setSearchInput(val),
          }}
          selects={[
            {
              id: 'applicant-status-filter',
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
            {
              id: 'applicant-sort',
              label: 'Sort by',
              value: sort,
              options: [
                { value: 'applied_asc', label: 'Applied earliest' },
                { value: 'applied_desc', label: 'Applied latest' },
                { value: 'cgpa_desc', label: 'Highest CGPA' },
                { value: 'cgpa_asc', label: 'Lowest CGPA' },
              ],
              onChange: (val) => {
                setSort(val as NonNullable<JobApplicantsQuery['sort']>);
                setPage(1);
              },
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
          actions={
            <label className="filter-field" style={{ maxWidth: 150 }}>
              Branch
              <input
                type="text"
                value={branchInput}
                placeholder="e.g. CSE"
                onChange={(e) => setBranchInput(e.target.value)}
              />
            </label>
          }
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
              <button type="button" className="btn secondary sm" onClick={() => fetchApplicants()}>
                Retry
              </button>
            </div>
          </div>
        ) : loading ? (
          <TableSkeleton rows={4} />
        ) : applicants.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? 'No matching applicants' : 'No applications received yet'}
            description={
              hasActiveFilters
                ? 'Try clearing your search, branch, or status filter.'
                : 'Applications submitted for this opportunity will appear here.'
            }
            action={
              hasActiveFilters ? (
                <button type="button" className="btn secondary sm" onClick={resetFilters}>
                  Reset filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="panel-body-flush table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Branch</th>
                  <th className="num">CGPA</th>
                  <th className="num">Backlogs</th>
                  <th>Role Preferences</th>
                  <th>Status</th>
                  <th>Resume Snapshot</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {applicants.map((app) => {
                  const nextMoves = NEXT_STATUSES[app.status] ?? [];
                  const isUpdating = updatingAppId === app.id;

                  return (
                    <tr key={app.id}>
                      <td>
                        <strong>{app.name}</strong>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {app.email}
                        </div>
                      </td>
                      <td className="mono">{app.branch}</td>
                      <td className="num">
                        <div>{app.cgpa.toFixed(2)}</div>
                        {typeof app.appliedCgpa === 'number' &&
                          Math.round(app.appliedCgpa * 100) !== Math.round(app.cgpa * 100) && (
                            <div className="muted" style={{ fontSize: 11.5 }}>
                              Applied at {app.appliedCgpa.toFixed(2)}
                            </div>
                          )}
                      </td>
                      <td className="num">{app.backlogs}</td>
                      <td>
                        {app.firstPreferenceTitle ? (
                          <div style={{ fontSize: 12.5 }}>
                            <div>
                              <strong>1st:</strong> {app.firstPreferenceTitle}
                            </div>
                            {app.secondPreferenceTitle && (
                              <div className="muted">
                                <strong>2nd:</strong> {app.secondPreferenceTitle}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="muted">Direct</span>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={app.status} />
                      </td>
                      <td>
                        {app.hasResume === false ? (
                          <span className="muted">No resume</span>
                        ) : (
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={openingResumeId === app.id}
                            onClick={() => handleOpenSnapshot(app)}
                          >
                            {openingResumeId === app.id ? 'Opening...' : 'Submitted PDF'}
                          </button>
                        )}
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
                          {nextMoves.map((nextStatus) => (
                            <button
                              key={nextStatus}
                              type="button"
                              disabled={Boolean(updatingAppId)}
                              className={nextStatus === 'rejected' ? 'btn danger sm' : 'btn sm'}
                              onClick={() => handleTransitionClick(app, nextStatus)}
                            >
                              {isUpdating ? 'Updating...' : nextStatus}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination pagination={meta} onPageChange={setPage} />
      </section>

      <ApplicationHistoryModal
        applicationId={historyTarget?.id ?? null}
        subtitle={
          historyTarget && selectedJob
            ? `${historyTarget.name} for ${selectedJob.title}`
            : historyTarget?.name
        }
        onClose={() => setHistoryTarget(null)}
      />

      <Modal
        open={Boolean(confirmDecision)}
        title={
          confirmDecision?.nextStatus === 'selected'
            ? 'Confirm candidate selection'
            : 'Confirm candidate rejection'
        }
        onClose={() => {
          if (!updatingAppId) setConfirmDecision(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn secondary"
              disabled={Boolean(updatingAppId)}
              onClick={() => setConfirmDecision(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className={confirmDecision?.nextStatus === 'rejected' ? 'btn danger' : 'btn'}
              disabled={Boolean(updatingAppId)}
              onClick={() => {
                if (confirmDecision) {
                  applyTransition(
                    confirmDecision.applicant,
                    confirmDecision.nextStatus,
                    decisionNote
                  );
                }
              }}
            >
              {updatingAppId
                ? 'Saving...'
                : confirmDecision?.nextStatus === 'selected'
                  ? 'Confirm selection'
                  : 'Confirm rejection'}
            </button>
          </>
        }
      >
        {confirmDecision && (
          <div className="stack" style={{ gap: 12 }}>
            <p style={{ margin: 0 }}>
              Move <strong>{confirmDecision.applicant.name}</strong> to{' '}
              <strong>{confirmDecision.nextStatus}</strong>? This is a final lifecycle state and
              cannot be changed by recruiters afterwards.
            </p>
            <label>
              Decision note (optional, recorded in application history)
              <textarea
                rows={2}
                maxLength={500}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Interview feedback or offer summary"
              />
            </label>
          </div>
        )}
      </Modal>
    </>
  );
}
