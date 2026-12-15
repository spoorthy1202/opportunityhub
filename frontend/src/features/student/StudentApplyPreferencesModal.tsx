'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AlertBanner, Modal } from '@/components/ui';
import type { RolePreferencePayload, StudentJob } from '@/types/domain';

interface StudentApplyPreferencesModalProps {
  job: StudentJob | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (job: StudentJob, prefs: RolePreferencePayload) => Promise<void>;
}

export function StudentApplyPreferencesModal({
  job,
  submitting,
  onClose,
  onConfirm,
}: StudentApplyPreferencesModalProps) {
  const [firstId, setFirstId] = useState('');
  const [secondId, setSecondId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!job) return;
    const profiles = job.profiles ?? [];
    setFirstId(profiles[0]?.id ?? '');
    setSecondId(job.preferenceMode === 'ranked_two' ? (profiles[1]?.id ?? '') : '');
    setError(null);
  }, [job]);

  const profiles = job?.profiles ?? [];
  const isRankedTwo = job?.preferenceMode === 'ranked_two';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!job) return;
    setError(null);

    if (!firstId) {
      setError('Select your preferred role profile.');
      return;
    }
    if (isRankedTwo) {
      if (!secondId) {
        setError('Select your second preferred role profile.');
        return;
      }
      if (firstId === secondId) {
        setError('First and second role preferences must be different.');
        return;
      }
    }

    try {
      await onConfirm(
        job,
        isRankedTwo
          ? { firstPreferenceProfileId: firstId, secondPreferenceProfileId: secondId }
          : { firstPreferenceProfileId: firstId }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit application');
    }
  };

  return (
    <Modal
      open={Boolean(job)}
      title={job ? `Select role preferences — ${job.title}` : 'Select role preferences'}
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      {job && (
        <form className="stack" onSubmit={handleSubmit} noValidate>
          {error && <AlertBanner kind="error" message={error} onDismiss={() => setError(null)} />}

          <p className="muted" style={{ margin: 0 }}>
            <strong>{job.companyName}</strong> offers {profiles.length} role profiles in this drive.
            You submit one application with your{' '}
            {isRankedTwo ? 'first and second ranked role preferences' : 'preferred role profile'}.
          </p>

          <div>
            <label htmlFor="student-pref-first">
              {isRankedTwo ? 'First preference' : 'Preferred role profile'}
            </label>
            <select
              id="student-pref-first"
              value={firstId}
              onChange={(e) => setFirstId(e.target.value)}
              disabled={submitting}
              required
            >
              <option value="">Select profile...</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.compensation !== null ? p.compensation : 'Undisclosed'})
                </option>
              ))}
            </select>
          </div>

          {isRankedTwo && (
            <div>
              <label htmlFor="student-pref-second">Second preference</label>
              <select
                id="student-pref-second"
                value={secondId}
                onChange={(e) => setSecondId(e.target.value)}
                disabled={submitting}
                required
              >
                <option value="">Select second profile...</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.compensation !== null ? p.compensation : 'Undisclosed'})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn" disabled={submitting}>
              {submitting ? 'Submitting...' : 'Submit application'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
