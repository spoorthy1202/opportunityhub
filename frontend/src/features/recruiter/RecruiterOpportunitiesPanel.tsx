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
import { ApiError, listJobs, patchJob } from '@/lib/api';
import { DriveDetailsModal } from '@/features/drives/DriveDetailsModal';
import { RecruiterRoleFormModal } from './RecruiterRoleFormModal';
import type { JobFunnelStat, JobSummary, JobType, JobsQuery, PaginationMeta } from '@/types/domain';

interface RecruiterOpportunitiesPanelProps {
  funnelByJobId: Record<string, JobFunnelStat>;
  refreshKey: number;
  onSelectApplicants: (jobId: string) => void;
  onStatusToggled: (message: string) => Promise<void> | void;
  onOpenCreate: () => void;
}

const PAGE_LIMIT = 10;

export function RecruiterOpportunitiesPanel({
  funnelByJobId,
  refreshKey,
  onSelectApplicants,
  onStatusToggled,
  onOpenCreate,
}: RecruiterOpportunitiesPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<JobType | ''>('');
  const [statusFilter, setStatusFilter] = useState<'open' | 'closed' | ''>('');
  const [sort, setSort] = useState<NonNullable<JobsQuery['sort']>>('created_desc');
  const [page, setPage] = useState(1);

  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const [toggleTarget, setToggleTarget] = useState<JobSummary | null>(null);
  const [toggling, setToggling] = useState(false);
  const [detailsTarget, setDetailsTarget] = useState<JobSummary | null>(null);
  const [editTarget, setEditTarget] = useState<JobSummary | null>(null);

  const reqSeqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchJobs = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError('');
      try {
        const res = await listJobs(
          {
            page,
            limit: PAGE_LIMIT,
            search: debouncedSearch || undefined,
            type: typeFilter || undefined,
            status: statusFilter || undefined,
            sort,
          },
          signal
        );
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setJobs(res.data);
        setMeta(res.pagination);
      } catch (err) {
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load company opportunities.');
      } finally {
        if (seq === reqSeqRef.current && !signal?.aborted) setLoading(false);
      }
    },
    [page, debouncedSearch, typeFilter, statusFilter, sort]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchJobs(controller.signal);
    return () => controller.abort();
  }, [fetchJobs, refreshKey]);

  const hasActiveFilters = Boolean(
    searchInput.trim() || typeFilter || statusFilter || sort !== 'created_desc'
  );

  function resetFilters() {
    setSearchInput('');
    setDebouncedSearch('');
    setTypeFilter('');
    setStatusFilter('');
    setSort('created_desc');
    setPage(1);
  }

  async function confirmToggleOpen() {
    if (!toggleTarget || toggling) return;
    setActionError('');
    setToggling(true);
    const target = toggleTarget;
    const nextOpen = !target.isOpen;
    try {
      await patchJob(target.id, { isOpen: nextOpen });
      setToggleTarget(null);
      await onStatusToggled(
        nextOpen ? `Reopened ${target.title}.` : `Closed ${target.title}.`
      );
      await fetchJobs();
    } catch (err) {
      setToggleTarget(null);
      setActionError(err instanceof ApiError ? err.message : 'Unable to update opportunity status.');
    } finally {
      setToggling(false);
    }
  }

  const targetExpired = toggleTarget ? new Date(toggleTarget.deadline) < new Date() : false;

  return (
    <>
      <section className="panel" aria-labelledby="recruiter-opportunities-heading">
        <div className="panel-header">
          <h2 id="recruiter-opportunities-heading" className="panel-title">
            Company Opportunities
          </h2>
          <span className="muted mono">
            {meta ? `${meta.total} matching` : loading ? 'Loading...' : `${jobs.length} matching`}
          </span>
        </div>

        <FilterBar
          search={{
            label: 'Search roles',
            placeholder: 'Role title...',
            value: searchInput,
            onChange: (val) => setSearchInput(val),
          }}
          selects={[
            {
              id: 'recruiter-type-filter',
              label: 'Role type',
              value: typeFilter,
              options: [
                { value: '', label: 'All types' },
                { value: 'placement', label: 'Placement' },
                { value: 'internship', label: 'Internship' },
              ],
              onChange: (val) => {
                setTypeFilter(val as JobType | '');
                setPage(1);
              },
            },
            {
              id: 'recruiter-status-filter',
              label: 'Availability',
              value: statusFilter,
              options: [
                { value: '', label: 'Open & closed' },
                { value: 'open', label: 'Open only' },
                { value: 'closed', label: 'Closed only' },
              ],
              onChange: (val) => {
                setStatusFilter(val as 'open' | 'closed' | '');
                setPage(1);
              },
            },
            {
              id: 'recruiter-sort',
              label: 'Sort by',
              value: sort,
              options: [
                { value: 'created_desc', label: 'Newest posted' },
                { value: 'deadline_asc', label: 'Closing soonest' },
                { value: 'deadline_desc', label: 'Closing latest' },
              ],
              onChange: (val) => {
                setSort(val as NonNullable<JobsQuery['sort']>);
                setPage(1);
              },
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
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
              <button type="button" className="btn secondary sm" onClick={() => fetchJobs()}>
                Retry
              </button>
            </div>
          </div>
        ) : loading ? (
          <TableSkeleton rows={4} />
        ) : jobs.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? 'No matching opportunities' : 'No opportunities published yet'}
            description={
              hasActiveFilters
                ? 'Try clearing your search or status filter.'
                : 'Publish your first placement or internship opportunity to start receiving applications.'
            }
            action={
              hasActiveFilters ? (
                <button type="button" className="btn secondary sm" onClick={resetFilters}>
                  Reset filters
                </button>
              ) : (
                <button type="button" className="btn sm" onClick={onOpenCreate}>
                  Post opportunity
                </button>
              )
            }
          />
        ) : (
          <div className="panel-body-flush">
            {jobs.map((job) => {
              const stat = funnelByJobId[job.id];
              const deadlinePassed = new Date(job.deadline) < new Date();
              const branchesLabel =
                job.allowedBranches.length === 0 ? 'All branches' : job.allowedBranches.join(', ');

              return (
                <article className="job-row" key={job.id}>
                  <div className="row-between">
                    <div>
                      <div className="row">
                        <span className="job-title">{job.title}</span>
                        <span className="role-chip">{job.type}</span>
                        <span className={job.isOpen ? 'tag-pass' : 'tag-fail'}>
                          {job.isOpen ? 'Open' : 'Closed'}
                        </span>
                        {deadlinePassed && <span className="tag-fail">Deadline passed</span>}
                      </div>
                      <div className="muted" style={{ marginTop: 2 }}>
                        Closes <span className="mono">{new Date(job.deadline).toLocaleString()}</span>
                      </div>
                    </div>

                    <div className="row">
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
                        onClick={() => setToggleTarget(job)}
                      >
                        {job.isOpen ? 'Close' : 'Reopen'}
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => onSelectApplicants(job.id)}
                      >
                        Applicants{stat ? ` (${stat.applied})` : ''}
                      </button>
                    </div>
                  </div>

                  {job.description && (
                    <p className="muted" style={{ margin: 0 }}>
                      {job.description}
                    </p>
                  )}

                  {((job.profiles && job.profiles.length > 0) || (job.rounds && job.rounds.length > 0) || job.hasJd) && (
                    <div className="criteria-summary">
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

                  <div className="criteria-summary">
                    <span>Min CGPA: {job.minCgpa.toFixed(2)}</span>
                    <span>Max backlogs: {job.maxBacklogs}</span>
                    <span>Branches: {branchesLabel}</span>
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
            })}
          </div>
        )}

        <Pagination pagination={meta} onPageChange={setPage} />
      </section>

      <Modal
        open={Boolean(toggleTarget)}
        title={toggleTarget?.isOpen ? 'Close opportunity' : 'Reopen opportunity'}
        onClose={() => {
          if (!toggling) setToggleTarget(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn secondary"
              disabled={toggling}
              onClick={() => setToggleTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className={toggleTarget?.isOpen ? 'btn danger' : 'btn'}
              disabled={toggling}
              onClick={confirmToggleOpen}
            >
              {toggling
                ? 'Updating...'
                : toggleTarget?.isOpen
                  ? 'Confirm close'
                  : 'Confirm reopen'}
            </button>
          </>
        }
      >
        {toggleTarget && (
          <div className="stack" style={{ gap: 10 }}>
            <p style={{ margin: 0 }}>
              {toggleTarget.isOpen ? (
                <>
                  Close <strong>{toggleTarget.title}</strong> to stop accepting new student
                  applications? Existing applications remain accessible for review.
                </>
              ) : (
                <>
                  Reopen <strong>{toggleTarget.title}</strong> so eligible students can see this
                  opportunity in their catalog?
                </>
              )}
            </p>
            {!toggleTarget.isOpen && targetExpired && (
              <AlertBanner
                kind="info"
                message="This opportunity's application deadline has already passed. Reopening does not extend the deadline; only a placement administrator can extend deadlines."
              />
            )}
          </div>
        )}
      </Modal>

      <DriveDetailsModal job={detailsTarget} onClose={() => setDetailsTarget(null)} />

      <RecruiterRoleFormModal
        open={Boolean(editTarget)}
        job={editTarget}
        allowDeadlineEdit={false}
        onClose={() => setEditTarget(null)}
        onSaved={async (msg) => {
          await onStatusToggled(msg);
          await fetchJobs();
        }}
      />
    </>
  );
}
