import type {
  ApplicationEvent,
  ApplicationStatus,
  MyApplicationsQuery,
  PaginatedResponse,
  StudentApplication,
} from '@/types/domain';
import { api, buildQueryString } from './client';

export interface ChangeStatusPayload {
  status: ApplicationStatus;
  note?: string;
  override?: boolean;
}

export interface AdminApplyOnBehalfPayload {
  jobId: string;
  studentId: string;
  note: string;
  firstPreferenceProfileId?: string | null;
  secondPreferenceProfileId?: string | null;
}

export function listMyApplications(
  query: MyApplicationsQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<StudentApplication>> {
  return api<PaginatedResponse<StudentApplication>>(
    `/applications/mine${buildQueryString({ ...query })}`,
    { signal }
  );
}

export function changeApplicationStatus(
  applicationId: string,
  payload: ChangeStatusPayload
): Promise<{ id: string; from: ApplicationStatus; to: ApplicationStatus; override: boolean }> {
  return api(`/applications/${applicationId}/status`, { method: 'PATCH', json: payload });
}

export function getApplicationHistory(
  applicationId: string,
  signal?: AbortSignal
): Promise<ApplicationEvent[]> {
  return api<ApplicationEvent[]>(`/applications/${applicationId}/history`, { signal });
}

export function adminApplyOnBehalf(payload: AdminApplyOnBehalfPayload): Promise<{ id: string }> {
  return api<{ id: string }>('/applications/override', { method: 'POST', json: payload });
}
