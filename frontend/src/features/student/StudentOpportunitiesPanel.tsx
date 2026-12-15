'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertBanner,
  EmptyState,
  FilterBar,
  Pagination,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui';
import { ApiError, applyToJob, listStudentJobs } from '@/lib/api';
import { DriveDetailsModal } from '@/features/drives/DriveDetailsModal';
import { StudentApplyPreferencesModal } from './StudentApplyPreferencesModal';
import type {
  JobType,
  JobsQuery,
  PaginationMeta,
  RolePreferencePayload,
  StudentJob,
} from '@/types/domain';

interface StudentOpportunitiesPanelProps {
  hasResume: boolean;
  refreshKey: number;
  onApplied: (jobTitle: string) => Promise<void> | void;
  onGoToProfile: () => void;
}

const PAGE_LIMIT = 10;

export function StudentOpportunitiesPanel({
  hasResume,
  refreshKey,
  onApplied,
  onGoToProfile,
}: StudentOpportunitiesPanelProps) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<JobType | ''>('');
  const [sort, setSort] = useState<NonNullable<JobsQuery['sort']>>('deadline_asc');
  const [page, setPage] = useState(1);

  const [jobs, setJobs] = useState<StudentJob[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openCriteriaId, setOpenCriteriaId] = useState<string | null>(null);
  const [applyingJobId, setApplyingJobId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [detailsTarget, setDetailsTarget] = useState<StudentJob | null>(null);
  const [preferenceTarget, setPreferenceTarget] = useState<StudentJob | null>(null);

  const reqSeqRef = useRef(0);

  // Debounce search input to prevent firing requests on every keystroke.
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
        const res = await listStudentJobs(
          {
            page,
            limit: PAGE_LIMIT,
            search: debouncedSearch || undefined,
            type: typeFilter || undefined,
            sort,
          },
          signal
        );
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setJobs(res.data);
        setMeta(res.pagination);
      } catch (err) {
        if (seq !== reqSeqRef.current || signal?.aborted) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load opportunities.');
      } finally {
        if (seq === reqSeqRef.current && !signal?.aborted) setLoading(false);
      }
    },
    [page, debouncedSearch, typeFilter, sort]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchJobs(controller.signal);
    return () => controller.abort();
  }, [fetchJobs, refreshKey]);

  const hasActiveFilters = Boolean(searchInput.trim() || typeFilter || sort !== 'deadline_asc');

  function resetFilters() {
    setSearchInput('');
    setDebouncedSearch('');
    setTypeFilter('');
    setSort('deadline_asc');
    setPage(1);
  }

  async function submitApplication(job: StudentJob, prefs?: RolePreferencePayload) {
    if (applyingJobId) return;
    setActionError('');
    setApplyingJobId(job.id);
    try {
      await (prefs ? applyToJob(job.id, prefs) : applyToJob(job.id));
      setPreferenceTarget(null);
      await onApplied(job.title);
      await fetchJobs();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to submit application.';
      setActionError(msg);
      if (prefs) throw new Error(msg);
    } finally {
      setApplyingJobId(null);
    }
  }

  function handleApplyClick(job: StudentJob) {
    if (job.preferenceMode === 'single' || job.preferenceMode === 'ranked_two') {
      setPreferenceTarget(job);
      return;
    }
    void submitApplication(job);
  }

  return (
    <section className="panel" aria-labelledby="student-opportunities-heading">
      <div className="panel-header">
        <h2 id="student-opportunities-heading" className="panel-title">
          Open Opportunities
        </h2>
        <span className="muted mono">
          {meta ? `${meta.total} matching` : loading ? 'Loading...' : `${jobs.length} matching`}
        </span>
      </div>

      <FilterBar
        search={{
          label: 'Search roles or companies',
          placeholder: 'Software Engineer, Acme...',
          value: searchInput,
          onChange: (val) => setSearchInput(val),
        }}
        selects={[
          {
            id: 'role-type',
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
            id: 'role-sort',
            label: 'Sort by',
            value: sort,
            options: [
              { value: 'deadline_asc', label: 'Closing soonest' },
              { value: 'deadline_desc', label: 'Closing latest' },
              { value: 'created_desc', label: 'Newest posted' },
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
          title={hasActiveFilters ? 'No matching opportunities' : 'No open opportunities right now'}
          description={
            hasActiveFilters
              ? 'Try clearing your search or changing the role type filter.'
              : 'New placement and internship roles will appear here once published.'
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
        <div className="panel-body-flush">
          {jobs.map((job) => {
            const currentStatus = job.applicationStatus ?? (job.hasApplied ? 'applied' : null);
            const isApplying = applyingJobId === job.id;
            const branchesLabel =
              job.allowedBranches.length === 0 ? 'All branches' : job.allowedBranches.join(', ');

            return (
              <article className="job-row" key={job.id}>
                {/* Header & primary action area */}
                <div className="row-between">
                  <div>
                    <div className="row">
                      <span className="job-title">{job.title}</span>
                      <span className="role-chip">{job.type}</span>
                    </div>
                    <div className="muted" style={{ marginTop: 2 }}>
                      {job.companyName} / Closes{' '}
                      <span className="mono">{new Date(job.deadline).toLocaleString()}</span>
                    </div>
                  </div>

                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => setDetailsTarget(job)}
                    >
                      View details
                    </button>
                    {currentStatus ? (
                      <StatusBadge status={currentStatus} />
                    ) : job.deadlinePassed ? (
                      <span className="tag-fail">Deadline passed</span>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        disabled={Boolean(applyingJobId) || !job.eligibility?.eligible}
                        onClick={() => handleApplyClick(job)}
                      >
                        {isApplying ? 'Applying...' : 'Apply'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Role description & drive summary */}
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
                    {job.hasJd && <span>JD PDF</span>}
                  </div>
                )}

                <div className="criteria-summary">
                  <span>Min CGPA: {job.minCgpa.toFixed(2)}</span>
                  <span>Max backlogs: {job.maxBacklogs}</span>
                  <span>Branches: {branchesLabel}</span>
                </div>

                {/* Eligibility verdict & expandable criteria breakdown */}
                {job.eligibility && (
                  <div>
                    <div className="row">
                      <span className={job.eligibility.eligible ? 'tag-pass' : 'tag-fail'}>
                        {job.eligibility.eligible ? 'Eligible' : 'Ineligible'}
                      </span>
                      <button
                        type="button"
                        className="btn-link"
                        aria-expanded={openCriteriaId === job.id}
                        onClick={() => setOpenCriteriaId(openCriteriaId === job.id ? null : job.id)}
                      >
                        {openCriteriaId === job.id ? 'Hide criteria' : 'Inspect criteria'}
                      </button>
                      {job.eligibility.eligible && !currentStatus && !job.deadlinePassed && !hasResume && (
                        <button type="button" className="btn-link" onClick={onGoToProfile}>
                          Upload resume to apply
                        </button>
                      )}
                    </div>

                    {!job.eligibility.eligible && openCriteriaId !== job.id && (
                      <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                        {job.eligibility.summary}
                      </p>
                    )}

                    {openCriteriaId === job.id && (
                      <ul className="criteria-list">
                        {job.eligibility.criteria.map((c) => (
                          <li key={c.criterion} className="criteria-item">
                            <span className={c.passed ? 'tag-pass' : 'tag-fail'}>
                              {c.passed ? 'Pass' : 'Fail'}
                            </span>
                            <span>{c.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Pagination pagination={meta} onPageChange={setPage} />

      <DriveDetailsModal job={detailsTarget} onClose={() => setDetailsTarget(null)} />

      <StudentApplyPreferencesModal
        job={preferenceTarget}
        submitting={Boolean(applyingJobId)}
        onClose={() => setPreferenceTarget(null)}
        onConfirm={submitApplication}
      />
    </section>
  );
}
