import type {
  AdminCgpaRequest,
  AdminCgpaRequestsQuery,
  AdminCgpaRequestsResponse,
  CgpaRequestStatus,
  PaginatedResponse,
  PaginationQuery,
  StudentCgpaRequest,
} from '@/types/domain';
import { ApiError, MAX_PDF_BYTES, MAX_UPLOAD_MB, api, buildQueryString } from './client';

export interface SubmitCgpaRequestPayload {
  requestedCgpa: number;
  reason: string;
  documentKey?: string | null;
}

/** Uploads an optional private academic supporting PDF to staging storage and returns its staging key. */
export async function uploadCgpaSupportingDoc(file: File): Promise<string> {
  if (file.type !== 'application/pdf') {
    throw new ApiError(400, 'Supporting academic document must be a PDF file.', undefined, 'INVALID_PDF');
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new ApiError(
      413,
      `Supporting document must be ${MAX_UPLOAD_MB} MB or smaller.`,
      undefined,
      'FILE_TOO_LARGE'
    );
  }

  const { key, uploadUrl, headers } = await api<{
    key: string;
    uploadUrl: string;
    headers?: Record<string, string>;
  }>('/uploads/cgpa-doc/sign', { method: 'POST' });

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
    throw new ApiError(
      put.status,
      body && typeof body.error === 'string'
        ? body.error
        : put.status === 413
          ? `Supporting document must be ${MAX_UPLOAD_MB} MB or smaller.`
          : 'Unable to upload supporting document.',
      body?.details,
      body?.code
    );
  }
  return key;
}

export function submitCgpaRequest(payload: SubmitCgpaRequestPayload): Promise<StudentCgpaRequest> {
  return api<StudentCgpaRequest>('/cgpa-requests', { method: 'POST', json: payload });
}

export function listMyCgpaRequests(
  query: PaginationQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<StudentCgpaRequest>> {
  const qs = buildQueryString({ page: query.page, limit: query.limit });
  return api<PaginatedResponse<StudentCgpaRequest>>(`/cgpa-requests/mine${qs}`, { signal });
}

export function withdrawCgpaRequest(
  requestId: string
): Promise<{ id: string; status: CgpaRequestStatus; updatedAt: string }> {
  return api<{ id: string; status: CgpaRequestStatus; updatedAt: string }>(
    `/cgpa-requests/${requestId}/withdraw`,
    { method: 'POST' }
  );
}

export function listAdminCgpaRequests(
  query: AdminCgpaRequestsQuery = {},
  signal?: AbortSignal
): Promise<AdminCgpaRequestsResponse> {
  const qs = buildQueryString({
    status: query.status,
    search: query.search,
    page: query.page,
    limit: query.limit,
  });
  return api<AdminCgpaRequestsResponse>(`/admin/cgpa-requests${qs}`, { signal });
}

export function getAdminCgpaRequest(requestId: string): Promise<AdminCgpaRequest> {
  return api<AdminCgpaRequest>(`/admin/cgpa-requests/${requestId}`);
}

export function approveCgpaRequest(
  requestId: string,
  note?: string
): Promise<{
  id: string;
  studentId: string;
  previousCgpa: number;
  verifiedCgpa: number;
  status: CgpaRequestStatus;
  reviewNote: string | null;
  reviewedAt: string;
}> {
  const trimmed = note?.trim();
  return api(`/admin/cgpa-requests/${requestId}/approve`, {
    method: 'POST',
    json: trimmed ? { note: trimmed } : {},
  });
}

export function rejectCgpaRequest(
  requestId: string,
  note: string
): Promise<{
  id: string;
  studentId: string;
  status: CgpaRequestStatus;
  reviewNote: string;
  reviewedAt: string;
}> {
  return api(`/admin/cgpa-requests/${requestId}/reject`, {
    method: 'POST',
    json: { note: note.trim() },
  });
}

export function getCgpaSupportingDocUrl(requestId: string): Promise<{ url: string }> {
  return api<{ url: string }>(`/uploads/cgpa-doc/${requestId}/url`);
}

export async function openCgpaSupportingDoc(requestId: string): Promise<void> {
  const { url } = await getCgpaSupportingDocUrl(requestId);
  window.open(url, '_blank', 'noopener');
}
