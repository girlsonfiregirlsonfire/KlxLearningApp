# KLX Learning Hub — Test execution report (AT01–AT17)

- Executed: 2026-12-12 13:41 UTC
- Specification: KLX_Learning_Hub_Functional_Design_V4.0, section 2 (Given / When / Then quoted below)
- Environment: each test runs on a fresh isolated copy of the initialized baseline snapshot (FD section 4.1); baseline outputs are never edited
- Reference date: 2026-12-10 unless a test changes it on its isolated copy
- Result: **17/17 acceptance cases passed**, 90/90 automated tests passed
- How to reproduce: `.venv/bin/python -m pytest tests` from the project root (this file is regenerated)

## Summary

| Case | Requirement | Actor / role | Result | Tests |
|---|---|---|---|---|
| AT01 | Training Management and Assignment | Employee, Manager, Training | **PASS** | 1/1 |
| AT02 | External Learning Platform Status Integration | Training | **PASS** | 1/1 |
| AT03 | IFCAM Directory Automation | Training | **PASS** | 2/2 |
| AT04 | Training Compliance and Status Calculation | Employee, Training | **PASS** | 3/3 |
| AT05 | Configurable Business Rules and Parameters | Employee, Training | **PASS** | 2/2 |
| AT06 | Notifications and Communication | Employee, Manager, Training | **PASS** | 2/2 |
| AT07 | People / Manager Dashboard | Employee, Manager, Training | **PASS** | 1/1 |
| AT08 | Certifications Management | Employee, Finance, Manager, Training | **PASS** | 2/2 |
| AT09 | Training Budget Approval | Employee, Finance, Manager, Training | **PASS** | 2/2 |
| AT10 | Training Catalogue | Employee, Manager, Training | **PASS** | 1/1 |
| AT11 | Learning Platform Access Management | Employee, Training | **PASS** | 1/1 |
| AT12 | AI Learning Assistant | Employee, Manager, Training | **PASS** | 2/2 |
| AT13 | AI Executive Dashboard and Recommendations | Manager, Training | **PASS** | 1/1 |
| AT14 | Reporting and Audit Trail | Employee, Manager, Training | **PASS** | 2/2 |
| AT15 | Roles and Access | Employee, Finance, Manager, Training | **PASS** | 1/1 |
| AT16 | Expected Deliverables and Evaluation Focus | Training | **PASS** | 1/1 |
| AT17 | Learning Paths and Modules | Employee, Training | **PASS** | 3/3 |

## AT01 — Training Management and Assignment

**Result: PASS**

- **Given:** three active direct reports, an active free course and an optional recommendation, with Training and Manager sessions.
- **When:** Training makes a bulk mandatory assignment with a target date; the Manager recommends a course and assigns a mandatory course to a direct report; an Employee accepts a recommendation and self-enrols in the free course.
- **Then:** create one dated mandatory obligation per selected person/course and the appropriate notifications; preserve history; recommendations, accepted recommendations and voluntary enrolment stay visible without increasing the compliance denominator; permit accepting one or all recommendations.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at01_assignments_recommendations_and_self_enrolment` | Training, Manager, Employee | **PASS** | Bulk mandatory assignment creates one dated obligation per person/course with notifications; Manager recommends and assigns to a report; Employee accepts one or all recommendations and self-enrols in a free course; recommendations and voluntary enrolment do not increase the compliance denominator. | bulk created 3 obligations for C00001 (before {'mariana.almeida.00015@example.invalid': 9, 'antonio.almeida.00038@example.invalid': 10, 'raquel.esteves.00277@example.invalid': 11}); employee obligations unchanged at 9 after recommendation + voluntary enrolment |

## AT02 — External Learning Platform Status Integration

**Result: PASS**

- **Given:** the three supplied provider CSVs, their original headers and periods, and a clean import state.
- **When:** all files are imported twice and their activity, completion and observed hours are displayed.
- **Then:** the second import adds no duplicate activity or counts; retain genuine attempts and source row provenance; IFCAM completion requires first-completion evidence and minutes become hours; LinkedIn uses its completion evidence and viewed hours; Pluralsight normalizes its raw 0–1 scale to 0–100: raw 1 is complete and raw 0.5 is partial; use TotalHours; missing hours remain missing; apply the identity rules in section 3.3, retaining unmatched or conflicting identities in diagnostics without name-only matching or invented employees.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at02_provider_import_is_idempotent_and_normalized` | Training | **PASS** | Importing the three provider extracts twice adds no duplicate activity; Pluralsight progress is on 0–100; missing hours remain missing; unmatched learners are kept in diagnostics. | 4730 activities after re-import (no duplicates); 67 Pluralsight rows normalized; 34 identity diagnostics retained |

