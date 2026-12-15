'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AlertBanner, Modal } from '@/components/ui';
import {
  ApiError,
  adminApplyOnBehalf,
  listAdminStudents,
  listJobs,
} from '@/lib/api';
import type { AdminStudentRow, JobSummary, PaginationMeta } from '@/types/domain';

interface AdminApplyOnBehalfModalProps {
  open: boolean;
  initialStudent?: AdminStudentRow | null;
  onClose: () => void;
  onCreated: (summary: string) => void;
}

const PICKER_LIMIT = 20;

export function AdminApplyOnBehalfModal({
  open,
  initialStudent = null,
  onClose,
  onCreated,
}: AdminApplyOnBehalfModalProps) {
  // Opportunity searchable & paginated selector state
  const [jobSearchInput, setJobSearchInput] = useState('');
  const [jobSearch, setJobSearch] = useState('');
  const [jobPage, setJobPage] = useState(1);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [jobsMeta, setJobsMeta] = useState<PaginationMeta | null>(null);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [selectedJob, setSelectedJob] = useState<JobSummary | null>(null);

  // Student searchable & paginated selector state
  const [studentSearchInput, setStudentSearchInput] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentPage, setStudentPage] = useState(1);
  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [studentsMeta, setStudentsMeta] = useState<PaginationMeta | null>(null);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<AdminStudentRow | null>(null);

  // Role preferences (when selected opportunity requires them)
  const [firstPrefId, setFirstPrefId] = useState('');
  const [secondPrefId, setSecondPrefId] = useState('');

  // Audit note & form state
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset state whenever modal opens
  useEffect(() => {
    if (!open) return;
    setJobSearchInput('');
    setJobSearch('');
    setJobPage(1);
    setSelectedJob(null);
    setStudentSearchInput(initialStudent ? initialStudent.email : '');
    setStudentSearch(initialStudent ? initialStudent.email : '');
    setStudentPage(1);
    setSelectedStudent(initialStudent ?? null);
    setFirstPrefId('');
    setSecondPrefId('');
    setNote('');
    setError(null);
  }, [open, initialStudent]);

  // Sync default role preference selections when selectedJob changes
  useEffect(() => {
    if (!selectedJob || !selectedJob.preferenceMode || selectedJob.preferenceMode === 'none') {
      setFirstPrefId('');
      setSecondPrefId('');
      return;
    }
    const profs = selectedJob.profiles ?? [];
    setFirstPrefId(profs[0]?.id ?? '');
    setSecondPrefId(selectedJob.preferenceMode === 'ranked_two' ? (profs[1]?.id ?? '') : '');
  }, [selectedJob]);

  // Debounce searches (only reset page when search text actually changes)
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const next = jobSearchInput.trim();
      setJobSearch((prev) => {
        if (prev !== next) setJobPage(1);
        return next;
      });
    }, 250);
    return () => clearTimeout(t);
  }, [open, jobSearchInput]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const next = studentSearchInput.trim();
      setStudentSearch((prev) => {
        if (prev !== next) setStudentPage(1);
        return next;
      });
    }, 250);
    return () => clearTimeout(t);
  }, [open, studentSearchInput]);

  // Load paginated opportunities
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoadingJobs(true);
    listJobs(
      { search: jobSearch || undefined, page: jobPage, limit: PICKER_LIMIT, sort: 'created_desc' },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setJobs(res.data);
        setJobsMeta(res.pagination);
        setSelectedJob((prev) => prev ?? res.data[0] ?? null);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e instanceof ApiError ? e.message : 'Unable to load opportunities');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingJobs(false);
      });
    return () => controller.abort();
  }, [open, jobSearch, jobPage]);

  // Load paginated students
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoadingStudents(true);
    listAdminStudents(
      { search: studentSearch || undefined, page: studentPage, limit: PICKER_LIMIT },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setStudents(res.data);
        setStudentsMeta(res.pagination);
        setSelectedStudent((prev) => prev ?? res.data[0] ?? null);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e instanceof ApiError ? e.message : 'Unable to load students');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingStudents(false);
      });
    return () => controller.abort();
  }, [open, studentSearch, studentPage]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedJob) {
      setError('Select an opportunity.');
      return;
    }
    if (!selectedStudent) {
      setError('Select a student.');
      return;
    }
    const trimmedNote = note.trim();
    if (trimmedNote.length < 3) {
      setError('An audit reason of at least 3 characters is required.');
      return;
    }

    const prefMode = selectedJob.preferenceMode ?? 'none';
    if (prefMode === 'single' && !firstPrefId) {
      setError('Select a preferred role profile for this multi-profile drive.');
      return;
    }
    if (prefMode === 'ranked_two') {
      if (!firstPrefId || !secondPrefId) {
        setError('Select both first and second role preferences for this drive.');
        return;
      }
      if (firstPrefId === secondPrefId) {
        setError('First and second role preferences must be different.');
        return;
      }
    }

    setSubmitting(true);
    try {
      await adminApplyOnBehalf({
        jobId: selectedJob.id,
        studentId: selectedStudent.id,
        note: trimmedNote,
        ...(prefMode === 'single' ? { firstPreferenceProfileId: firstPrefId } : {}),
        ...(prefMode === 'ranked_two'
          ? { firstPreferenceProfileId: firstPrefId, secondPreferenceProfileId: secondPrefId }
          : {}),
      });
      onCreated(`Added ${selectedStudent.name} to ${selectedJob.title} (${selectedJob.companyName}) via override.`);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add student to opportunity');
    } finally {
      setSubmitting(false);
    }
  };

  // Ensure the currently selected option remains visible even if browsing another page
  const jobOptions =
    selectedJob && !jobs.some((j) => j.id === selectedJob.id) ? [selectedJob, ...jobs] : jobs;
  const studentOptions =
    selectedStudent && !students.some((s) => s.id === selectedStudent.id)
      ? [selectedStudent, ...students]
      : students;

  return (
    <Modal
      open={open}
      size="lg"
      title="Add student to opportunity (Administrative override)"
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      <form className="stack" onSubmit={handleSubmit} noValidate>
        {error && <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />}

        <div className="alert alert-info" role="note">
          <span>
            <strong>Override scope:</strong> Submitting an application on behalf of a student bypasses{' '}
            <strong>eligibility rules</strong> (CGPA, backlogs, allowed branches),{' '}
            <strong>application deadlines</strong>, and <strong>closed availability status</strong>. The
            student&apos;s current profile resume is snapshotted if uploaded (otherwise recorded with no resume),
            and this action is permanently logged in the audit trail.
          </span>
        </div>

        <div className="form-section">
          <p className="form-section-title">1. Select opportunity</p>
          <div className="stack" style={{ gap: 10 }}>
            <label>
              Search opportunities
              <input
                type="search"
                value={jobSearchInput}
                onChange={(e) => setJobSearchInput(e.target.value)}
                placeholder="Filter by role title or company..."
                disabled={submitting}
              />
            </label>
            <label htmlFor="override-job-select">Opportunity</label>
            <select
              id="override-job-select"
              value={selectedJob?.id ?? ''}
              onChange={(e) => {
                const found = jobOptions.find((j) => j.id === e.target.value) ?? null;
                setSelectedJob(found);
              }}
              disabled={submitting || (loadingJobs && jobOptions.length === 0)}
              required
            >
              {jobOptions.length === 0 ? (
                <option value="">{loadingJobs ? 'Loading opportunities...' : 'No matching opportunities'}</option>
              ) : (
                jobOptions.map((j) => {
                  const expired = new Date(j.deadline).getTime() < Date.now();
                  const stateTag = !j.isOpen ? 'Closed' : expired ? 'Deadline passed' : 'Open';
                  return (
                    <option key={j.id} value={j.id}>
                      {j.title} ({j.companyName}) — {stateTag}
                    </option>
                  );
                })
              )}
            </select>
            {jobsMeta && (
              <div className="row-between" style={{ fontSize: '0.82rem' }}>
                <span className="muted mono">
                  Showing page {jobsMeta.page} of {Math.max(1, jobsMeta.totalPages)} ({jobsMeta.total}{' '}
                  matching)
                </span>
                {jobsMeta.totalPages > 1 && (
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={loadingJobs || jobPage <= 1}
                      onClick={() => setJobPage((p) => Math.max(1, p - 1))}
                    >
                      Prev roles
                    </button>
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={loadingJobs || jobPage >= jobsMeta.totalPages}
                      onClick={() => setJobPage((p) => p + 1)}
                    >
                      Next roles
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="form-section">
          <p className="form-section-title">2. Select student</p>
          <div className="stack" style={{ gap: 10 }}>
            <label>
              Search students
              <input
                type="search"
                value={studentSearchInput}
                onChange={(e) => setStudentSearchInput(e.target.value)}
                placeholder="Filter by student name or email..."
                disabled={submitting}
              />
            </label>
            <label htmlFor="override-student-select">Student</label>
            <select
              id="override-student-select"
              value={selectedStudent?.id ?? ''}
              onChange={(e) => {
                const found = studentOptions.find((s) => s.id === e.target.value) ?? null;
                setSelectedStudent(found);
              }}
              disabled={submitting || (loadingStudents && studentOptions.length === 0)}
              required
            >
              {studentOptions.length === 0 ? (
                <option value="">{loadingStudents ? 'Loading students...' : 'No matching students'}</option>
              ) : (
                studentOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.branch}, CGPA {s.cgpa.toFixed(2)}, {s.email})
                  </option>
                ))
              )}
            </select>
            {studentsMeta && (
              <div className="row-between" style={{ fontSize: '0.82rem' }}>
                <span className="muted mono">
                  Showing page {studentsMeta.page} of {Math.max(1, studentsMeta.totalPages)} (
                  {studentsMeta.total} matching)
                </span>
                {studentsMeta.totalPages > 1 && (
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={loadingStudents || studentPage <= 1}
                      onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                    >
                      Prev students
                    </button>
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={loadingStudents || studentPage >= studentsMeta.totalPages}
                      onClick={() => setStudentPage((p) => p + 1)}
                    >
                      Next students
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {selectedJob &&
          (selectedJob.preferenceMode === 'single' || selectedJob.preferenceMode === 'ranked_two') && (
            <div className="form-section">
              <p className="form-section-title">Role preferences (required for this drive)</p>
              <div className="stack" style={{ gap: 10 }}>
                <label htmlFor="override-pref-first">
                  {selectedJob.preferenceMode === 'ranked_two'
                    ? 'First role preference'
                    : 'Preferred role profile'}
                </label>
                <select
                  id="override-pref-first"
                  value={firstPrefId}
                  onChange={(e) => setFirstPrefId(e.target.value)}
                  disabled={submitting}
                  required
                >
                  <option value="">Select profile...</option>
                  {(selectedJob.profiles ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.compensation !== null ? p.compensation : 'Undisclosed'})
                    </option>
                  ))}
                </select>

                {selectedJob.preferenceMode === 'ranked_two' && (
                  <>
                    <label htmlFor="override-pref-second">Second role preference</label>
                    <select
                      id="override-pref-second"
                      value={secondPrefId}
                      onChange={(e) => setSecondPrefId(e.target.value)}
                      disabled={submitting}
                      required
                    >
                      <option value="">Select second profile...</option>
                      {(selectedJob.profiles ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.compensation !== null ? p.compensation : 'Undisclosed'})
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
            </div>
          )}

        <div className="form-section">
          <p className="form-section-title">3. Mandatory audit reason</p>
          <label>
            Audit reason (at least 3 characters)
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., Dean approval for late application / approved branch exception"
              disabled={submitting}
              required
            />
          </label>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={submitting}>
            {submitting ? 'Submitting override...' : 'Submit application override'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
