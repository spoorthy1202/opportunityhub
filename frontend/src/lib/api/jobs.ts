import type {
  EligibilityVerdict,
  JobApplicant,
  JobApplicantsQuery,
  JobSummary,
  JobType,
  JobsQuery,
  PaginatedResponse,
  RolePreferenceMode,
  RolePreferencePayload,
  StudentJob,
} from '@/types/domain';
import { ApiError, MAX_PDF_BYTES, MAX_UPLOAD_MB, api, buildQueryString } from './client';

export interface JobProfileInput {
  id?: string;
  title: string;
  compensation: string | null;
  description: string;
}

export interface JobRoundInput {
  id?: string;
  name: string;
  scheduledAt: string | null;
  details: string;
}

export interface CreateJobPayload {
  title: string;
  description: string;
  type: JobType;
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  deadline: string;
  companyId?: string;
  preferenceMode?: RolePreferenceMode;
  jdKey?: string | null;
  profiles?: JobProfileInput[];
  rounds?: JobRoundInput[];
}

export interface PatchJobPayload {
  isOpen?: boolean;
  deadline?: string;
  title?: string;
  description?: string;
  type?: JobType;
  minCgpa?: number;
  maxBacklogs?: number;
  allowedBranches?: string[];
  preferenceMode?: RolePreferenceMode;
  jdKey?: string | null;
  profiles?: JobProfileInput[];
  rounds?: JobRoundInput[];
}

export function listStudentJobs(
  query: JobsQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<StudentJob>> {
  return api<PaginatedResponse<StudentJob>>(`/jobs${buildQueryString({ ...query })}`, { signal });
}

export function listJobs(
  query: JobsQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<JobSummary>> {
  return api<PaginatedResponse<JobSummary>>(`/jobs${buildQueryString({ ...query })}`, { signal });
}

export function createJob(payload: CreateJobPayload): Promise<{ id: string }> {
  return api<{ id: string }>('/jobs', { method: 'POST', json: payload });
}

export function patchJob(jobId: string, payload: PatchJobPayload): Promise<{ ok: true }> {
  return api<{ ok: true }>(`/jobs/${jobId}`, { method: 'PATCH', json: payload });
}

export function previewJobEligibility(jobId: string): Promise<EligibilityVerdict> {
  return api<EligibilityVerdict>(`/jobs/${jobId}/eligibility`);
}

export function applyToJob(
  jobId: string,
  prefs?: RolePreferencePayload
): Promise<{ id: string; status: string }> {
  const hasPrefs =
    prefs &&
    (prefs.firstPreferenceProfileId !== undefined || prefs.secondPreferenceProfileId !== undefined);
  return api<{ id: string; status: string }>(`/jobs/${jobId}/apply`, {
    method: 'POST',
    ...(hasPrefs ? { json: prefs } : {}),
  });
}

export function listJobApplicants(
  jobId: string,
  query: JobApplicantsQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<JobApplicant>> {
  return api<PaginatedResponse<JobApplicant>>(
    `/jobs/${jobId}/applications${buildQueryString({ ...query })}`,
    { signal }
  );
}

/**
 * Backend-managed JD PDF upload (recruiter or admin): requests a short-lived signed PUT URL
 * under `staging/jds/<companyId>/<uuid>.pdf` and uploads the PDF to backend storage. Returns
 * `key` to attach via `createJob` or `patchJob`.
 */
export async function uploadJobDescription(file: File, companyId?: string): Promise<string> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new ApiError(400, 'Please select a PDF file for the job description.', undefined, 'INVALID_PDF');
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new ApiError(
      413,
      `Job description PDF must be ${MAX_UPLOAD_MB} MB or smaller.`,
      undefined,
      'FILE_TOO_LARGE'
    );
  }

  const { key, uploadUrl, headers } = await api<{
    key: string;
    uploadUrl: string;
    headers?: Record<string, string>;
  }>('/uploads/jd/sign', {
    method: 'POST',
    ...(companyId ? { json: { companyId } } : {}),
  });

  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      ...(headers ?? { 'Content-Type': 'application/pdf' }),
      'X-Upload-Filename': file.name,
    },
    body: file,
  });
  if (!put.ok) {
    const body = await put.json().catch(() => null);
    const msg =
      body && typeof body.error === 'string'
        ? body.error
        : put.status === 413
          ? `Job description PDF must be ${MAX_UPLOAD_MB} MB or smaller.`
          : 'Job description upload failed';
    throw new ApiError(put.status, msg, body?.details, body?.code);
  }

  return key;
}

export async function openJobDescription(jobId: string): Promise<void> {
  const { url } = await api<{ url: string }>(`/uploads/jd/${jobId}/url`);
  window.open(url, '_blank', 'noopener,noreferrer');
}
