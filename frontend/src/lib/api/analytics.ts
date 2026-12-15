import type { AdminAnalytics, RecruiterAnalytics } from '@/types/domain';
import { api } from './client';

export function getRecruiterAnalytics(): Promise<RecruiterAnalytics> {
  return api<RecruiterAnalytics>('/analytics/recruiter');
}

export function getAdminAnalytics(): Promise<AdminAnalytics> {
  return api<AdminAnalytics>('/analytics/admin');
}
