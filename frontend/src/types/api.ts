export type Role = 'Employee' | 'Manager' | 'Training' | 'Finance';

export interface SessionState {
  role: Role;
  email: string;
  buFilter: string;
  isolated: boolean;
}

export interface PersonItem {
  person_id: string;
  full_name: string;
  email: string;
  primary_bu: string;
  status: string;
  obligations_total: number;
  obligations_compliant: number;
  obligations_at_risk: number;
  obligations_non_compliant: number;
  platform_access: Record<string, any>;
  assignments: any[];
}

export interface CatalogueItem {
  CourseID: string;
  Title: string;
  Description: string;
  Category: string;
  DurationHours: number;
  CostEUR: number;
  Provider: string;
  ProviderContentID?: string;
  ExternalURL: string;
  Active: boolean;
}

export interface TrainingRequestItem {
  RequestID: string;
  EmployeeEmail: string;
  CourseID: string;
  RequestDate: string;
  CostEUR: number;
  DurationHours: number;
  Justification: string;
  CostCentre?: string;
  Status: 'Pending' | 'Approved' | 'Rejected';
  current_stage?: string | null;
}

export interface BusinessRulesConfig {
  reference_date: string;
  interval_start: string;
  interval_end: string;
  short_course_max_hours: number;
  short_warning_days: number;
  long_warning_days: number;
  cert_warning_days: number;
  default_initial_deadline_days: number;
  include_at_risk_in_compliant: boolean;
  default_language?: string;
}