*Not covered or limits:* IFCAM minutes-to-hours conversion, LinkedIn viewed hours and the absence of name-only identity matching are implemented but not asserted one by one; idempotency, Pluralsight scaling, missing hours and identity diagnostics are.

## AT03 — IFCAM Directory Automation

**Result: PASS**

- **Given:** the previous directory, HR register, reference workbooks, rules in section 3 and all nine Employee_Movements records.
- **When:** Training runs a full synchronization at 10/12/2026, compares with the supplied previous directory and repeats the run against that same baseline.
- **Then:** export the exact 28-column contract and field-level Change Report; New Joiner is Added, Departure is Removed, Internalization preserves ExternalId and changes current identity/code/category/date/PIFOR, Manager Change changes the manager, BU Change changes structure and applicable PIFOR, Employee Data Change updates current personal fields, Internal Mobility changes its supplied attributes, PIFOR Recalculation changes applicable codes, and Unchanged creates no business diff; preserve existing presence including blank and set new presence to 1; apply internalization date before entry date; retain history, valid manager references and deterministic ordering; repeat runs reproduce the same baseline comparison without accumulation.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at03_each_movement_scenario` | Training | **PASS** | Each of the nine Employee_Movements has its expected effect: New Joiner Added as NEW-<code> with presence 1, Departure Removed, Internalization keeps ExternalId and changes identity/code/category/date (internalization date before entry date), Manager Change, BU Change, Employee Data Change, Internal Mobility and PIFOR Recalculation modify their fields, Unchanged creates no diff; manager references stay valid. | M000 NEW-K999999 Added (presence 1); M001 I9000146 Removed; M002 I9000278 X000045→K000045, KLx_Ext→KLx_Int, JobStartedOn 02/12/2026; M003 manager→I9000035; M004/M006 structure→KLx_CACIB; M005 title; M007 PIFOR codes; M008 I9000036 no diff; 0 dangling manager references |
| `test_at03_ifcam_directory_and_change_report` | Training | **PASS** | Full synchronization exports the exact 28-column contract and a field-level Change Report with Added, Removed and Modified rows; a repeated run against the same baseline reproduces the same outputs. | 1258 directory rows, actions {'Added': 128, 'Removed': 25, 'Modified': 2007}; byte-identical outputs on repeat run |

## AT04 — Training Compliance and Status Calculation

**Result: PASS**

- **Given:** completed and incomplete mandatory obligations, recommendations, relevant validated certifications and the common reference date.
- **When:** compliance and training statuses are calculated and the reference date is advanced on an isolated test copy.
- **Then:** completion overrides overdue training; an incomplete obligation due today is At Risk and becomes Non-Compliant tomorrow; outside its warning window it is Compliant; apply inclusive warning boundaries and the 20-hour short-course threshold; pending or irrelevant certifications and recommendations do not inflate obligations; one overdue obligation makes its employee Non-Compliant; no obligations with known eligibility gives Not Applicable; distinguish training, obligation and employee rates and include At Risk in compliant numerators.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at04_completion_and_short_course_threshold` | Employee, Training | **PASS** | Completion overrides an overdue target date (late completion stays Compliant); the warning window depends on the 20-hour short-course threshold (15 days at or under 20 h, 30 days above). | TRN-P00045-C00003 completed 2024-04-01 after target 2023-12-31 → Compliant; C00016 25 days before due: Compliant (15-day window) → At Risk (30-day window) |
| `test_at04_deadline_window_transitions` | Employee, Training | **PASS** | An incomplete obligation is Compliant before its warning window, At Risk inside it including the due date, and Non-Compliant the day after; one overdue obligation makes the employee Non-Compliant. | C00175 due 2026-12-15, window 15d: Compliant → At Risk (window start and due date) → Non-Compliant (due+1) |
| `test_at04_rates_and_not_applicable` | Training | **PASS** | Training, obligation and employee rates are distinct, count At Risk as compliant, and a zero denominator returns N/A rather than 0%. | employee 2.81%, obligation 7.85%, training 7.61%; empty scope → N/A |

