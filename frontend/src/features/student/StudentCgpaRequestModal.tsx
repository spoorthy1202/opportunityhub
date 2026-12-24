'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { AlertBanner, Modal } from '@/components/ui';
import {
  ApiError,
  MAX_PDF_BYTES,
  MAX_UPLOAD_MB,
  getApiErrorMessage,
  submitCgpaRequest,
  uploadCgpaSupportingDoc,
} from '@/lib/api';

interface StudentCgpaRequestModalProps {
  open: boolean;
  currentVerifiedCgpa: number;
  onClose: () => void;
  onSubmitted: () => Promise<void> | void;
}

interface FormErrors {
  requestedCgpa?: string;
  reason?: string;
  file?: string;
}

function validateForm(
  currentVerifiedCgpa: number,
  requestedRaw: string,
  reason: string,
  file: File | null
): FormErrors {
  const errs: FormErrors = {};
  const trimmedCgpa = requestedRaw.trim();
  const parsed = Number(trimmedCgpa);

  if (trimmedCgpa === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
    errs.requestedCgpa = 'Enter a valid CGPA between 0.00 and 10.00.';
  } else if (Math.abs(parsed - Math.round(parsed * 100) / 100) > 1e-9) {
    errs.requestedCgpa = 'CGPA may have at most 2 decimal places.';
  } else if (Math.round(parsed * 100) === Math.round(currentVerifiedCgpa * 100)) {
    errs.requestedCgpa = 'Requested CGPA must differ from your current verified CGPA.';
  }

  const trimmedReason = reason.trim();
  if (trimmedReason.length < 5) {
    errs.reason = 'Provide a reason of at least 5 characters explaining the CGPA change.';
  } else if (trimmedReason.length > 500) {
    errs.reason = 'Reason must be 500 characters or fewer.';
  }

  if (file) {
    if (file.type !== 'application/pdf') {
      errs.file = 'Supporting academic document must be a PDF file.';
    } else if (file.size > MAX_PDF_BYTES) {
      errs.file = `Supporting document must be ${MAX_UPLOAD_MB} MB or smaller.`;
    }
  }

  return errs;
}

export function StudentCgpaRequestModal({
  open,
  currentVerifiedCgpa,
  onClose,
  onSubmitted,
}: StudentCgpaRequestModalProps) {
  const [requestedCgpa, setRequestedCgpa] = useState('');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setRequestedCgpa('');
      setReason('');
      setFile(null);
      setFieldErrors({});
      setError('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [open]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;

    const errs = validateForm(currentVerifiedCgpa, requestedCgpa, reason, file);
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setError('');
    setSubmitting(true);
    try {
      let documentKey: string | null = null;
      if (file) {
        documentKey = await uploadCgpaSupportingDoc(file);
      }
      await submitCgpaRequest({
        requestedCgpa: Math.round(Number(requestedCgpa) * 100) / 100,
        reason: reason.trim(),
        documentKey,
      });
      await onSubmitted();
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to submit CGPA change request.'));
      if (err instanceof ApiError && err.code === 'INVALID_CGPA') {
        setFieldErrors((prev) => ({ ...prev, requestedCgpa: err.message }));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Request CGPA Change"
      onClose={() => {
        if (!submitting) onClose();
      }}
      footer={
        <>
          <button
            type="button"
            className="btn secondary"
            disabled={submitting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="cgpa-request-form"
            className="btn"
            disabled={submitting}
          >
            {submitting ? 'Submitting...' : 'Submit request'}
          </button>
        </>
      }
    >
      <form id="cgpa-request-form" onSubmit={handleSubmit} noValidate className="stack" style={{ gap: 14 }}>
        <p className="muted" style={{ margin: 0 }}>
          Your current verified CGPA remains active for eligibility checks and recruiter views until
          the placement administrator approves this request.
        </p>

        {error && <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />}

        <div
          className="row-between"
          style={{
            padding: '10px 12px',
            border: '1px solid var(--border)',
            background: 'var(--bg-subtle, #f7f5f0)',
          }}
        >
          <span className="muted">Current Verified CGPA</span>
          <strong className="mono">{currentVerifiedCgpa.toFixed(2)}</strong>
        </div>

        <label>
          Requested New CGPA
          <input
            name="requestedCgpa"
            type="number"
            step="0.01"
            min="0"
            max="10"
            value={requestedCgpa}
            onChange={(e) => setRequestedCgpa(e.target.value)}
            placeholder="e.g. 8.34"
            aria-invalid={Boolean(fieldErrors.requestedCgpa)}
            aria-describedby={fieldErrors.requestedCgpa ? 'cgpa-req-err-value' : undefined}
            required
          />
          {fieldErrors.requestedCgpa && (
            <span id="cgpa-req-err-value" className="field-error">
              {fieldErrors.requestedCgpa}
            </span>
          )}
        </label>

        <label>
          Reason for change
          <textarea
            name="reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Semester 6 results published or revaluation grade updated"
            aria-invalid={Boolean(fieldErrors.reason)}
            aria-describedby={fieldErrors.reason ? 'cgpa-req-err-reason' : undefined}
            required
          />
          {fieldErrors.reason && (
            <span id="cgpa-req-err-reason" className="field-error">
              {fieldErrors.reason}
            </span>
          )}
        </label>

        <label>
          Supporting academic document (optional PDF, max {MAX_UPLOAD_MB} MB)
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf"
            aria-label="Supporting academic document PDF"
            disabled={submitting}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          {file && (
            <span className="muted" style={{ fontSize: '0.82rem' }}>
              Selected: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
            </span>
          )}
          {fieldErrors.file && <span className="field-error">{fieldErrors.file}</span>}
        </label>
      </form>
    </Modal>
  );
}
