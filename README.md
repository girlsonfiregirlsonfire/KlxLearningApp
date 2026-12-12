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
