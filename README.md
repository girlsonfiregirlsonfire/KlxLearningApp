# KLX Learning Hub — V4.0 PoC

Training management hub: FastAPI backend (`backend/`) and a React + Vite + Tailwind frontend (`frontend/`).
The functional reference is `KLX_Learning_Hub_Functional_Design_V4.0.docx` (acceptance cases AT01–AT17).

## Run

**1. Backend** (Python 3.12). Loads the 20 datasets from `data/` and writes the IFCAM outputs to `outputs/` at startup:

```bash
python -m venv .venv && .venv/bin/pip install -r requirements.txt
cd backend
../.venv/bin/python -m uvicorn app:app --port 8000
```

**2. Frontend** (Node 18+), in a second terminal:

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173
```

In development, Vite forwards `/api/*` to `http://127.0.0.1:8000` (`frontend/vite.config.ts`).
To call another backend host, set `VITE_API_BASE` (for example `VITE_API_BASE=http://host:8000 npm run dev`)
and add the frontend origin to the backend's `KLX_CORS_ORIGINS` variable (comma-separated).

## Sessions and roles (FD section 3.9)

The role selector in the header opens a demo session through `POST /api/session`. The server fixes the
identity for each role, and the frontend sends the returned token in the `X-Session-Token` header. A client
cannot choose an email, so roles are never combined.

| Role     | Demo identity                            |
|----------|------------------------------------------|
| Employee | adriana.esteves.00279@example.invalid    |
| Manager  | adriana.ramos.01875@example.invalid      |
| Training | pedro.almeida.luar.00030@example.invalid |
| Finance  | pedro.almeida.luar.00030@example.invalid |

`KLX_REQUIRE_TOKEN=1` turns off the legacy `?role=` query parameter, so only token sessions are accepted.

## Baseline and isolated tests (FD section 4.1)

As Training, **Isolated test copy** clones the initialized snapshot. Every role then works on that copy
(`?isolated=true`). **Restore baseline** discards the copy and regenerates the baseline outputs.

## Saved state

The backend saves the business-rules configuration and workflow data (catalogue, assignments, requests,
approvals, certifications, notifications, audit) to `state/app_state.json` after every successful change.
This state is reloaded on restart. Population, activities and the IFCAM directory are always recomputed
from `data/`. The isolated test copy is never saved, and **Restore baseline** deletes the saved file.

- `KLX_STATE_DIR` sets another location for the state file.
- `KLX_PERSIST=0` turns saving off.

## Dashboard column filters (Manager and Training)

Above the dashboard, **Filter by** has one menu per column: Business unit, Team, Employee type, Role, Job title and Manager.
- A menu only offers the values found in your own scope. For a Manager, these are their direct reports.
- Each value shows how many people have it.
- Several values in one column mean "any of them". Several columns mean "all of them".
- The filters apply to the KPIs, the charts, the employee list and the CSV export.
- A Manager cannot widen their scope with a filter.
- API: `GET /api/dashboard/filters`, plus `filters={"team":["..."]}` on `/api/kpis`, `/api/people` and `/api/export/compliance.csv`.

## Weekly data files (employee and training files)

These three files change every week. The app takes each new version, checks it and shows what changed before it is used.

**Two ways to bring a new file**
- *Training* role → **Employee files** tab → *Upload files* (several files at once is fine).
- Or drop the files in the inbox folder `data/inbox/` (change it with `KLX_INBOX_DIR`). The backend checks this folder every `KLX_IMPORT_INTERVAL_HOURS` hours (default 24; `0` turns it off). *Check inbox now* runs the same check at once.

**Training files** follow the same flow:
- *Snapshot* files: the new version replaces the one in use. These are the IFCAM training extract (`..._Extract_IFCAM...csv`, `;` separator), `Supplementary_Learning_Activity`, `Training_Catalogue`, `PIFOR_Course_Mapping` (.csv) and `IFCAM_PIFOR_Training_List` (.xlsx).
- *Period* exports: `LinkedIn_LearnerDetail_01Nov2026-30Nov2026.csv` and `Pluralsight_CourseSummary_202611.csv`.
  - The period is read from the file name.
  - A new period is **added** to the ones already imported, so the hours of each month add up.
  - A file for a period already imported replaces only that period.
  - A file whose period overlaps another one is rejected, because hours would be counted twice.
  - A Pluralsight file with rows for another month is rejected.
- Checks:
  - a file whose rows drop by more than 20% is rejected;
  - a completed training that disappears or is no longer completed is a warning, so it never goes in automatically;
  - courses or PIFOR rules removed are a warning.
- Catalogue:
  - a course created or edited in the application keeps the application version, and the preview says so;
  - a course missing from the new file stays, but inactive, so no assignment points to an unknown course.
- Training_Assignments, Training_Requests, Training_Approvals, Certifications, Learning_Path_Assignments and Platform_Access are managed inside the application. They are refused as imports, so work done in the application is never overwritten.
- The audit event is `IMPORT_TRAINING_FILE`. It records the learning records and the completions before and after the import.

**File names** must contain `KLx360_Employee` (.xlsx), `Employee_Contract_History` (.csv) or `Employee_Movements` (.csv). Put the extract date in the name (`25 Nov 2026`, `2026-11-25` or `20261125`). Without it, the file's own time is used.

**Checks on every file**
- Required columns present; the file can be read.
- Rejected: a file older than the one in use; a file where the headcount or the number of active people drops by more than 20% (a cut-off extract); in the movements file, a past movement that was changed or removed (the file must only grow).
- The same file twice is shown as *Already imported* and does nothing.

**What you see before import**: people added, removed and changed, field by field (before → after). The tool also checks that every row of the file is accounted for: compared, blank, without key or repeated. You can download all changes as CSV.

**Applying**
- The scheduled check applies a file on its own only when it has no error and no warning. Any other file waits in the tab, and the Training role gets a notification.
- On import, every population figure, dashboard and compliance status is recalculated from the new files. Assignments, approvals and settings are kept. The import is written to the audit trail with the change counts and the active headcount before and after.
- Movements dated on or before the HR extract date are already in the HR file and are not applied again. The same goes for a *New Joiner* who is already in the HR file. So no one is counted twice.

**Where files are kept**: `data/imports/` holds every applied version with its SHA-256 and a change report, plus `registry.json` (change it with `KLX_IMPORT_DIR`). These folders hold personal data and are in `.gitignore`.

## Insights: weather, mobility, audit simulator, org chart

All four use the same compliance calculation as the dashboards (same rules, same reference date). Code: `backend/insights.py`.

| Page | Roles | What it does |
|------|-------|--------------|
| **Compliance weather** | Employee, Manager, Training | Forecasts the obligation compliance rate week by week (4 to 12 weeks). Each unfinished training due in a week counts as missed with probability 1 − the group's on-time rate. That rate is observed on trainings already completed and pulled toward the scope average for small groups. ☀️ ≥ 90 %, ⛅ ≥ 80 %, 🌧 ≥ 65 %, ⛈ below. |
| **Mobility paths** | Employee (own), Manager (people moving to them or their reports), Training | For each row of the movements file (except departures), applies the PIFOR rules to the profile before and after the move. Lists the trainings of the new profile, marks the new ones, and shows what is done, assigned or still to do. **Send arrival kit** creates the missing mandatory assignments (deadline = start date + PIFOR deadline) and notifies the new manager. |
| **Audit simulator** | Manager (direct reports), Training | Draws a random sample. The same draw number always gives the same sample. It checks the evidence of each obligation: dated provider record, deadline met, certificate reference. Gives a score and an A–D grade, lists findings by severity and exports the audit pack as CSV. Each run is written to the audit trail. |
| **Org chart** | All roles | Manager chain, the person, and their direct reports, with avatars by gender from the HR file's `Gender` column. Names, titles and teams are visible to everyone; the compliance status only inside the session's RBAC scope. |

## Multilingual and voice assistant

- The assistant answers in the language of the question: **Tunisian Arabic (Derja)**, in Arabic letters or in Arabizi (`3`, `7`, `9`), Modern Standard Arabic, French, English, Brazilian or European Portuguese. A light detector (`backend/lang_detect.py`) gives the model a hint and returns `language` to the UI (right-to-left display, voice).
- The model writes its final reply between `<answer>` tags; only that part is shown and checked by the anti-hallucination number guard. Digits inside Arabizi words (`a7wel`, `3lech`) are not counted as figures.
- **Voice messages** work in every browser, Firefox included. The browser records the audio and the server transcribes it locally with Whisper (`faster-whisper`, model `small`, CPU, about 2–4 s for a short message). The language is detected automatically, among Arabic (Tunisian included), French, English and Portuguese: there is no language to choose. The audio never leaves the server. When the question was spoken, the answer is read aloud; every answer has a speaker button. The app says **Speak now** only once the microphone really produces sound (Firefox can take about 2 s to open it the first time, and words said earlier would be lost). On the server, a quiet recording is amplified before transcription, with the gain capped so that background noise is not turned into text. The microphone needs a secure page: `http://localhost` or `https://`. `KLX_STT_MODEL` sets the model (`tiny`, `base`, `small`, `medium`) or turns voice off (`none`). The model (about 460 MB) is downloaded on first start, then loaded in the background at each start.
- AI benchmark with this prompt (75 cases, Claude Haiku 5.5): 98.7 % pass, 0 % hallucination, 100 % security, p50 1.1 s.

## Column filters in every table

Every table has an Excel-style menu in each column header: sort ascending or descending, search, (Select all), one box per value with its row count, (Blanks), and "only" to keep a single value. As in Excel, each list shows only the values still visible with the other columns' filters. A line above the table shows how many rows are left and clears everything. Code: `frontend/src/components/ExcelTable.tsx`, used by the shared `Table` component.

On the dashboard, the "Filter by" bar above the KPIs still filters the whole dashboard on the server (KPIs, charts and table). The column menus filter and sort the table rows only.

## Tests (AT01–AT17)

```bash
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

Each test runs on a fresh isolated copy of the baseline, with outputs redirected to a temporary folder, so the
real `outputs/` and `state/` are never touched. The run writes the test execution report (AT16) to
`tests/report/test_execution_report.md`.

## Generated outputs

- `outputs/IFCAM_Generated_Directory.csv`: the 28-column directory (UTF-8 BOM, `;`, CRLF)
- `outputs/IFCAM_Change_Report.csv`: the field-level change report
- `outputs/baseline_snapshot_meta.json`: a summary of the baseline state

Training can also download both CSV files from **Rules, IFCAM & audit**.
