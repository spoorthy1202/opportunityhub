'use client';

import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import { AlertBanner, Modal } from '@/components/ui';
import { ApiError, MAX_UPLOAD_MB, createJob, patchJob, uploadJobDescription } from '@/lib/api';
import {
  isoToLocalDateTimeInput,
  localDateTimeInputToIso,
} from '@/features/admin/deadlineUtils';
import type { JobSummary, JobType, RolePreferenceMode } from '@/types/domain';

interface RecruiterRoleFormModalProps {
  open: boolean;
  job?: JobSummary | null;
  allowDeadlineEdit?: boolean;
  onClose: () => void;
  onCreated?: (title: string) => Promise<void> | void;
  onSaved?: (message: string) => Promise<void> | void;
}

interface ProfileDraft {
  key: string;
  id?: string;
  title: string;
  compensation: string;
  description: string;
  touchedTitle?: boolean;
}

interface RoundDraft {
  key: string;
  id?: string;
  name: string;
  scheduledAtLocal: string;
  tba: boolean;
  details: string;
}

interface RoleFormErrors {
  title?: string;
  minCgpa?: string;
  maxBacklogs?: string;
  deadline?: string;
  profiles?: string;
  rounds?: string;
}

let draftSeq = 0;
const nextKey = (prefix: string) => `${prefix}-${++draftSeq}`;

function defaultDeadlineLocal(): string {
  const dt = new Date(Date.now() + 14 * 86400_000);
  return isoToLocalDateTimeInput(dt.toISOString());
}

function emptyProfile(title = ''): ProfileDraft {
  return { key: nextKey('prof'), title, compensation: '', description: '', touchedTitle: false };
}

function emptyRound(): RoundDraft {
  return { key: nextKey('rnd'), name: '', scheduledAtLocal: '', tba: true, details: '' };
}

