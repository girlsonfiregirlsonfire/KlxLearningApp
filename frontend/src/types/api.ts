// Types alignés sur les réponses réelles du backend FastAPI (backend/app.py, workflows.py, compliance.py).

export type Role = 'Employee' | 'Manager' | 'Training' | 'Finance';
export const ROLES: Role[] = ['Employee', 'Manager', 'Training', 'Finance'];

/** Valeur numérique ou "N/A" quand le dénominateur est nul (section 3.7). */
export type Rate = number | 'N/A';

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
  job_title: string;
  team?: string;
  employee_type?: string;
  category?: string;
  role?: string;
  manager?: string;
  entry_date?: string;
  status: string;
  obligations_total: number;
  obligations_compliant: number;
  obligations_at_risk: number;
  obligations_non_compliant: number;
  next_deadline: string;
}

export interface Obligation {
  obligation_id: string;
  kind: 'training' | 'certification';
  course_or_cert_id: string;
  title: string;
  source: string;
  target_date: string;
  duration_hours: number | null;
  training_status: string;
  compliance_status: string;
  completion_date: string;
  late_completion: boolean;
}

export interface Assignment {
  AssignmentID: string;
  EmployeeEmail: string;
  CourseID: string;
  Title?: string;
  Type: 'Mandatory' | 'Recommended' | 'Voluntary' | string;
  AssignedDate: string;
  TargetDate: string;
  Status: 'Recommended' | 'Accepted' | string;
  RequestID?: string;
  Provenance: string;
}

export interface Certification {
  CertificationID: string;
  EmployeeEmail: string;
  Name: string;
  Issuer: string;
  ObtainedDate: string;
  ExpirationDate: string;
  RoleRelevant: boolean;
  ValidationState: 'Pending' | 'Validated' | 'Rejected' | string;
  ValidatedDate?: string;
  EvidenceReference: string;
  CostEUR: number;
  ReplacesCertificationID: string;
  Provenance: string;
}

export interface PlatformAccess {
  provider: string;
  activity_association: boolean;
  entitlement_state: 'Active' | 'Inactive' | 'Unknown' | string;
  renewal_date: string;
}

export interface LearningPathModule {
  module_id: string;
  course_id: string;
  mandatory: boolean;
  completed: boolean;
  evidence_count: number;
}

export interface LearningPathProgress {
  path_assignment_id: string;
  path_id: string;
  path_name: string;
  employee_email: string;
  mandatory_completed?: number;
  mandatory_total?: number;
  progress_percent: Rate;
  status: string;
  error?: string;
  modules?: LearningPathModule[];
}

export interface ActivityHistoryItem {
  provider: string;
  course_id: string;
  provider_content_id: string;
  title: string;
  activity_date: string;
  completion_date: string;
  is_completed: boolean;
  progress_percent: number | null;
  observed_hours: number | null;
  source: string;
}

export interface PersonProfile extends PersonItem {
  obligations: Obligation[];
  assignments: Assignment[];
  certifications: Certification[];
  platform_access: PlatformAccess[];
  learning_paths: LearningPathProgress[];
  history: ActivityHistoryItem[];
}

export interface BuCompliance {
  bu: string;
  active_employees: number;
  concerned_employees: number;
  compliant_employees: number;
  obligations_total: number;
  obligations_compliant: number;
  employee_compliance_rate: Rate;
  obligation_compliance_rate: Rate;
}

export interface KpiResponse {
  reference_date: string;
  interval: { start: string; end: string };
  active_headcount: number;
  training_requests: number;
  approved_requests: number;
  implemented_trainings: number;
  implementation_rate: Rate;
  training_status_counts: Record<string, number>;
  total_training_hours: number;
  average_training_hours: Rate;
  missing_hours_records: number;
  missing_date_records_excluded: number;
  distinct_courses: number;
  individual_participations: number;
  compliance: {
    obligation_compliance_rate: Rate;
    obligation_numerator: number;
    obligation_denominator: number;
    training_compliance_rate: Rate;
    training_numerator: number;
    training_denominator: number;
    employee_compliance_rate: Rate;
    employee_numerator: number;
    employee_denominator: number;
    by_bu: BuCompliance[];
  };
}

export interface CatalogueItem {
  CourseID: string;
  Title: string;
  Description?: string;
  Category: string;
  DurationHours: number | null;
  CostEUR: number;
  Provider: string;
  ProviderContentID?: string;
  ExternalURL: string;
  URLProvenance?: string;
  Active: boolean;
}

export interface ApprovalRecord {
  ApprovalID: string;
  RequestID: string;
  Sequence: number;
  Role: string;
  Decision: string;
  DecisionDate: string;
  Provenance: string;
}

export interface TrainingRequestItem {
  RequestID: string;
  EmployeeEmail: string;
  CourseID: string;
  CourseTitle?: string;
  RequestDate: string;
  CostEUR: number;
  Currency?: string;
  DurationHours?: number;
  Justification: string;
  CostCentre?: string;
  State: 'Pending' | 'Approved' | 'Rejected';
  current_stage: string | null;
  applicable_stages: string[];
  approvals: ApprovalRecord[];
  can_act: boolean;
}