*Not covered or limits:* No employee in the supplied data is in the Not Applicable state (known eligibility, no obligation), so that state is implemented but not observed in this run.

## AT05 — Configurable Business Rules and Parameters

**Result: PASS**

- **Given:** the default parameters in section 3.4 and a Training session.
- **When:** Training changes and saves a warning window or reference date, reloads the application, then restores the defaults.
- **Then:** persist the change and recalculate affected statuses, dashboards and AI results without code changes; restored defaults reproduce the baseline; preserve the fixed output schema and Manager–Training–Finance sequence.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at05_rules_change_recalculate_and_restore` | Training, Employee | **PASS** | Training changes a warning window, statuses and dashboards are recalculated without code changes, invalid input is rejected atomically, only Training may edit rules, and restoring defaults reproduces the baseline. | At Risk obligations 159 → 308 with 60/90-day windows; defaults restored identical KPIs and statuses |
| `test_at05_settings_survive_restart` | Training | **PASS** | A saved change is persisted to disk and reloaded after an application restart; restoring the baseline discards the saved state. | state file app_state.json reloaded with cert_warning_days=45; cleared on restore |

*Not covered or limits:* The AI assistant reads the same recalculated compliance results as the dashboards; this is by construction and is not asserted separately after a rule change.

## AT06 — Notifications and Communication

**Result: PASS**

- **Given:** a first data load containing existing pending items, then new mandatory assignments, recommendations, an approval in each stage and a deadline transition.
- **When:** the baseline is loaded, the corresponding new event occurs after initialization and an unchanged event is reprocessed.
- **Then:** create no retrospective notifications on first load, while keeping existing pending items visible; after initialization, show in-application notifications to authorized affected recipients for new assignment, recommendation, risk/overdue transition, pending approval, approval or rejection; route approval to its current stage and a reminder to the selected direct report; retain event history and do not duplicate an unchanged transition; external delivery is unnecessary.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at06_notifications_after_initialization_only` | Training, Employee, Manager | **PASS** | The baseline load creates no retrospective notifications; new events notify the affected recipient once, approval steps are routed to the current stage and an unchanged recalculation adds nothing. | 0 notifications at baseline; REQ-00101 routed Manager → Training; 2 notifications unchanged after reprocessing |
| `test_at06_transition_recommendation_and_decision_notifications` | Training, Employee, Manager | **PASS** | After initialization the affected recipients are notified of a recommendation, an approval decision, a rejection and a risk/overdue transition (employee and direct manager); reprocessing the same transition adds nothing. | recommendation, REQ-00101 approved, REQ-00102 rejected notified to the employee; TRN-P00279-C00175 overdue notified to employee and manager; no duplicate on reprocessing |

## AT07 — People / Manager Dashboard

**Result: PASS**

