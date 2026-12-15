'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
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
import { ApiError, listJobApplicants, listJobs, openResume, patchJob } from '@/lib/api';
import { DriveDetailsModal } from '@/features/drives/DriveDetailsModal';
import { RecruiterRoleFormModal } from '@/features/recruiter/RecruiterRoleFormModal';
import type {
  ApplicationStatus,
  JobApplicant,
  JobFunnelStat,
  JobSummary,
  JobType,
  PaginationMeta,
} from '@/types/domain';
import {
  formatDeadlineSummary,
  isoToLocalDateTimeInput,
  localDateTimeInputToIso,
} from './deadlineUtils';

interface AdminOpportunitiesPanelProps {
  perJob: JobFunnelStat[];
  refreshSignal: number;
  onMutated: (message: string) => void;
}

type AvailabilityFilter = '' | 'open' | 'closed';
type SortOption = 'created_desc' | 'deadline_asc' | 'deadline_desc';

export function AdminOpportunitiesPanel({
  perJob,
  refreshSignal,
  onMutated,
}: AdminOpportunitiesPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<JobType | ''>('');
  const [statusFilter, setStatusFilter] = useState<AvailabilityFilter>('');
  const [sort, setSort] = useState<SortOption>('created_desc');
  const [page, setPage] = useState(1);

  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Close / Reopen modal state
  const [toggleTarget, setToggleTarget] = useState<JobSummary | null>(null);
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);

  // Update deadline modal state
  const [deadlineTarget, setDeadlineTarget] = useState<JobSummary | null>(null);
  const [initialDeadlineInput, setInitialDeadlineInput] = useState('');
  const [deadlineInput, setDeadlineInput] = useState('');
  const [alsoReopen, setAlsoReopen] = useState(false);
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [deadlineError, setDeadlineError] = useState<string | null>(null);

  // Inspect applicants modal state
  const [applicantsJob, setApplicantsJob] = useState<JobSummary | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<JobSummary | null>(null);
  const [editTarget, setEditTarget] = useState<JobSummary | null>(null);
  const [applicants, setApplicants] = useState<JobApplicant[]>([]);
  const [applicantsMeta, setApplicantsMeta] = useState<PaginationMeta | null>(null);
  const [applicantsPage, setApplicantsPage] = useState(1);
  const [applicantsStatus, setApplicantsStatus] = useState<ApplicationStatus | ''>('');
  const [applicantsLoading, setApplicantsLoading] = useState(false);
  const [applicantsError, setApplicantsError] = useState<string | null>(null);
  const [resumeBusyId, setResumeBusyId] = useState<string | null>(null);
  const [historyTarget, setHistoryTarget] = useState<JobApplicant | null>(null);

  const funnelByJobId = useMemo(() => {
    const map = new Map<string, JobFunnelStat>();
    for (const row of perJob) map.set(row.jobId, row);
    return map;
  }, [perJob]);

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

  const loadJobs = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listJobs(
          {
            search: search || undefined,
            type: typeFilter || undefined,
            status: statusFilter || undefined,
            sort,
            page,
            limit: 20,
          },
          signal
        );
        if (signal?.aborted) return;
        setJobs(res.data);
        setPagination(res.pagination);
      } catch (e) {
        if (signal?.aborted) return;
        setError(e instanceof ApiError ? e.message : 'Unable to load opportunities');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [search, typeFilter, statusFilter, sort, page]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadJobs(controller.signal);
    return () => controller.abort();
  }, [loadJobs, refreshSignal]);

  // Load applicants when inspecting a role
  useEffect(() => {
    if (!applicantsJob) return;
    const controller = new AbortController();
    setApplicantsLoading(true);
    setApplicantsError(null);
    listJobApplicants(
      applicantsJob.id,
      { status: applicantsStatus || undefined, page: applicantsPage, limit: 20 },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setApplicants(res.data);
        setApplicantsMeta(res.pagination);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setApplicantsError(e instanceof ApiError ? e.message : 'Unable to load applicants');
      })
      .finally(() => {
        if (!controller.signal.aborted) setApplicantsLoading(false);
      });
    return () => controller.abort();
  }, [applicantsJob, applicantsStatus, applicantsPage]);

  const openDeadlineModal = (job: JobSummary) => {
    const formatted = isoToLocalDateTimeInput(job.deadline);
    setDeadlineTarget(job);
    setInitialDeadlineInput(formatted);
    setDeadlineInput(formatted);
    setAlsoReopen(false);
    setDeadlineError(null);
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    setToggleError(null);
    const nextOpen = !toggleTarget.isOpen;
    try {
      await patchJob(toggleTarget.id, { isOpen: nextOpen });
      const msg = nextOpen
        ? `Reopened ${toggleTarget.title} (${toggleTarget.companyName}).`
        : `Closed ${toggleTarget.title} (${toggleTarget.companyName}).`;
      setToggleTarget(null);
      onMutated(msg);
    } catch (e) {
      setToggleError(e instanceof ApiError ? e.message : 'Unable to update opportunity availability');
    } finally {
      setToggling(false);
    }
  };

  const handleDeadlineSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!deadlineTarget) return;
    setDeadlineError(null);

    const deadlineChanged = deadlineInput !== initialDeadlineInput;
    const shouldReopen = !deadlineTarget.isOpen && alsoReopen;

    if (!deadlineChanged && !shouldReopen) {
      setDeadlineError('Modify the deadline or choose to reopen the opportunity before saving.');
      return;
    }

    const payload: { deadline?: string; isOpen?: boolean } = {};
    if (deadlineChanged) {
      const iso = localDateTimeInputToIso(deadlineInput);
      if (!iso) {
        setDeadlineError('Enter a valid local date and time.');
        return;
      }
      payload.deadline = iso;
    }
    if (shouldReopen) {
      payload.isOpen = true;
    }

    setSavingDeadline(true);
    try {
      await patchJob(deadlineTarget.id, payload);
      const summary = payload.deadline
        ? `Updated deadline for ${deadlineTarget.title} (${deadlineTarget.companyName})${
            payload.isOpen ? ' and reopened it' : ''
          }.`
        : `Reopened ${deadlineTarget.title} (${deadlineTarget.companyName}).`;
      setDeadlineTarget(null);
      onMutated(summary);
    } catch (err) {
      setDeadlineError(err instanceof ApiError ? err.message : 'Unable to update opportunity deadline');
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleApplicantSnapshot = async (applicant: JobApplicant) => {
    setApplicantsError(null);
    setResumeBusyId(applicant.id);
    try {
      await openResume(applicant.studentId, applicant.id);
    } catch (e) {
      setApplicantsError(e instanceof ApiError ? e.message : 'Unable to open submitted resume snapshot');
    } finally {
      setResumeBusyId(null);
    }
  };

  const parsedPreviewIso = useMemo(() => localDateTimeInputToIso(deadlineInput), [deadlineInput]);
  const hasActiveFilters = Boolean(searchInput || typeFilter || statusFilter || sort !== 'created_desc');
  const now = Date.now();

  return (
    <>
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">All Campus Opportunities</h2>
          {pagination && <span className="muted mono">{pagination.total} matching</span>}
        </div>

        <FilterBar
          search={{
            label: 'Search roles or companies',
            placeholder: 'Role title or company...',
            value: searchInput,
            onChange: setSearchInput,
          }}
          selects={[
            {
              id: 'admin-job-type',
              label: 'Role type',
              value: typeFilter,
              onChange: (v) => {
                setTypeFilter(v as JobType | '');
                setPage(1);
              },
              options: [
                { value: '', label: 'All types' },
                { value: 'placement', label: 'Placement' },
                { value: 'internship', label: 'Internship' },
              ],
            },
            {
              id: 'admin-job-status',
              label: 'Availability',
              value: statusFilter,
              onChange: (v) => {
                setStatusFilter(v as AvailabilityFilter);
                setPage(1);
              },
              options: [
                { value: '', label: 'Open & closed' },
                { value: 'open', label: 'Marked open' },
                { value: 'closed', label: 'Manually closed' },
              ],
            },
            {
              id: 'admin-job-sort',
              label: 'Sort by',
              value: sort,
              onChange: (v) => {
                setSort(v as SortOption);
                setPage(1);
              },
              options: [
                { value: 'created_desc', label: 'Newest posted' },
                { value: 'deadline_asc', label: 'Deadline soonest' },
                { value: 'deadline_desc', label: 'Deadline latest' },
              ],
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={() => {
            setSearchInput('');
            setSearch('');
            setTypeFilter('');
            setStatusFilter('');
            setSort('created_desc');
            setPage(1);
          }}
        />

        {error && (
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />
          </div>
        )}

        <div className="panel-body-flush">
          {loading ? (
            <div className="panel-body">
              <TableSkeleton rows={4} />
            </div>
          ) : jobs.length === 0 ? (
            <div className="panel-body">
              <EmptyState
                title={hasActiveFilters ? 'No matching opportunities' : 'No opportunities posted yet'}
                description={
                  hasActiveFilters
                    ? 'Try clearing or adjusting your search and filter criteria.'
                    : 'Opportunities posted by recruiters will appear here for administrative oversight.'
                }
              />
            </div>
          ) : (
            jobs.map((job) => {
              const expired = new Date(job.deadline).getTime() < now;
              const stat = funnelByJobId.get(job.id);
              const accepting = job.isOpen && !expired;
              return (
                <article key={job.id} className="job-row">
                  <div className="job-row-head">
                    <div>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <h3 className="job-row-title">{job.title}</h3>
                        <span className="tag">{job.companyName}</span>
                        <span className="tag">{job.type}</span>
                        {accepting && <span className="tag ok">Accepting</span>}
                        {job.isOpen && expired && <span className="tag">Marked open</span>}
                        {!job.isOpen && <span className="tag warn">Closed</span>}
                        {expired && <span className="tag warn">Deadline passed</span>}
                      </div>
                      <p className="muted mono" style={{ margin: '4px 0 0', fontSize: '0.82rem' }}>
                        Closes {new Date(job.deadline).toLocaleString()}
                      </p>
                    </div>

                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn secondary sm"
                        onClick={() => setDetailsTarget(job)}
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        className="btn secondary sm"
                        onClick={() => setEditTarget(job)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn secondary sm"
                        onClick={() => openDeadlineModal(job)}
                      >
                        Update deadline
                      </button>
                      <button
                        type="button"
                        className="btn secondary sm"
                        onClick={() => {
                          setToggleError(null);
                          setToggleTarget(job);
                        }}
                      >
                        {job.isOpen ? 'Close' : 'Reopen'}
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          setApplicantsPage(1);
                          setApplicantsStatus('');
                          setApplicantsJob(job);
                        }}
                      >
                        Applicants ({stat?.applied ?? 0})
                      </button>
                    </div>
                  </div>

                  {job.description && (
                    <p style={{ margin: '8px 0 0', fontSize: '0.92rem' }}>{job.description}</p>
                  )}

                  {((job.profiles && job.profiles.length > 0) || (job.rounds && job.rounds.length > 0) || job.hasJd) && (
                    <div className="job-row-meta mono">
                      {job.profiles && job.profiles.length > 0 && (
                        <span>
                          Profiles ({job.profiles.length}):{' '}
                          {job.profiles
                            .map((p) => `${p.title} (${p.compensation !== null ? p.compensation : 'Undisclosed'})`)
                            .join(' | ')}
                        </span>
                      )}
                      {job.rounds && job.rounds.length > 0 && <span>Rounds: {job.rounds.length}</span>}
                      {job.hasJd && <span>JD PDF attached</span>}
                    </div>
                  )}

                  <div className="job-row-meta mono">
                    <span>Min CGPA: {job.minCgpa.toFixed(2)}</span>
                    <span>Max backlogs: {job.maxBacklogs}</span>
                    <span>
                      Branches:{' '}
                      {job.allowedBranches.length ? job.allowedBranches.join(', ') : 'All branches'}
                    </span>
                    {stat && (
                      <>
                        <span>Eligible: {stat.eligible}</span>
                        <span>Applied: {stat.applied}</span>
                        <span>Selected: {stat.selected}</span>
                      </>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>

        <Pagination pagination={pagination} onPageChange={setPage} />
      </section>

      {/* Close / Reopen Confirmation Modal */}
      <Modal
        open={Boolean(toggleTarget)}
        title={toggleTarget?.isOpen ? 'Close opportunity' : 'Reopen opportunity'}
        onClose={() => {
          if (!toggling) setToggleTarget(null);
        }}
      >
        {toggleTarget && (
          <div className="stack">
            {toggleError && (
              <AlertBanner kind="error" message={toggleError} onDismiss={() => setToggleError(null)} />
            )}

            {toggleTarget.isOpen ? (
              <p style={{ margin: 0 }}>
                Close <strong>{toggleTarget.title}</strong> ({toggleTarget.companyName})? Students
                will no longer see it in open listings or submit new applications until reopened.
              </p>
            ) : (
              <>
                <p style={{ margin: 0 }}>
                  Reopen <strong>{toggleTarget.title}</strong> ({toggleTarget.companyName})?
                </p>
                {new Date(toggleTarget.deadline).getTime() < Date.now() && (
                  <AlertBanner
                    kind="error"
                    message="This opportunity's application deadline has already passed. Reopening marks it open without extending the deadline; students still cannot apply unless you also use Update deadline."
                  />
                )}
              </>
            )}

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setToggleTarget(null)}
                disabled={toggling}
              >
                Cancel
              </button>
              <button type="button" className="btn" onClick={handleConfirmToggle} disabled={toggling}>
                {toggling
                  ? 'Saving...'
                  : toggleTarget.isOpen
                    ? 'Confirm close'
                    : 'Confirm reopen'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Update Deadline Modal */}
      <Modal
        open={Boolean(deadlineTarget)}
        title="Update application deadline"
        onClose={() => {
          if (!savingDeadline) setDeadlineTarget(null);
        }}
      >
        {deadlineTarget && (
          <form className="stack" onSubmit={handleDeadlineSubmit} noValidate>
            {deadlineError && (
              <AlertBanner
                kind="error"
                message={deadlineError}
                onDismiss={() => setDeadlineError(null)}
              />
            )}

            <p className="muted" style={{ margin: 0 }}>
              <strong>{deadlineTarget.title}</strong> ({deadlineTarget.companyName})
              <br />
              <span className="mono" style={{ fontSize: '0.82rem' }}>
                Current: {formatDeadlineSummary(deadlineTarget.deadline)}
              </span>
            </p>

            <label>
              New deadline (local time)
              <input
                type="datetime-local"
                value={deadlineInput}
                onChange={(e) => setDeadlineInput(e.target.value)}
                disabled={savingDeadline}
                required
              />
            </label>

            {parsedPreviewIso && (
              <p className="muted mono" style={{ margin: 0, fontSize: '0.82rem' }}>
                Will save as: {formatDeadlineSummary(parsedPreviewIso)}
              </p>
            )}

            {!deadlineTarget.isOpen && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, flexDirection: 'row' }}>
                <input
                  type="checkbox"
                  checked={alsoReopen}
                  onChange={(e) => setAlsoReopen(e.target.checked)}
                  disabled={savingDeadline}
                  style={{ width: 'auto', margin: 0 }}
                />
                <span>Also reopen this opportunity so students can apply</span>
              </label>
            )}

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setDeadlineTarget(null)}
                disabled={savingDeadline}
              >
                Cancel
              </button>
              <button type="submit" className="btn" disabled={savingDeadline}>
                {savingDeadline ? 'Saving...' : 'Save deadline'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Role Applicants & Authoritative Snapshot Modal */}
      <Modal
        open={Boolean(applicantsJob)}
        size="lg"
        title={
          applicantsJob
            ? `Applicants — ${applicantsJob.title} (${applicantsJob.companyName})`
            : 'Applicants'
        }
        onClose={() => setApplicantsJob(null)}
      >
        {applicantsJob && (
          <div className="stack">
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <label style={{ minWidth: 180 }}>
                Filter by status
                <select
                  value={applicantsStatus}
                  onChange={(e) => {
                    setApplicantsStatus(e.target.value as ApplicationStatus | '');
                    setApplicantsPage(1);
                  }}
                >
                  <option value="">All statuses</option>
                  <option value="applied">applied</option>
                  <option value="shortlisted">shortlisted</option>
                  <option value="interview">interview</option>
                  <option value="selected">selected</option>
                  <option value="rejected">rejected</option>
                  <option value="withdrawn">withdrawn</option>
                </select>
              </label>
              {applicantsMeta && <span className="muted mono">{applicantsMeta.total} applicants</span>}
            </div>

            {applicantsError && (
              <AlertBanner
                kind="error"
                message={applicantsError}
                onDismiss={() => setApplicantsError(null)}
              />
            )}

            <div className="table-wrap">
              {applicantsLoading ? (
                <TableSkeleton rows={3} />
              ) : applicants.length === 0 ? (
                <EmptyState
                  title="No applicants found"
                  description="No applications match this role and status filter."
                />
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Candidate</th>
                      <th>Branch</th>
                      <th className="num">CGPA</th>
                      <th>Preferences</th>
                      <th>Status</th>
                      <th>Resume Snapshot</th>
                      <th>History</th>
                    </tr>
                  </thead>
                  <tbody>
                    {applicants.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <strong>{a.name}</strong>
                          <div className="muted" style={{ fontSize: '0.82rem' }}>
                            {a.email}
                          </div>
                        </td>
                        <td className="mono">{a.branch}</td>
                        <td className="num">{a.cgpa.toFixed(2)}</td>
                        <td>
                          {a.firstPreferenceTitle ? (
                            <div style={{ fontSize: '0.82rem' }}>
                              <div>1st: {a.firstPreferenceTitle}</div>
                              {a.secondPreferenceTitle && (
                                <div className="muted">2nd: {a.secondPreferenceTitle}</div>
                              )}
                            </div>
                          ) : (
                            <span className="muted">Direct</span>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                        <td>
                          {a.hasResume ? (
                            <button
                              type="button"
                              className="btn secondary sm"
                              disabled={resumeBusyId === a.id}
                              onClick={() => handleApplicantSnapshot(a)}
                            >
                              {resumeBusyId === a.id ? 'Opening...' : 'Submitted PDF'}
                            </button>
                          ) : (
                            <span className="muted">No resume</span>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn secondary sm"
                            onClick={() => setHistoryTarget(a)}
                          >
                            History
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <Pagination pagination={applicantsMeta} onPageChange={setApplicantsPage} />
          </div>
        )}
      </Modal>

      <ApplicationHistoryModal
        applicationId={historyTarget?.id ?? null}
        subtitle={
          historyTarget && applicantsJob
            ? `${historyTarget.name} — ${applicantsJob.title} (${applicantsJob.companyName})`
            : undefined
        }
        onClose={() => setHistoryTarget(null)}
      />

      <DriveDetailsModal job={detailsTarget} onClose={() => setDetailsTarget(null)} />

      <RecruiterRoleFormModal
        open={Boolean(editTarget)}
        job={editTarget}
        allowDeadlineEdit={true}
        onClose={() => setEditTarget(null)}
        onSaved={(msg) => onMutated(msg)}
      />
    </>
  );
}
