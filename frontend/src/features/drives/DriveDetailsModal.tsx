'use client';

import { useState } from 'react';
import { AlertBanner, Modal } from '@/components/ui';
import { ApiError, openJobDescription } from '@/lib/api';
import type { JobSummary } from '@/types/domain';

interface DriveDetailsModalProps {
  job: JobSummary | null;
  onClose: () => void;
}

function preferenceLabel(mode: JobSummary['preferenceMode']): string {
  if (mode === 'single') return 'Single preferred role';
  if (mode === 'ranked_two') return 'Ranked 1st & 2nd preferences';
  return 'Direct application (no preference selection)';
}

export function DriveDetailsModal({ job, onClose }: DriveDetailsModalProps) {
  const [jdBusy, setJdBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenJd = async () => {
    if (!job) return;
    setError(null);
    setJdBusy(true);
    try {
      await openJobDescription(job.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to open job description PDF');
    } finally {
      setJdBusy(false);
    }
  };

  const profiles = job?.profiles ?? [];
  const rounds = job?.rounds ?? [];
  const compLabel = job?.type === 'internship' ? 'Stipend / Compensation' : 'CTC / Compensation';

  return (
    <Modal
      open={Boolean(job)}
      size="lg"
      title={job ? `${job.title} — ${job.companyName}` : 'Drive details'}
      onClose={onClose}
    >
      {job && (
        <div className="stack">
          {error && <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />}

          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="tag">{job.type}</span>
              <span className="tag">{preferenceLabel(job.preferenceMode)}</span>
              {job.hasJd && <span className="tag ok">JD PDF attached</span>}
            </div>
            {job.hasJd && (
              <button
                type="button"
                className="btn secondary sm"
                disabled={jdBusy}
                onClick={handleOpenJd}
              >
                {jdBusy ? 'Opening JD...' : 'Open JD PDF'}
              </button>
            )}
          </div>

          <div className="form-section">
            <p className="form-section-title">Drive Overview &amp; Eligibility</p>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
              {job.description || 'No additional drive description provided.'}
            </p>
            <div className="criteria-summary">
              <span>Min CGPA: {job.minCgpa.toFixed(2)}</span>
              <span>Max backlogs: {job.maxBacklogs}</span>
              <span>
                Branches: {job.allowedBranches.length ? job.allowedBranches.join(', ') : 'All branches'}
              </span>
              <span>Closes: {new Date(job.deadline).toLocaleString()}</span>
            </div>
          </div>

          <div className="form-section">
            <p className="form-section-title">
              Job Profiles &amp; {compLabel} ({profiles.length || 1})
            </p>
            {profiles.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Single-role opportunity: <strong>{job.title}</strong> (Compensation: Undisclosed)
              </p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {profiles.map((p, idx) => (
                  <div
                    key={p.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '10px 12px',
                      backgroundColor: 'var(--bg-surface)',
                    }}
                  >
                    <div className="row-between" style={{ gap: 8 }}>
                      <strong>
                        {idx + 1}. {p.title}
                      </strong>
                      <span className="mono" style={{ fontSize: '0.86rem' }}>
                        {p.compensation !== null ? p.compensation : 'Undisclosed'}
                      </span>
                    </div>
                    {p.description && (
                      <p className="muted" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                        {p.description}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="form-section">
            <p className="form-section-title">Selection Rounds &amp; Schedule ({rounds.length})</p>
            {rounds.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Selection schedule has not been announced yet.
              </p>
            ) : (
              <ol className="timeline-list">
                {rounds.map((r, idx) => (
                  <li key={r.id} className="timeline-item">
                    <div className="row-between" style={{ gap: 8 }}>
                      <strong>
                        Round {idx + 1}: {r.name}
                      </strong>
                      <span className="mono muted" style={{ fontSize: '0.82rem' }}>
                        {r.scheduledAt
                          ? new Date(r.scheduledAt).toLocaleString()
                          : 'Schedule not yet announced'}
                      </span>
                    </div>
                    {r.details && (
                      <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>
                        {r.details}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn secondary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