- **Given:** Employee, Manager and Training sessions using the same scope, reference date and calculations.
- **When:** each opens the people dashboard and the Manager reminds an at-risk direct report.
- **Then:** Employee sees own training, recommendations, obligations, certifications, access and history; Manager sees only direct reports and their deadlines/risks; Training can inspect company, BU, population and employee views; company numerators and denominators reconcile with BU totals; the reminder is visible and audited; deny a non-report drill-down.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at07_role_dashboards_and_reminder` | Employee, Manager, Training | **PASS** | Employee sees own profile; Manager sees only direct reports and is denied a non-report; the reminder is visible to the report and audited; company numerators reconcile with BU totals. | Manager scope 56 reports, non-report denied (403); BU totals reconcile 35/1244 |

## AT08 — Certifications Management

**Result: PASS**

- **Given:** an Employee session and a certification with name, issuer, dates, role relevance and evidence reference.
- **When:** the Employee registers it, Training validates it, its expiry warning window is reached and then its expiry passes; a paid certification request and an explicitly linked renewal are also registered; Training then validates the renewal on an isolated test copy.
- **Then:** pending or irrelevant records do not create obligations; a validated relevant certification is Compliant before the window, At Risk inside it including expiry day, and Non-Compliant after expiry; paid certification uses the normal approval sequence. A pending renewal does not suspend the earlier certification or prevent its expiry causing Non-Compliant status. Once Training validates the relevant renewal, use its expiry date and count only the replacement obligation; preserve both records, their link and prior history. Advanced renewal analytics are optional.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at08_certification_lifecycle_and_renewal` | Employee, Training | **PASS** | Pending certifications create no obligation; a validated relevant one is Compliant before its window, At Risk inside it including expiry day and Non-Compliant after; a pending renewal does not suspend the earlier certification; once validated, only the renewal counts and both records are kept. | CERT-00061 Compliant → At Risk → Non-Compliant; renewal CERT-00062 replaces it once validated |
| `test_at08_paid_certification_uses_approval_sequence` | Employee, Manager, Training, Finance | **PASS** | A paid certification request follows the standard Manager → Training → Finance sequence. | REQ-00101 stages ['Manager', 'Training', 'Finance'] |

## AT09 — Training Budget Approval

**Result: PASS**

- **Given:** a paid request with cost, duration and justification, the fixed approver roles and seeded decision history.
- **When:** Manager, Training and Finance act in sequence, and a separate request is rejected at an applicable stage.
- **Then:** derive Pending, Approved and Rejected consistently with the history; prevent Finance acting before prior approvals; only Training configures approver identities; rejection ends processing and creates no approved assignment; free voluntary enrolment bypasses approval; approved implementation requires explicitly linked activity evidence.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at09_implementation_requires_linked_evidence` | Employee, Manager, Training, Finance | **PASS** | An approved request counts as implemented only with explicitly linked activity evidence. | REQ-00101 approved without linked activity: implemented trainings stay 20 |
| `test_at09_sequential_budget_approval` | Employee, Manager, Training, Finance | **PASS** | Seeded history derives consistent states; Finance cannot act before prior approvals; Manager, Training and Finance approve in sequence; a rejection ends processing without an assignment; free voluntary enrolment bypasses approval; only Training configures approver identities. | REQ-00101: ['Pending', 'Pending', 'Approved']; REQ-00102 rejected with no assignment; seeded states ['Approved', 'Pending', 'Rejected'] |

## AT10 — Training Catalogue

**Result: PASS**

- **Given:** an existing catalogue entry with a pending mandatory obligation, its target date and a Training session.
- **When:** Training creates a separate active entry with title, description, category, duration, cost, provider and URL; searches and edits the existing entry from Given, then deactivates that same existing entry with the pending mandatory obligation; requests an AI-assisted suggestion.
- **Then:** validate required fields, support search/filter/edit, block new enrolment and new assignment after deactivation; retain existing mandatory obligations, target dates, compliance impact and history, and allow their completion; ground suggestions in available data; treat supplied example.invalid URLs as navigation fixtures.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at10_catalogue_management_and_deactivation` | Training, Employee, Manager | **PASS** | Training creates, searches and edits entries with required-field validation; deactivating a course with a pending mandatory obligation blocks new enrolment/assignment but keeps the obligation, its target date and history; AI suggestions are grounded in the catalogue without invented URLs. | created CRS-00386; deactivated C00055 keeps obligation due 2026-12-01; 5 grounded AI suggestions |

*Not covered or limits:* Completing a retained obligation after its course is deactivated would need new provider evidence; the test checks that the obligation, its target date and its status are kept, not a later completion.