export function RecruiterRoleFormModal({
  open,
  job = null,
  allowDeadlineEdit = false,
  onClose,
  onCreated,
  onSaved,
}: RecruiterRoleFormModalProps) {
  const isEdit = Boolean(job);
  const hasApplications = Boolean(job && (job.applicationCount ?? 0) > 0);
  const canEditDeadline = !isEdit || allowDeadlineEdit;

  const [title, setTitle] = useState('');
  const [type, setType] = useState<JobType>('placement');
  const [description, setDescription] = useState('');
  const [minCgpa, setMinCgpa] = useState('7.0');
  const [maxBacklogs, setMaxBacklogs] = useState('0');
  const [branches, setBranches] = useState('');
  const [deadline, setDeadline] = useState(defaultDeadlineLocal);
  const [initialDeadline, setInitialDeadline] = useState('');

  const [profiles, setProfiles] = useState<ProfileDraft[]>([emptyProfile()]);
  const [preferenceMode, setPreferenceMode] = useState<RolePreferenceMode>('none');
  const [rounds, setRounds] = useState<RoundDraft[]>([]);

  const [hasExistingJd, setHasExistingJd] = useState(false);
  const [jdKey, setJdKey] = useState<string | null | undefined>(undefined);
  const [jdFileName, setJdFileName] = useState<string | null>(null);
  const [uploadingJd, setUploadingJd] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<RoleFormErrors>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setError('');
    setJdFileName(null);
    setJdKey(undefined);

    if (job) {
      setTitle(job.title);
      setType(job.type);
      setDescription(job.description ?? '');
      setMinCgpa(String(job.minCgpa));
      setMaxBacklogs(String(job.maxBacklogs));
      setBranches(job.allowedBranches.join(', '));
      const dl = isoToLocalDateTimeInput(job.deadline);
      setDeadline(dl);
      setInitialDeadline(dl);
      setHasExistingJd(Boolean(job.hasJd));

      const existingProfiles = job.profiles ?? [];
      if (existingProfiles.length > 0) {
        setProfiles(
          existingProfiles.map((p) => ({
            key: nextKey('prof'),
            id: p.id,
            title: p.title,
            compensation: p.compensation ?? '',
            description: p.description ?? '',
            touchedTitle: true,
          }))
        );
      } else {
        setProfiles([
          {
            key: nextKey('prof'),
            title: job.title,
            compensation: '',
            description: '',
            touchedTitle: true,
          },
        ]);
      }

      setPreferenceMode(job.preferenceMode ?? 'none');
      setRounds(
        (job.rounds ?? []).map((r) => ({
          key: nextKey('rnd'),
          id: r.id,
          name: r.name,
          scheduledAtLocal: r.scheduledAt ? isoToLocalDateTimeInput(r.scheduledAt) : '',
          tba: !r.scheduledAt,
          details: r.details ?? '',
        }))
      );
    } else {
      setTitle('');
      setType('placement');
      setDescription('');
      setMinCgpa('7.0');
      setMaxBacklogs('0');
      setBranches('');
      const dl = defaultDeadlineLocal();
      setDeadline(dl);
      setInitialDeadline(dl);
      setHasExistingJd(false);
      setProfiles([emptyProfile('')]);
      setPreferenceMode('none');
      setRounds([]);
    }
  }, [open, job]);

  // Keep preferenceMode consistent with profile count when editable
  useEffect(() => {
    if (hasApplications) return;
    if (profiles.length <= 1 && preferenceMode !== 'none') {
      setPreferenceMode('none');
    } else if (profiles.length >= 2 && preferenceMode === 'none') {
      setPreferenceMode('single');
    }
  }, [profiles.length, preferenceMode, hasApplications]);

  function handleTitleChange(nextTitle: string) {
    setTitle(nextTitle);
    // For a fresh single-profile drive where the user hasn't customized profile #1's designation, mirror the drive title.
    if (!isEdit && profiles.length === 1 && !profiles[0].touchedTitle) {
      setProfiles((prev) => [{ ...prev[0], title: nextTitle }]);
    }
  }

  function updateProfile(index: number, patch: Partial<ProfileDraft>) {
    setProfiles((prev) =>
      prev.map((p, idx) => (idx === index ? { ...p, ...patch } : p))
    );
  }

  function addProfile() {
    setProfiles((prev) => [...prev, emptyProfile('')]);
  }

  function removeProfile(index: number) {
    setProfiles((prev) => prev.filter((_, idx) => idx !== index));
  }

  function moveProfile(index: number, delta: -1 | 1) {
    setProfiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  }

  function updateRound(index: number, patch: Partial<RoundDraft>) {
    setRounds((prev) => prev.map((r, idx) => (idx === index ? { ...r, ...patch } : r)));
  }

  function addRound() {
    setRounds((prev) => [...prev, emptyRound()]);
  }

  function removeRound(index: number) {
    setRounds((prev) => prev.filter((_, idx) => idx !== index));
  }

  function moveRound(index: number, delta: -1 | 1) {
    setRounds((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  }

  async function handleJdUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setUploadingJd(true);
    try {
      const uploadedKey = await uploadJobDescription(file, allowDeadlineEdit ? job?.companyId : undefined);
      setJdKey(uploadedKey);
      setJdFileName(file.name);
      setHasExistingJd(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to upload job description PDF.');
    } finally {
      setUploadingJd(false);
    }
  }

  function handleRemoveJd() {
    setJdKey(null);
    setJdFileName(null);
    setHasExistingJd(false);
  }

  function validate(): RoleFormErrors {
    const errs: RoleFormErrors = {};
    if (title.trim().length < 2) {
      errs.title = 'Drive title must be at least 2 characters.';
    }
    const cgpa = Number(minCgpa);
    if (minCgpa.trim() === '' || Number.isNaN(cgpa) || cgpa < 0 || cgpa > 10) {
      errs.minCgpa = 'Minimum CGPA must be between 0.00 and 10.00.';
    }
    const backlogs = Number(maxBacklogs);
    if (
      maxBacklogs.trim() === '' ||
      Number.isNaN(backlogs) ||
      !Number.isInteger(backlogs) ||
      backlogs < 0
    ) {
      errs.maxBacklogs = 'Maximum backlogs must be a whole number (0 or higher).';
    }
    if (canEditDeadline) {
      const iso = localDateTimeInputToIso(deadline);
      if (!iso) {
        errs.deadline = 'Select a valid closing date and time.';
      }
    }
    if (profiles.length === 0) {
      errs.profiles = 'Add at least one job profile to this drive.';
    } else if (profiles.some((p) => p.title.trim().length < 2)) {
      errs.profiles = 'Every profile designation must be at least 2 characters.';
    }
    for (const r of rounds) {
      if (r.name.trim().length < 2) {
        errs.rounds = 'Every selection round name must be at least 2 characters.';
        break;
      }
      if (!r.tba && !localDateTimeInputToIso(r.scheduledAtLocal)) {
        errs.rounds = `Enter a valid date and time for round "${r.name.trim() || 'Untitled'}" or mark it as not yet announced.`;
        break;
      }
    }
    return errs;
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || uploadingJd) return;

    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setError('');
    setSubmitting(true);
    try {
      const parsedBranches = Array.from(
        new Set(
          branches
            .split(',')
            .map((b) => b.trim())
            .filter(Boolean)
        )
      );

      const profilePayloads = profiles.map((p) => ({
        ...(p.id ? { id: p.id } : {}),
        title: p.title.trim(),
        compensation: p.compensation.trim() === '' ? null : p.compensation.trim(),
        description: p.description.trim(),
      }));

      const roundPayloads = rounds.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        name: r.name.trim(),
        scheduledAt: r.tba ? null : localDateTimeInputToIso(r.scheduledAtLocal),
        details: r.details.trim(),
      }));

      const effectivePrefMode: RolePreferenceMode =
        profilePayloads.length <= 1 ? 'none' : preferenceMode === 'none' ? 'single' : preferenceMode;

      const trimmedTitle = title.trim();

      if (isEdit && job) {
        const deadlineChanged = canEditDeadline && deadline !== initialDeadline;
        await patchJob(job.id, {
          title: trimmedTitle,
          description: description.trim(),
          ...(hasApplications ? {} : { type, preferenceMode: effectivePrefMode }),
          minCgpa: Number(minCgpa),
          maxBacklogs: Number(maxBacklogs),
          allowedBranches: parsedBranches,
          ...(deadlineChanged ? { deadline: localDateTimeInputToIso(deadline)! } : {}),
          ...(jdKey !== undefined ? { jdKey } : {}),
          profiles: profilePayloads,
          rounds: roundPayloads,
        });
        await onSaved?.(`Updated opportunity: ${trimmedTitle}.`);
        onClose();
      } else {
        const deadlineIso = localDateTimeInputToIso(deadline)!;
        await createJob({
          title: trimmedTitle,
          description: description.trim(),
          type,
          minCgpa: Number(minCgpa),
          maxBacklogs: Number(maxBacklogs),
          allowedBranches: parsedBranches,
          deadline: deadlineIso,
          preferenceMode: effectivePrefMode,
          ...(jdKey ? { jdKey } : {}),
          profiles: profilePayloads,
          rounds: roundPayloads,
        });
        await onCreated?.(trimmedTitle);
        await onSaved?.(`Published opportunity: ${trimmedTitle}.`);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : isEdit
            ? 'Unable to save opportunity changes.'
            : 'Unable to publish opportunity.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  const compLabel = type === 'internship' ? 'Stipend / Compensation' : 'CTC / Compensation';
  const compPlaceholder =
    type === 'internship'
      ? 'e.g. ₹45,000 / month (leave blank if undisclosed)'
      : 'e.g. 14 LPA or 12 - 16 LPA (leave blank if undisclosed)';

  return (
    <Modal
      open={open}
      title={isEdit ? `Edit opportunity — ${job?.title}` : 'Post a new opportunity'}
      onClose={() => {
        if (!submitting && !uploadingJd) onClose();
      }}
      size="lg"
      footer={
        <>
          <button
            type="button"
            className="btn secondary"
            disabled={submitting || uploadingJd}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="recruiter-role-form"
            className="btn"
            disabled={submitting || uploadingJd}
          >
            {submitting
              ? isEdit
                ? 'Saving...'
                : 'Publishing...'
              : isEdit
                ? 'Save changes'
                : 'Publish opportunity'}
          </button>
        </>
      }
    >
      {error && <AlertBanner kind="error" message={error} onDismiss={() => setError('')} />}

      {isEdit && hasApplications && (
        <AlertBanner
          kind="info"
          message="Applications already exist for this drive. Role type, preference mode, and referenced/single-profile deletions are locked to preserve submitted applications; profile title snapshots remain unchanged for historical applicants."
        />
      )}

      <form id="recruiter-role-form" onSubmit={handleSubmit} noValidate className="stack" style={{ gap: 14 }}>
        <fieldset className="form-section">
          <legend>Drive Details &amp; JD PDF</legend>
          <div className="form-grid">
            <label>
              Title
              <input
                name="title"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder="Software Engineer / Campus Engineering Drive"
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? 'role-err-title' : undefined}
                required
              />
              {fieldErrors.title && (
                <span id="role-err-title" className="field-error">
                  {fieldErrors.title}
                </span>
              )}
            </label>

            <label>
              Role type
              <select
                name="type"
                value={type}
                disabled={hasApplications}
                onChange={(e) => setType(e.target.value as JobType)}
              >
                <option value="placement">Placement</option>
                <option value="internship">Internship</option>
              </select>
            </label>
          </div>

          <label>
            Drive description
            <textarea
              name="description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Overview, location, bond/joining details, and instructions"
            />
          </label>

          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <label style={{ flex: 1, minWidth: 220 }}>
              Optional JD PDF (max {MAX_UPLOAD_MB} MB)
              <input
                type="file"
                accept="application/pdf,.pdf"
                disabled={uploadingJd || submitting}
                onChange={handleJdUpload}
              />
            </label>
            <div className="row" style={{ gap: 8 }}>
              {uploadingJd && <span className="muted mono">Uploading PDF...</span>}
              {!uploadingJd && hasExistingJd && (
                <>
                  <span className="tag ok">{jdFileName ? `Attached: ${jdFileName}` : 'JD PDF attached'}</span>
                  <button
                    type="button"
                    className="btn secondary sm"
                    disabled={submitting}
                    onClick={handleRemoveJd}
                  >
                    Remove JD
                  </button>
                </>
              )}
            </div>
          </div>
        </fieldset>

        <fieldset className="form-section">
          <legend>Job Profiles &amp; {compLabel}</legend>
          {fieldErrors.profiles && <span className="field-error">{fieldErrors.profiles}</span>}

          <div className="stack" style={{ gap: 10 }}>
            {profiles.map((prof, idx) => {
              const singleProfileLocked =
                hasApplications && job?.preferenceMode === 'none' && Boolean(prof.id);
              const canRemove =
                profiles.length > 1 &&
                !singleProfileLocked &&
                !(hasApplications && job?.preferenceMode !== 'none' && profiles.length <= 2);

              return (
                <div
                  key={prof.key}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: 12,
                    backgroundColor: 'var(--bg-surface)',
                  }}
                  className="stack"
                >
                  <div className="row-between">
                    <strong style={{ fontSize: '0.88rem' }}>Profile {idx + 1}</strong>
                    <div className="row" style={{ gap: 4 }}>
                      {profiles.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={idx === 0 || submitting}
                            onClick={() => moveProfile(idx, -1)}
                          >
                            Up
                          </button>
                          <button
                            type="button"
                            className="btn secondary sm"
                            disabled={idx === profiles.length - 1 || submitting}
                            onClick={() => moveProfile(idx, 1)}
                          >
                            Down
                          </button>
                        </>
                      )}
                      {canRemove && (
                        <button
                          type="button"
                          className="btn danger sm"
                          disabled={submitting}
                          onClick={() => removeProfile(idx)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="form-grid">
                    <label>
                      Profile designation
                      <input
                        value={prof.title}
                        onChange={(e) =>
                          updateProfile(idx, { title: e.target.value, touchedTitle: true })
                        }
                        placeholder="e.g. Backend Systems Engineer"
                        required
                      />
                    </label>

                    <label>
                      {compLabel}
                      <input
                        value={prof.compensation}
                        onChange={(e) => updateProfile(idx, { compensation: e.target.value })}
                        placeholder={compPlaceholder}
                      />
                    </label>
                  </div>

                  <label>
                    Profile description (optional)
                    <textarea
                      rows={2}
                      value={prof.description}
                      onChange={(e) => updateProfile(idx, { description: e.target.value })}
                      placeholder="Role-specific stack, responsibilities, or team notes"
                    />
                  </label>
                </div>
              );
            })}
          </div>

          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn secondary sm"
              disabled={
                submitting ||
                profiles.length >= 20 ||
                (hasApplications && job?.preferenceMode === 'none')
              }
              onClick={addProfile}
            >
              Add profile
            </button>

            {profiles.length <= 1 ? (
              <span className="muted" style={{ fontSize: 12 }}>
                Single-profile drive: students apply directly without a preference dropdown.
              </span>
            ) : (
              <label style={{ minWidth: 260 }}>
                Role preference format
                <select
                  aria-label="Role preference format"
                  value={preferenceMode === 'none' ? 'single' : preferenceMode}
                  disabled={hasApplications}
                  onChange={(e) => setPreferenceMode(e.target.value as RolePreferenceMode)}
                >
                  <option value="single">Single preferred role (1 dropdown)</option>
                  <option value="ranked_two">Ranked 1st &amp; 2nd preferences (2 dropdowns)</option>
                </select>
              </label>
            )}
          </div>
        </fieldset>

        <fieldset className="form-section">
          <legend>Selection Rounds &amp; Schedule ({rounds.length})</legend>
          {fieldErrors.rounds && <span className="field-error">{fieldErrors.rounds}</span>}

          {rounds.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
              No selection rounds added yet. Add rounds with scheduled times or mark dates as not yet announced.
            </p>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {rounds.map((rnd, idx) => (
                <div
                  key={rnd.key}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: 12,
                    backgroundColor: 'var(--bg-surface)',
                  }}
                  className="stack"
                >
                  <div className="row-between">
                    <strong style={{ fontSize: '0.88rem' }}>Round {idx + 1}</strong>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn secondary sm"
                        disabled={idx === 0 || submitting}
                        onClick={() => moveRound(idx, -1)}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        className="btn secondary sm"
                        disabled={idx === rounds.length - 1 || submitting}
                        onClick={() => moveRound(idx, 1)}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        className="btn danger sm"
                        disabled={submitting}
                        onClick={() => removeRound(idx)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  <div className="form-grid">
                    <label>
                      Round name
                      <input
                        value={rnd.name}
                        onChange={(e) => updateRound(idx, { name: e.target.value })}
                        placeholder="e.g. Online Coding Assessment"
                        required
                      />
                    </label>

                    <div className="stack" style={{ gap: 6 }}>
                      <label>
                        Scheduled date &amp; time (local)
                        <input
                          type="datetime-local"
                          value={rnd.scheduledAtLocal}
                          disabled={rnd.tba}
                          onChange={(e) => updateRound(idx, { scheduledAtLocal: e.target.value })}
                        />
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, flexDirection: 'row', fontSize: 12.5 }}>
                        <input
                          type="checkbox"
                          checked={rnd.tba}
                          onChange={(e) =>
                            updateRound(idx, {
                              tba: e.target.checked,
                              ...(e.target.checked ? { scheduledAtLocal: '' } : {}),
                            })
                          }
                          style={{ width: 'auto', margin: 0 }}
                        />
                        <span>Schedule not yet announced</span>
                      </label>
                    </div>
                  </div>

                  <label>
                    Venue, mode, or instructions (optional)
                    <input
                      value={rnd.details}
                      onChange={(e) => updateRound(idx, { details: e.target.value })}
                      placeholder="e.g. Seminar Hall B / Online proctored link via email"
                    />
                  </label>
                </div>
              ))}
            </div>
          )}

          <div>
            <button
              type="button"
              className="btn secondary sm"
              disabled={submitting || rounds.length >= 20}
              onClick={addRound}
            >
              Add selection round
            </button>
          </div>
        </fieldset>

        <fieldset className="form-section">
          <legend>Eligibility Criteria</legend>
          <div className="form-grid">
            <label>
              Minimum CGPA
              <input
                name="minCgpa"
                type="number"
                step="0.01"
                min="0"
                max="10"
                value={minCgpa}
                onChange={(e) => setMinCgpa(e.target.value)}
                aria-invalid={Boolean(fieldErrors.minCgpa)}
                aria-describedby={fieldErrors.minCgpa ? 'role-err-cgpa' : undefined}
                required
              />
              {fieldErrors.minCgpa && (
                <span id="role-err-cgpa" className="field-error">
                  {fieldErrors.minCgpa}
                </span>
              )}
            </label>

            <label>
              Maximum backlogs
              <input
                name="maxBacklogs"
                type="number"
                min="0"
                step="1"
                value={maxBacklogs}
                onChange={(e) => setMaxBacklogs(e.target.value)}
                aria-invalid={Boolean(fieldErrors.maxBacklogs)}
                aria-describedby={fieldErrors.maxBacklogs ? 'role-err-backlogs' : undefined}
                required
              />
              {fieldErrors.maxBacklogs && (
                <span id="role-err-backlogs" className="field-error">
                  {fieldErrors.maxBacklogs}
                </span>
              )}
            </label>

            <label style={{ gridColumn: '1 / -1' }}>
              Allowed branches (comma-separated, leave blank for all branches)
              <input
                name="branches"
                value={branches}
                onChange={(e) => setBranches(e.target.value)}
                placeholder="CSE, ISE, ECE"
              />
            </label>
          </div>
        </fieldset>

        <fieldset className="form-section">
          <legend>Closing Schedule</legend>
          <label style={{ maxWidth: 280 }}>
            Application deadline
            <input
              name="deadline"
              type="datetime-local"
              value={deadline}
              disabled={!canEditDeadline}
              onChange={(e) => setDeadline(e.target.value)}
              aria-invalid={Boolean(fieldErrors.deadline)}
              aria-describedby={fieldErrors.deadline ? 'role-err-deadline' : undefined}
              required
            />
            {fieldErrors.deadline && (
              <span id="role-err-deadline" className="field-error">
                {fieldErrors.deadline}
              </span>
            )}
          </label>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            {canEditDeadline
              ? 'Deadlines are converted from your local time to UTC on save.'
              : 'Deadlines can only be extended by a placement administrator after publishing.'}
          </p>
        </fieldset>
      </form>
    </Modal>
  );
}
