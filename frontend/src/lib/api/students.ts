import type { StudentProfile } from '@/types/domain';
import { ApiError, api, buildQueryString } from './client';

export interface UpdateProfilePayload {
  branch: string;
  cgpa: number;
  backlogs: number;
}

export function getStudentProfile(): Promise<StudentProfile> {
  return api<StudentProfile>('/students/me');
}

export function updateStudentProfile(payload: UpdateProfilePayload): Promise<{ ok: true }> {
  return api<{ ok: true }>('/students/me', { method: 'PUT', json: payload });
}

/** Resume upload via signed URL: sign -> PUT straight to storage -> confirm. */
export async function uploadResume(file: File): Promise<void> {
  if (file.type !== 'application/pdf') throw new ApiError(400, 'Resume must be a PDF');
  const { key, uploadUrl, headers } = await api<{
    key: string;
    uploadUrl: string;
    headers?: Record<string, string>;
  }>('/uploads/resume/sign', {
    method: 'POST',
  });
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: headers ?? { 'Content-Type': 'application/pdf' },
    body: file,
  });
  if (!put.ok) {
    throw new ApiError(put.status, (await put.json().catch(() => ({}))).error ?? 'Upload failed');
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