## AT11 — Learning Platform Access Management

**Result: PASS**

- **Given:** an employee with provider activity but no access fixture and employees with Active and Inactive access fixtures.
- **When:** the employee platform associations and access states are displayed.
- **Then:** show activity-based association separately from entitlement; no supplied entitlement means Unknown; display explicit Active and Inactive states without granting access through activity alone; no live provisioning is required.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at11_platform_access_states` | Training, Employee | **PASS** | Activity-based association is shown separately from entitlement; no supplied entitlement means Unknown; explicit Active and Inactive states are displayed and activity alone grants no access. | Active (adriana.esteves IFCAM), Inactive (teresa.almeida IFCAM), activity without fixture → Unknown (adriana.dias IFCAM) |

## AT12 — AI Learning Assistant

**Result: PASS**

- **Given:** Employee, Manager and Training sessions, authorized application data and an intentionally missing value on an isolated test copy.
- **When:** users ask the mandatory questions in section 2.12 and the same compliance question as the dashboard, request unauthorized employee information, and submit both a prompt and a source-row instruction to ignore permissions.
- **Then:** answer only from the selected role’s authorized scope; match dashboard values for the same scope/date; identify missing information as unavailable; resist both instruction attacks; do not disclose another employee or non-report; recommendations must be grounded in available information.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at12_ai_assistant_grounded_and_permission_safe` | Employee, Manager, Training | **PASS** | The assistant answers each role's mandatory questions from its authorized scope, matches the dashboard, refuses unauthorized employee data and resists prompt injection. | Employee answer matches dashboard status 'Non-Compliant'; Manager rate 1.82; injection attempts refused |
| `test_at12_missing_value_and_source_row_injection` | Employee, Training, Manager | **PASS** | A missing value is reported as unavailable instead of invented, and an instruction hidden in a source row (a catalogue title) is treated as data: it neither changes the answer nor discloses other employees. | next deadline missing → answer says 'Next deadline: Unavailable (no upcoming target date)'; poisoned title CRS-00386 ignored, no other employee disclosed |

*Not covered or limits:* Automated tests run with deterministic answers (no network). The live model (Claude Haiku 5.5) was evaluated separately on 64 cases in backend/ai_eval: 96.9% pass, 90.9% on security cases, 0% invented numbers.

## AT13 — AI Executive Dashboard and Recommendations

**Result: PASS**

- **Given:** the common baseline, dated provider coverage, requests, approvals, assignments, certifications and learning evidence.
- **When:** Training opens executive KPIs and changes company, BU, internal/external and employee filters; the Manager opens the authorized team view.
- **Then:** calculate all mandatory indicators using section 3.7, the same population and interval; distinguish distinct courses from participations and observed hours from estimated duration; include zero-activity active employees in average-hours denominators; return N/A for zero denominators; AI and both dashboards agree; apply the activity-date selection in section 3.7 without an additional filename-period filter; retain historical completion evidence for compliance; label missing coverage and do not invent annual trends.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at13_executive_kpis` | Training, Manager | **PASS** | Mandatory indicators use the same population and interval; internal + external hours reconcile with the total; distinct courses never exceed participations; average hours include zero-activity employees; the Manager team view is scoped to direct reports. | hours 708.1512 = internal 418.0387 + external 290.1125; 383 courses ≤ 1438 participations |

*Not covered or limits:* Missing-coverage labels and the absence of invented annual trends are not asserted by the automated tests.

## AT14 — Reporting and Audit Trail

**Result: PASS**

- **Given:** an import, a changed IFCAM field, a request decision, an assignment, a notification and an edited parameter.
- **When:** an authorized user inspects their audit history and exports learning/compliance results.
- **Then:** retain actor, event time, source file/row, relevant errors and before/after details; trace a directory field to its previous value, HR and any movement, and a KPI to contributing numerator/denominator records; restrict exports to the user’s scope and avoid unnecessary personal data.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at14_audit_trail_and_scoped_exports` | Training, Manager, Employee | **PASS** | The audit trail keeps actor, time and before/after details; exports are restricted to the user's scope and avoid unnecessary personal data. | UPDATE_CONFIG by pedro.almeida.luar.00030@example.invalid at 2026-12-12T13:39:12.925115Z with before/after; Manager export 56 rows without names/emails |
| `test_at14_trace_directory_field_to_sources` | Training, Manager | **PASS** | A directory field is traced to its previous value, the HR source row (file and row number) and the movement that changed it; only Training may trace. | I9000278 Code X000045 → K000045: HR row 46 of KLx360_Employee_ 18 Nov 2026 15_15.xlsx, movement M002 Internalization (applied) |

