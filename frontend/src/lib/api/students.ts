import type { StudentProfile } from '@/types/domain';
import { ApiError, MAX_PDF_BYTES, MAX_UPLOAD_MB, api, buildQueryString } from './client';

export interface UpdateProfilePayload {
  branch: string;
  backlogs: number;
}

export function getStudentProfile(): Promise<StudentProfile> {
  return api<StudentProfile>('/students/me');
}

export function updateStudentProfile(payload: UpdateProfilePayload): Promise<{ ok: true }> {
  return api<{ ok: true }>('/students/me', { method: 'PUT', json: payload });
}

/** Backend-managed PDF upload: sign -> PUT to backend storage -> confirm. */
export async function uploadResume(file: File): Promise<void> {
  if (file.type !== 'application/pdf') {
    throw new ApiError(400, 'Resume must be a PDF', undefined, 'INVALID_PDF');
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new ApiError(413, `Resume file size must be ${MAX_UPLOAD_MB} MB or smaller.`, undefined, 'FILE_TOO_LARGE');
  }
  const { key, uploadUrl, headers } = await api<{
    key: string;
    uploadUrl: string;
    headers?: Record<string, string>;
  }>('/uploads/resume/sign', {
    method: 'POST',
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
          ? `Resume file size must be ${MAX_UPLOAD_MB} MB or smaller.`
          : 'Upload failed';
    throw new ApiError(put.status, msg, body?.details, body?.code);
  }
  await api('/uploads/resume/confirm', { method: 'POST', json: { key } });
}

/**
 * Resolves a short-lived signed GET URL for a resume.
 * When `applicationId` is supplied, the backend serves the authoritative
 * `applications.resume_key` snapshot (no fallback to later profile uploads).
 */
export function getResumeUrl(studentId: string, applicationId?: string): Promise<{ url: string }> {
  const qs = buildQueryString({ applicationId });
  return api<{ url: string }>(`/uploads/resume/${studentId}/url${qs}`);
}

export async function openResume(studentId: string, applicationId?: string): Promise<void> {
  const { url } = await getResumeUrl(studentId, applicationId);
  window.open(url, '_blank', 'noopener');
}
