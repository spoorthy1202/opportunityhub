'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { AlertBanner } from '@/components/ui';
import { ApiError, openResume, updateStudentProfile, uploadResume } from '@/lib/api';
import type { StudentProfile } from '@/types/domain';

interface StudentProfilePanelProps {
  studentId: string;
  profile: StudentProfile;
  onProfileUpdated: (message: string) => Promise<void> | void;
}

interface ProfileErrors {
  branch?: string;
  cgpa?: string;
  backlogs?: string;
}

const MAX_PDF_BYTES = 5 * 1024 * 1024;

function validateProfile(values: { branch: string; cgpa: string; backlogs: string }): ProfileErrors {
  const errs: ProfileErrors = {};
  if (values.branch.trim().length < 1) {
    errs.branch = 'Enter your academic branch.';
  }
  const parsedCgpa = Number(values.cgpa);
  if (values.cgpa.trim() === '' || Number.isNaN(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 10) {
    errs.cgpa = 'CGPA must be between 0.00 and 10.00.';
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

export function StudentProfilePanel({
  studentId,
  profile,
  onProfileUpdated,
}: StudentProfilePanelProps) {
  const [branch, setBranch] = useState(profile.branch);
  const [cgpa, setCgpa] = useState(String(profile.cgpa));
  const [backlogs, setBacklogs] = useState(String(profile.backlogs));
  const [fieldErrors, setFieldErrors] = useState<ProfileErrors>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [openingPreview, setOpeningPreview] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setBranch(profile.branch);
    setCgpa(String(profile.cgpa));
    setBacklogs(String(profile.backlogs));
  }, [profile]);

  async function handleSaveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;

    const errs = validateProfile({ branch, cgpa, backlogs });
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setError('');
    setSaving(true);
    try {
      await updateStudentProfile({
        branch: branch.trim(),
        cgpa: Number(cgpa),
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
      setError('Resume file size must be 5 MB or smaller.');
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

  return (
    <div className="stack" style={{ gap: 20 }}>
      {error && <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />}

      <section className="panel" aria-labelledby="student-profile-heading">
        <div className="panel-header">
          <h2 id="student-profile-heading" className="panel-title">
            Academic Profile
          </h2>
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

            <label>
              CGPA
              <input
                name="cgpa"
                type="number"
                step="0.01"
                min="0"
                max="10"
                value={cgpa}
                onChange={(e) => setCgpa(e.target.value)}
                aria-invalid={Boolean(fieldErrors.cgpa)}
                aria-describedby={fieldErrors.cgpa ? 'profile-err-cgpa' : undefined}
                required
              />
              {fieldErrors.cgpa && (
                <span id="profile-err-cgpa" className="field-error">
                  {fieldErrors.cgpa}
                </span>
              )}
            </label>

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

      <section className="panel" aria-labelledby="student-resume-heading">
        <div className="panel-header">
          <h2 id="student-resume-heading" className="panel-title">
            Resume Document
          </h2>
          <span className="muted">PDF only, max 5 MB</span>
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
    </div>
  );
}