export interface NotificationItem {
  notification_id: string;
  created_at: string;
  recipient_email: string;
  recipient_role: string;
  category: string;
  title: string;
  message: string;
  entity_id: string;
  read: boolean;
}

export interface AuditEvent {
  event_id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, any>;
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
  default_language: string;
}

export interface IfcamSummary {
  directory_count: number;
  change_report_count: number;
  actions: { Added: number; Removed: number; Modified: number };
  changes_sample: { ExternalId: string; Action: string; Field: string; Before: string; After: string }[];
  diagnostics: Record<string, any>[];
}

export interface AiAnswer {
  allowed: boolean;
  role: string;
  answer: string;
  llm_used: boolean;
  model?: string | null;
  grounded_data: Record<string, any>;
  language?: string;
  fallback_reason?: string;
}

export interface CatalogueSuggestion {
  allowed: boolean;
  query: string;
  explanation: string;
  llm_used: boolean;
  grounded_source: string;
  suggestions: (Partial<CatalogueItem> & Record<string, any>)[];
}

// --- Insights: mobilité, audit, météo, organigramme -------------------------------------------

export type Gender = 'Female' | 'Male' | '';

export interface MobilityCourse {
  pifor_code: string;
  course_id: string;
  title: string;
  duration_hours: number | null;
  is_new_requirement: boolean;
  status: 'missing' | 'assigned' | 'completed';
  completed_on: string;
  suggested_target_date: string;
  active_in_catalogue: boolean;
}

export type MobilityProfile = Record<'Employee Type' | 'Business Unit' | 'Role' | 'Team' | 'Job Title' | 'Manager' | 'Manager Email', string>;

export interface MobilityCase {
  movement_id: string;
  scenario: string;
  effective_date: string;
  upcoming: boolean;
  person_id: string;
  full_name: string;
  email: string;
  gender: Gender;
  before: MobilityProfile | null;
  after: MobilityProfile;
  new_manager_email: string;
  new_manager_name: string;
  new_requirements: string[];
  no_longer_required: string[];
  courses: MobilityCourse[];
  readiness_percent: number | null;
  missing_count: number;
  missing_hours: number;
  new_missing_count: number;
}

export interface MobilityResponse {
  reference_date: string;
  count: number;
  upcoming: number;
  missing_trainings: number;
  items: MobilityCase[];
}

export type Severity = 'critical' | 'major' | 'minor';
export type Verdict = 'ready' | 'weak' | 'gap';

export interface AuditFinding {
  severity: Severity;
  issue: string;
  person: string;
  email: string;
  obligation: string;
}

export interface AuditObligationRow {
  kind: string;
  id: string;
  title: string;
  source: string;
  target_date: string;
  training_status: string;
  compliance_status: string;
  verdict: Verdict;
  evidence: string;
  issue: string;
}

export interface AuditPerson {
  person_id: string;
  full_name: string;
  email: string;
  gender: Gender;
  team: string;
  bu: string;
  status: string;
  verdict: Verdict;
  obligations: AuditObligationRow[];
}

export interface AuditSimResult {
  seed: number;
  reference_date: string;
  population: number;
  sample_size: number;
  obligations_checked: number;
  tally: Record<Verdict, number>;
  score: number | null;
  grade: string;
  verdict: string;
  findings_by_severity: Record<Severity, number>;
  findings: AuditFinding[];
  people: AuditPerson[];
}

export type Weather = 'sunny' | 'partly' | 'rain' | 'storm' | 'none';

export interface ForecastWeek {
  week: number;
  start: string;
  end: string;
  deadlines: number;
  people_due: number;
  projected_rate: number | null;
  weather: Weather;
}

export interface ForecastGroup {
  group: string;
  people: number;
  obligations: number;
  current_rate: number | null;
  current_weather: Weather;
  on_time_rate: number;
  on_time_observed: number;
  avg_days_late: number | null;
  forecast: ForecastWeek[];
  final_rate: number | null;
  final_weather: Weather;
  trend: number | null;
  storm_week: number | null;
  headline: string;
}

export interface ForecastResponse {
  reference_date: string;
  group_by: 'team' | 'bu' | 'person';
  weeks: number;
  organization_on_time_rate: number;
  overall: ForecastGroup | null;
  groups: ForecastGroup[];
  method: string;
}

export interface OrgNode {
  person_id: string;
  full_name: string;
  email: string;
  job_title: string;
  team: string;
  bu: string;
  gender: Gender;
  is_active: boolean;
  reports_count: number;
  status: string | null;
}

export interface OrgChartResponse {
  chain: OrgNode[];
  focus: OrgNode;
  peers_count: number;
  reports_total: number;
  reports: OrgNode[];
  me: boolean;
}

export interface OrgSearchItem {
  full_name: string;
  email: string;
  job_title: string;
  team: string;
  gender: Gender;
}
