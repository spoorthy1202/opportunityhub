import type {
  AdminApplicationRow,
  AdminApplicationsQuery,
  AdminStudentRow,
  AdminStudentsQuery,
  PaginatedResponse,
} from '@/types/domain';
import { api, buildQueryString } from './client';

export interface CreateRecruiterPayload {
  name: string;
  email: string;
  password: string;
  companyName: string;
}

export function createRecruiter(payload: CreateRecruiterPayload): Promise<{ id: string }> {
  return api<{ id: string }>('/admin/recruiters', { method: 'POST', json: payload });
}

export function listAdminStudents(
  query: AdminStudentsQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<AdminStudentRow>> {
  return api<PaginatedResponse<AdminStudentRow>>(
    `/admin/students${buildQueryString({ ...query })}`,
    { signal }
  );
}

export function listAdminApplications(
  query: AdminApplicationsQuery = {},
  signal?: AbortSignal
): Promise<PaginatedResponse<AdminApplicationRow>> {
  return api<PaginatedResponse<AdminApplicationRow>>(
    `/admin/applications${buildQueryString({ ...query })}`,
    { signal }
  );
}
