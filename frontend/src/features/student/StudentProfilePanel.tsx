'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AlertBanner, EmptyState, Modal, TableSkeleton } from '@/components/ui';
import {
  ApiError,
  MAX_PDF_BYTES,
  MAX_UPLOAD_MB,
  getApiErrorMessage,
  listMyCgpaRequests,
  openCgpaSupportingDoc,
  openResume,
  updateStudentProfile,
  uploadResume,
  withdrawCgpaRequest,
} from '@/lib/api';
import type { CgpaRequestStatus, StudentCgpaRequest, StudentProfile } from '@/types/domain';
import { StudentCgpaRequestModal } from './StudentCgpaRequestModal';

interface StudentProfilePanelProps {
  studentId: string;
  profile: StudentProfile;
  refreshKey?: number;
  onProfileUpdated: (message: string) => Promise<void> | void;
}

interface ProfileErrors {
  branch?: string;
  backlogs?: string;
}

function validateProfile(values: { branch: string; backlogs: string }): ProfileErrors {
  const errs: ProfileErrors = {};
  if (values.branch.trim().length < 1) {
    errs.branch = 'Enter your academic branch.';
  }
  const parsedBacklogs = Number(values.backlogs);
  if (
    values.backlogs.trim() === '' ||
    Number.isNaN(parsedBacklogs) ||
    !Number.isInteger(parsedBacklogs) ||
    parsedBacklogs < 0
  ) {
    errs.backlogs = 'Backlogs must be a whole number (0 or higher).';
  }
  return errs;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function cgpaStatusLabel(status: CgpaRequestStatus): string {
  switch (status) {
    case 'pending':
      return 'CGPA change in progress';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'withdrawn':
      return 'Withdrawn';
  }
}

function cgpaStatusClass(status: CgpaRequestStatus): string {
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

export function StudentProfilePanel({
  studentId,
  profile,
  refreshKey = 0,
  onProfileUpdated,
}: StudentProfilePanelProps) {
  const [branch, setBranch] = useState(profile.branch);
  const [backlogs, setBacklogs] = useState(String(profile.backlogs));
  const [fieldErrors, setFieldErrors] = useState<ProfileErrors>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [openingPreview, setOpeningPreview] = useState(false);

  const [cgpaModalOpen, setCgpaModalOpen] = useState(false);
  const [withdrawConfirmId, setWithdrawConfirmId] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);

  const [requests, setRequests] = useState<StudentCgpaRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [requestsError, setRequestsError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setBranch(profile.branch);
    setBacklogs(String(profile.backlogs));
  }, [profile]);

  const loadRequests = useCallback(async (signal?: AbortSignal) => {
    setLoadingRequests(true);
    setRequestsError('');
    try {
      const res = await listMyCgpaRequests({ page: 1, limit: 20 }, signal);
      if (signal?.aborted) return;
      setRequests(res.data);
    } catch (err) {
      if (signal?.aborted) return;
      setRequestsError(getApiErrorMessage(err, 'Unable to load CGPA change request history.'));
    } finally {
      if (!signal?.aborted) setLoadingRequests(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadRequests(controller.signal);
    return () => controller.abort();
  }, [loadRequests, refreshKey]);

  async function handleSaveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;

    const errs = validateProfile({ branch, backlogs });
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setError('');
    setSaving(true);
    try {
      await updateStudentProfile({
        branch: branch.trim(),
        backlogs: Number(backlogs),
      });
      await onProfileUpdated('Academic profile updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleFileSelect(file: File | undefined) {
    if (!file || uploading) return;
    setError('');

    if (file.type !== 'application/pdf') {
      setError('Resume must be a PDF file.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setError(`Resume file size must be ${MAX_UPLOAD_MB} MB or smaller.`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setUploading(true);
    try {
      const hadResume = Boolean(profile.resumeKey);
      await uploadResume(file);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onProfileUpdated(hadResume ? 'Resume replaced.' : 'Resume uploaded.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to upload resume.');
    } finally {
      setUploading(false);
    }
  }

  async function handlePreviewResume() {
    if (openingPreview) return;
    setError('');
    setOpeningPreview(true);
    try {
      await openResume(studentId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open current resume.');
    } finally {
      setOpeningPreview(false);
    }
  }

  async function handleOpenSupportingDoc(requestId: string) {
    if (openingDocId) return;
    setError('');
    setOpeningDocId(requestId);
    try {
      await openCgpaSupportingDoc(requestId);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to open supporting academic document.'));
    } finally {
      setOpeningDocId(null);
    }
  }

  async function handleConfirmWithdraw() {
    if (!withdrawConfirmId || withdrawing) return;
    setError('');
    setWithdrawing(true);
    try {
      await withdrawCgpaRequest(withdrawConfirmId);
      setWithdrawConfirmId(null);
      await onProfileUpdated('CGPA change request withdrawn.');
      await loadRequests();
    } catch (err) {
      setWithdrawConfirmId(null);
      setError(getApiErrorMessage(err, 'Unable to withdraw CGPA change request.'));
    } finally {
      setWithdrawing(false);
    }
  }

  const pendingReq =
    profile.pendingCgpaRequest ?? requests.find((r) => r.status === 'pending') ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      {error && <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />}

      <section className="panel" aria-labelledby="student-profile-heading">
        <div className="panel-header">
          <div>
            <h2 id="student-profile-heading" className="panel-title">
              Academic Profile
            </h2>
            {(profile.registrationNumber || profile.graduationYear) && (
              <div className="muted mono" style={{ fontSize: '0.82rem', marginTop: 2 }}>
                {profile.registrationNumber ?? ''}
                {profile.registrationNumber && profile.graduationYear ? ' · ' : ''}
                {profile.graduationYear ? `Class of ${profile.graduationYear}` : ''}
              </div>
            )}
          </div>
          <span className="muted">{profile.email}</span>
        </div>
        <div className="panel-body">
          <form onSubmit={handleSaveProfile} noValidate className="form-grid">
            <label>
              Branch
              <input
                name="branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                aria-invalid={Boolean(fieldErrors.branch)}
                aria-describedby={fieldErrors.branch ? 'profile-err-branch' : undefined}
                required
              />
              {fieldErrors.branch && (
                <span id="profile-err-branch" className="field-error">
                  {fieldErrors.branch}
                </span>
              )}
            </label>

            <div>
              <span style={{ display: 'block', fontWeight: 500, marginBottom: 6 }}>
                Verified CGPA
              </span>
              <div
                className="row-between"
                style={{
                  padding: '8px 12px',
                  border: '1px solid var(--border)',
                  background: 'var(--bg-subtle, #f7f5f0)',
                }}
              >
                <strong className="mono" data-testid="verified-cgpa-value">
                  {profile.cgpa.toFixed(2)}
                </strong>
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  Admin-verified
                </span>
              </div>
              <span className="muted" style={{ fontSize: '0.78rem', display: 'block', marginTop: 4 }}>
                CGPA cannot be edited directly. Submit a change request below for approval.
              </span>
            </div>

            <label>
              Backlogs
              <input
                name="backlogs"
                type="number"
                min="0"
                step="1"
                value={backlogs}
                onChange={(e) => setBacklogs(e.target.value)}
                aria-invalid={Boolean(fieldErrors.backlogs)}
                aria-describedby={fieldErrors.backlogs ? 'profile-err-backlogs' : undefined}
                required
              />
              {fieldErrors.backlogs && (
                <span id="profile-err-backlogs" className="field-error">
                  {fieldErrors.backlogs}
                </span>
              )}
            </label>

            <div>
              <button type="submit" className="btn" disabled={saving}>
                {saving ? 'Saving...' : 'Save profile'}
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel" aria-labelledby="student-cgpa-heading">
        <div className="panel-header">
          <div>
            <h2 id="student-cgpa-heading" className="panel-title">
              CGPA Verification & Change Requests
            </h2>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.84rem' }}>
              Request an academic correction or semester CGPA update for placement-cell approval.
            </p>
          </div>
          <button
            type="button"
            className="btn secondary sm"
            disabled={Boolean(pendingReq)}
            onClick={() => setCgpaModalOpen(true)}
            title={
              pendingReq
                ? 'You already have a CGPA change request in progress. Withdraw it first to submit another.'
                : undefined
            }
          >
            Request CGPA Change
          </button>
        </div>

        <div className="panel-body stack" style={{ gap: 16 }}>
          {pendingReq && (
            <div
              role="status"
              aria-label="Pending CGPA change request"
              style={{
                padding: 14,
                border: '1px solid var(--border-strong, #c5bfb2)',
                background: 'var(--bg-subtle, #f7f5f0)',
              }}
              className="stack"
            >
              <div className="row-between">
                <div className="row" style={{ gap: 10 }}>
                  <span className="badge status-interview">CGPA change in progress</span>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>
                    Submitted {formatDate(pendingReq.createdAt)}
                  </span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  {pendingReq.hasDocument && (
                    <button
                      type="button"
                      className="btn secondary sm"
                      disabled={openingDocId === pendingReq.id}
                      onClick={() => handleOpenSupportingDoc(pendingReq.id)}
                    >
                      {openingDocId === pendingReq.id ? 'Opening...' : 'View supporting PDF'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn danger sm"
                    disabled={withdrawing}
                    onClick={() => setWithdrawConfirmId(pendingReq.id)}
                  >
                    Withdraw request
                  </button>
                </div>
              </div>

              <div className="row" style={{ gap: 24, flexWrap: 'wrap' }}>
                <div>
                  <span className="muted" style={{ fontSize: '0.78rem', display: 'block' }}>
                    Verified CGPA (active)
                  </span>
                  <strong className="mono">{profile.cgpa.toFixed(2)}</strong>
                </div>
                <div>
                  <span className="muted" style={{ fontSize: '0.78rem', display: 'block' }}>
                    Requested CGPA (pending)
                  </span>
                  <strong className="mono">{pendingReq.requestedCgpa.toFixed(2)}</strong>
                </div>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <span className="muted" style={{ fontSize: '0.78rem', display: 'block' }}>
                    Reason
                  </span>
                  <span>{pendingReq.reason}</span>
                </div>
              </div>
            </div>
          )}

          {requestsError && (
            <AlertBanner kind="error" message={requestsError} onDismiss={() => setRequestsError('')} />
          )}

          {loadingRequests ? (
            <TableSkeleton rows={2} />
          ) : requests.length === 0 ? (
            <EmptyState
              title="No CGPA change requests yet"
              description="If your latest semester results or revaluation updated your CGPA, submit a request above."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Submitted</th>
                    <th className="num">Previous</th>
                    <th className="num">Requested</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Review Note</th>
                    <th>Document</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td className="mono">{formatDate(r.createdAt)}</td>
                      <td className="num">{r.previousCgpa.toFixed(2)}</td>
                      <td className="num">{r.requestedCgpa.toFixed(2)}</td>
                      <td>{r.reason}</td>
                      <td>
                        <span className={cgpaStatusClass(r.status)}>{cgpaStatusLabel(r.status)}</span>
                      </td>
                      <td>
                        {r.reviewNote ? (
                          <div>
                            <span>{r.reviewNote}</span>
                            {r.reviewedByName && (
                              <div className="muted" style={{ fontSize: '0.78rem' }}>
                                {r.reviewedByName} · {formatDate(r.reviewedAt)}
                              </div>
                            )}
                          </div>
                        ) : r.reviewedAt ? (
                          <span className="muted">Reviewed {formatDate(r.reviewedAt)}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {r.hasDocument ? (
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={openingDocId === r.id}
                            onClick={() => handleOpenSupportingDoc(r.id)}
                          >
                            {openingDocId === r.id ? 'Opening...' : 'PDF'}
                          </button>
                        ) : (
                          <span className="muted">None</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="panel" aria-labelledby="student-resume-heading">
        <div className="panel-header">
          <h2 id="student-resume-heading" className="panel-title">
            Resume Document
          </h2>
          <span className="muted">PDF only, max {MAX_UPLOAD_MB} MB</span>
        </div>
        <div className="panel-body stack" style={{ gap: 14 }}>
          <div className="row-between">
            <div className="row">
              <span className={profile.resumeKey ? 'tag-pass' : 'tag-fail'}>
                {profile.resumeKey ? 'Resume on file' : 'No resume uploaded'}
              </span>
              <span className="muted">
                {profile.resumeKey
                  ? 'Used for new applications. Earlier applications keep the resume submitted with them.'
                  : 'Upload a PDF resume before applying to open roles.'}
              </span>
            </div>

            {profile.resumeKey && (
              <button
                type="button"
                className="btn secondary sm"
                disabled={openingPreview}
                onClick={handlePreviewResume}
              >
                {openingPreview ? 'Opening...' : 'Preview / Download PDF'}
              </button>
            )}
          </div>

          <div
            className="row-between"
            style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}
          >
            <label style={{ maxWidth: 360 }}>
              {profile.resumeKey ? 'Replace current resume (PDF)' : 'Upload resume (PDF)'}
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf"
                aria-label="Upload resume PDF"
                disabled={uploading}
                onChange={(e) => handleFileSelect(e.target.files?.[0])}
              />
            </label>
            {uploading && <span className="muted mono">Uploading PDF...</span>}
          </div>
        </div>
      </section>

      <StudentCgpaRequestModal
        open={cgpaModalOpen}
        currentVerifiedCgpa={profile.cgpa}
        onClose={() => setCgpaModalOpen(false)}
        onSubmitted={async () => {
          await onProfileUpdated('CGPA change request submitted for administrator review.');
          await loadRequests();
        }}
      />

      <Modal
        open={Boolean(withdrawConfirmId)}
        title="Withdraw CGPA change request"
        onClose={() => {
          if (!withdrawing) setWithdrawConfirmId(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn secondary"
              disabled={withdrawing}
              onClick={() => setWithdrawConfirmId(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={withdrawing}
              onClick={handleConfirmWithdraw}
            >
              {withdrawing ? 'Withdrawing...' : 'Confirm withdrawal'}
            </button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          Withdraw your pending CGPA change request? The withdrawn entry will remain in your
          request history, and you will be able to submit a new request immediately.
        </p>
      </Modal>
    </div>
  );
}
