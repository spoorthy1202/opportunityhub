export type Role = 'student' | 'recruiter' | 'admin';

export type JobType = 'placement' | 'internship';

export type RolePreferenceMode = 'none' | 'single' | 'ranked_two';

export interface JobProfile {
  id: string;
  title: string;
  compensation: string | null;
  description: string;
  sortOrder: number;
}

export interface JobRound {
  id: string;
  name: string;
  scheduledAt: string | null;
  details: string;
  sortOrder: number;
}

export interface RolePreferencePayload {
  firstPreferenceProfileId?: string | null;
  secondPreferenceProfileId?: string | null;
}

export type ApplicationStatus =
  | 'applied'
  | 'shortlisted'
  | 'interview'
  | 'selected'
  | 'rejected'
  | 'withdrawn';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  companyId: string | null;
  companyName?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  user: SessionUser;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: PaginationMeta;
}

export type CgpaRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface PendingCgpaRequestSummary {
  id: string;
  previousCgpa: number;
  requestedCgpa: number;
  reason: string;
  hasDocument: boolean;
  status: CgpaRequestStatus;
  createdAt: string;
}

export interface StudentCgpaRequest {
  id: string;
  previousCgpa: number;
  requestedCgpa: number;
  reason: string;
  hasDocument: boolean;
  status: CgpaRequestStatus;
  reviewNote: string | null;
  reviewedByName: string | null;
  createdAt: string;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface AdminCgpaRequest extends StudentCgpaRequest {
  studentId: string;
  studentName: string;
  studentEmail: string;
  registrationNumber: string | null;
  branch: string;
  graduationYear: number | null;
  currentVerifiedCgpa: number;
}

export interface AdminCgpaRequestsResponse extends PaginatedResponse<AdminCgpaRequest> {
  pendingCount: number;
}

export interface StudentProfile {
  name: string;
  email: string;
  branch: string;
  cgpa: number;
  backlogs: number;
  resumeKey: string | null;
  registrationNumber?: string | null;
  graduationYear?: number | null;
  pendingCgpaRequest?: PendingCgpaRequestSummary | null;
}

export interface CriterionResult {
  criterion: 'cgpa' | 'backlogs' | 'branch';
  passed: boolean;
  message: string;
}

export interface EligibilityVerdict {
  eligible: boolean;
  summary: string;
  criteria: CriterionResult[];
}

export interface JobSummary {
  id: string;
  title: string;
  description: string;
  type: JobType;
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  deadline: string;
  isOpen: boolean;
  createdAt: string;
  companyId: string;
  companyName: string;
  preferenceMode?: RolePreferenceMode;
  hasJd?: boolean;
  profiles?: JobProfile[];
  rounds?: JobRound[];
  applicationCount?: number;
}

export interface StudentJob extends JobSummary {
  hasApplied: boolean;
  applicationStatus?: ApplicationStatus | null;
  deadlinePassed: boolean;
  eligibility: EligibilityVerdict | null;
}

export interface StudentApplication {
  id: string;
  status: ApplicationStatus;
  appliedAt: string;
  updatedAt: string;
  jobId: string;
  title: string;
  type: JobType;
  deadline: string;
  companyName: string;
  firstPreferenceProfileId?: string | null;
  firstPreferenceTitle?: string | null;
  secondPreferenceProfileId?: string | null;
  secondPreferenceTitle?: string | null;
}

export interface JobApplicant {
  id: string;
  status: ApplicationStatus;
  appliedAt: string;
  updatedAt: string;
  studentId: string;
  name: string;
  email: string;
  branch: string;
  cgpa: number;
  appliedCgpa?: number | null;
  backlogs: number;
  hasResume?: boolean;
  firstPreferenceProfileId?: string | null;
  firstPreferenceTitle?: string | null;
  secondPreferenceProfileId?: string | null;
  secondPreferenceTitle?: string | null;
}

export interface ApplicationEvent {
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  isOverride: boolean;
  note: string | null;
  at: string;
  actorName: string;
  actorRole: Role;
}

export interface JobFunnelStat {
  jobId: string;
  title: string;
  companyName: string;
  deadline: string;
  eligible: number;
  applied: number;
  shortlisted: number;
  interview: number;
  selected: number;
}

export interface RecruiterAnalytics {
  totals: {
    eligible: number;
    applied: number;
    selected: number;
  };
  perJob: JobFunnelStat[];
}

export interface BranchPlacementStat {
  branch: string;
  students: number;
  placed: number;
}

export interface OverrideAuditItem {
  id: string;
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  note: string;
  at: string;
  actorName: string;
  studentName: string;
  jobTitle: string;
}

export interface AdminAnalytics {
  overview: {
    students: number;
    companies: number;
    openJobs: number;
    applications: number;
    studentsPlaced: number;
  };
  perJob: JobFunnelStat[];
  byBranch: BranchPlacementStat[];
  overrides: OverrideAuditItem[];
}

export interface AdminStudentRow {
  id: string;
  name: string;
  email: string;
  branch: string;
  cgpa: number;
  backlogs: number;
  registrationNumber?: string | null;
  graduationYear?: number | null;
}

export interface AdminApplicationRow {
  id: string;
  status: ApplicationStatus;
  studentId?: string;
  hasResume?: boolean;
  studentName: string;
  jobTitle: string;
  companyName: string;
  firstPreferenceProfileId?: string | null;
  firstPreferenceTitle?: string | null;
  secondPreferenceProfileId?: string | null;
  secondPreferenceTitle?: string | null;
}

/* Query parameter contracts (agreed for Phase 3 & 4) */

export interface PaginationQuery {
  page?: number;
  limit?: number;
}

export interface JobsQuery extends PaginationQuery {
  search?: string;
  type?: JobType | '';
  status?: 'open' | 'closed' | '';
  sort?: 'deadline_asc' | 'deadline_desc' | 'created_desc';
}

export interface JobApplicantsQuery extends PaginationQuery {
  status?: ApplicationStatus | '';
  branch?: string;
  search?: string;
  sort?: 'applied_asc' | 'applied_desc' | 'cgpa_desc' | 'cgpa_asc';
}

export interface MyApplicationsQuery extends PaginationQuery {
  status?: ApplicationStatus | '';
}

export interface AdminApplicationsQuery extends PaginationQuery {
  status?: ApplicationStatus | '';
  search?: string;
}

export interface AdminStudentsQuery extends PaginationQuery {
  branch?: string;
  search?: string;
}

export interface AdminCgpaRequestsQuery extends PaginationQuery {
  status?: CgpaRequestStatus | '';
  search?: string;
}