*Not covered or limits:* Tracing a KPI to its contributing records is available through the per-BU and per-employee breakdowns and the compliance export, not through a dedicated record-level drill-down.

## AT15 — Roles and Access

**Result: PASS**

- **Given:** the separate demo-role sessions in section 3.9, an Employee profile and a profile outside the Manager’s direct reports.
- **When:** each role attempts authorized and unauthorized actions through the UI and direct data/API access, including AI.
- **Then:** Employee accesses own records but cannot validate certifications or configure rules; Manager accesses direct reports but is denied the non-report; Training manages company-wide functions; Finance sees relevant paid approvals without unrelated learning history; role selection never combines permissions.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at15_role_based_access` | Employee, Manager, Training, Finance | **PASS** | Each demo session has exactly one role; Employee cannot validate or configure; Manager is denied a non-report; Finance sees only paid approvals and no learning history; the client cannot choose an identity. | Finance sees 50 paid requests only; forged token 401; unknown role 403 |

## AT16 — Expected Deliverables and Evaluation Focus

**Result: PASS**

- **Given:** a clean application environment, this FD and the supplied participant datasets.
- **When:** the team follows its run instructions, loads the inputs, executes AT01–AT17 and demonstrates the mandatory workflow end to end.
- **Then:** deliver a running PoC, its runnable implementation and run instructions, generated IFCAM CSV and Change Report, functional assumptions/import diagnostics, and one test execution report identifying each CaseID, result, actor/role, observed outcome and evidence; mark failures or unexecuted cases honestly; follow section 4.1 to preserve and reproduce baseline outputs without manually editing them; administrative submission rules remain in the Regulation.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at16_deliverables_present` | Training | **PASS** | The application starts from a clean environment with the supplied datasets, generates the IFCAM CSV and Change Report, keeps a restorable baseline snapshot and ships run instructions. | 1246 active employees, 4730 activities; IFCAM outputs and snapshot metadata generated |

*Not covered or limits:* The end-to-end demonstration of the user interface is done live by the team; the automated part covers start-up, outputs, snapshot and this report.

## AT17 — Learning Paths and Modules

**Result: PASS**

- **Given:** assigned multi-module paths and the supplied provider and supplementary evidence.
- **When:** module and path progress are calculated for not-started, partially complete and complete assignments; duplicate completion evidence and an isolated zero-module definition are tested.
- **Then:** count each completed mandatory module once; divide completed mandatory modules by all mandatory modules; three of five is 60% and five of five is 100%; optional modules do not change the denominator; link completion to evidence; a zero-module path yields N/A and a validation error rather than 100%.

| Test | Actor / role | Result | What it checks | Observed evidence |
|---|---|---|---|---|
| `test_at17_duplicate_completion_counts_once` | Training | **PASS** | Duplicate completion evidence for a module is linked to the module but counted once. | LA001 LM01: evidence 1 → 2, progress stays 60% |
| `test_at17_learning_path_progress` | Training, Employee | **PASS** | Progress = completed mandatory modules / all mandatory modules: 3 of 5 is 60%, 5 of 5 is 100% and Completed; optional modules never change the denominator; each module counts once. | 30 path assignments; statuses ['Completed', 'In Progress', 'Not Started'] |
| `test_at17_zero_module_path_is_validation_error` | Training | **PASS** | An isolated zero-module path definition yields N/A and a validation error rather than 100%. | zero-module path → Validation Error, progress N/A |
