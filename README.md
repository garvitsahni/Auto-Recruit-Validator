# AutoRecruit Validator

**AI-assisted recruitment screening for IHMCL.** This is an internal tool that sits on top of an existing company job-posting portal and adds automated resume/application intake, deterministic eligibility verdicts, AI-assisted criteria matching, and a recruiter dashboard with a document viewer.

It is a solo intern-built, one-company internal system — not a multi-tenant SaaS product. There is no public candidate-facing surface here; every screen and endpoint is for internal recruiters, hiring managers, and admins.

---

## What it does

1. **A recruiter creates a job posting** with a unique posting code (e.g. `1900`) and either types in eligibility criteria or uploads the job advertisement PDF/DOCX — the AI service extracts structured hard/soft criteria from it automatically.
2. **The checklist gets locked.** Once locked, a versioned snapshot of the criteria is stored (`ChecklistVersion`) so later changes to the job don't silently rewrite how already-screened candidates were judged.
3. **Candidate data comes in bulk**, via an Excel export from the existing portal (reference numbers like `IHM/JA/1900/10001`) and/or a ZIP of candidate documents. Every reference number is validated for format and cross-checked against the job's posting code — and, before any AI resource is spent, checked for consistency across the Excel row, the filename, and the value printed inside the PDF form itself.
4. **Resumes/applications get parsed** (PDF/DOCX text extraction, OCR fallback for scans) into structured fields.
5. **Scoring is deterministic, not AI-guessed.** A candidate's eligibility verdict (`eligible` / `semi_eligible` / `not_eligible`) is computed by a pure rule-evaluation engine: hard requirement failures always disqualify; unverified citations or unconfirmed checks land a candidate in `semi_eligible` for a human to review; only fully-passed, fully-verified hard rules produce `eligible`. The LLM is used only for extracting criteria from a JD and generating supporting match evidence — never for the pass/fail decision itself.
6. **Recruiters review results** in a dashboard: bulk screening view, per-candidate manual review, an inline document viewer (DOCX auto-converted to PDF, cached), and the ability to override a verdict with a logged, permanent reason.

---

## Architecture

```
                ┌─────────────────────┐
                │   Existing Portal    │  (job postings, basic
                │   (out of scope)     │   application intake)
                └──────────┬───────────┘
                           │ Excel export / ZIP of documents
                           ▼
┌───────────────────────────────────────────────────────────────┐
│                        Backend (Node/Express)                  │
│  Auth · Jobs & Checklists · Bulk Import · Documents · Recruit.  │
│  Deterministic scoring · PostgreSQL (Prisma) · S3 storage       │
└───────────────────┬─────────────────────────────┬──────────────┘
                     │ HTTP                        │ signed streaming
                     ▼                              (never a raw S3 URL)
┌───────────────────────────────────┐               │
│      AI Service (Python/FastAPI)   │               │
│  JD → criteria extraction (LLM)    │               │
│  Candidate ↔ criteria evaluation   │               │
│  (LLM assist, not the verdict)     │               │
└───────────────────────────────────┘               │
                                                      ▼
                                        ┌───────────────────────────┐
                                        │   Frontend (React + Vite)  │
                                        │  Dashboard · Bulk Screening│
                                        │  Manual Review · Verify    │
                                        └───────────────────────────┘
```

The backend and AI service are separate processes talking over HTTP — the Node side never imports Python, and the AI service never touches Excel/the database directly. This keeps the LLM provider swappable and keeps the scoring logic testable in complete isolation from any network call.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite, React Router, lucide-react icons |
| Backend | Node.js + Express (REST), Zod validation, Prisma ORM |
| Database | PostgreSQL (SQLite for local dev, via a generated schema variant) |
| AI / parsing service | Python + FastAPI, Pydantic |
| LLM | Google Gemini (`google-genai` SDK), abstracted behind a single provider interface |
| File storage | AWS S3 (local mock available for dev) |
| Auth | JWT (access + refresh tokens, httpOnly cookie rotation) |
| PDF/DOCX handling | `pdfplumber` / `pdf-parse` for extraction, LibreOffice headless for DOCX→PDF |
| Excel handling | `exceljs` |
| Testing | Jest + Supertest (backend), pytest (AI service) |
| Containers | Docker, multi-stage builds (dev/production) for both services |

---

## Repository layout

```
AutoRecruit-Validator/
├── frontend/               React + Vite dashboard
│   └── src/
│       ├── pages/          Dashboard, BulkScreening, JobProfile, ManualReview, Verification
│       ├── components/     layout/ (AppLayout, Header, Sidebar) + shared UI
│       ├── services/api.js API client
│       └── data/mockData.js
│
├── backend/                 Node.js + Express API
│   ├── src/
│   │   ├── routes/          one file per resource
│   │   ├── controllers/     business logic (thin routes call these)
│   │   ├── middleware/      auth, rbac, validation, rate limiting, audit logging
│   │   ├── services/        excelImport, zipImport, aiServiceClient, storage (S3), email
│   │   ├── validators/      Zod schemas
│   │   └── config/          constants (verdict enum, reference-number pattern, etc.)
│   ├── prisma/               schema.prisma (Postgres) + generated SQLite variant for local dev
│   └── tests/                unit + integration (Jest)
│
├── ai-service/               Python + FastAPI
│   ├── app/
│   │   ├── main.py           app entrypoint, /health, /ready
│   │   ├── models/           Pydantic request/response + verdict shapes
│   │   ├── routers/          jd.py (POST /api/jd/parse), evaluate.py (POST /api/evaluate)
│   │   ├── services/         pdf_extract, jd_criteria, evaluator (LLM), fuzzy_match
│   │   └── verdict.py        deterministic ELIGIBLE/SEMI_ELIGIBLE/NOT_ELIGIBLE engine
│   └── tests/                unit (pytest)
│
└── README.md
```

---

## Getting started

### Prerequisites
- Node.js ≥ 20
- Python 3.12
- npm, pip

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env          # fill in JWT secrets, AI_SERVICE_URL, AWS creds if using real S3
npm run dev                    # spins up SQLite schema + starts the API on :3001
```

Key scripts:

| Script | What it does |
|---|---|
| `npm run dev` | Generates the local SQLite Prisma client and starts the dev server |
| `npm test` | Full Jest suite with coverage |
| `npm run test:unit` | Unit tests only |
| `npm run test:integration` | Pushes the SQLite schema, then runs integration tests |
| `npm run lint` / `lint:fix` | ESLint over `src/` |
| `npm run db:studio` | Opens Prisma Studio against the local SQLite DB |

In production, `DATABASE_URL` points at PostgreSQL and the standard `prisma/schema.prisma` is used instead of the SQLite variant.

### 2. AI Service

```bash
cd ai-service
python -m venv venv
source venv/bin/activate       # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env           # set GOOGLE_API_KEY, BACKEND_URL
uvicorn app.main:app --reload --port 8000
```

Run tests: `pytest tests/ -v`

`GET /health` is a static liveness check. `GET /ready` actually checks LLM connectivity (with a short cache so it doesn't hammer the provider on every probe) — use `/ready` for anything that needs to know the service can actually talk to Gemini right now.

### 3. Frontend

```bash
cd frontend
npm install
npm run dev                    # Vite dev server, default http://localhost:5173
```

`npm run build` produces a static `dist/` bundle; `npm run lint` runs oxlint.

### Running everything together
Each service currently runs independently (`backend/Dockerfile` and `ai-service/Dockerfile` both build dev/production images with health checks baked in). There's no root `docker-compose.yml` yet — for local development, run the three `dev` commands above in separate terminals, pointing the backend's `AI_SERVICE_URL` and the frontend's API base URL at each other's ports.

---

## Data model (high level)

All primary keys are UUIDs; all timestamps are `created_at`/`updated_at`. Semi-structured, frequently-changing data (requirements, parsed form data, rule results) is stored as JSONB rather than normalized into many extra tables — a deliberate choice, not an oversight.

- **User** — recruiter/admin/hiring-manager accounts, with refresh-token rotation.
- **Job** — posting code, requirements checklist (JSONB), lock state.
- **ChecklistVersion** — immutable snapshot of the rules at the moment a checklist is locked.
- **Application** — one per candidate, tied to a job by `referenceNumber` (e.g. `IHM/JA/1900/10001`), tracks its own processing status through validation → parsing → evaluation.
- **AiMatchResult** — the rule-by-rule results and final `Verdict` (`eligible` / `semi_eligible` / `not_eligible`) for an application, tied to the exact checklist version it was scored against. Overrides are recorded on the same row and mirrored into an append-only `OverrideHistory` table — nothing is ever silently overwritten.
- **Document** / **DocumentViewLog** / **DocumentNote** — uploaded files, an append-only audit trail of every time a document is viewed, and per-recruiter notes (each recruiter's note is its own row, not a shared field).
- **ImportBatch** / **FailedImport** — tracks a bulk Excel/ZIP import run and which rows failed, with why.

---

## API surface (backend)

| Area | Base path | Notes |
|---|---|---|
| Health | `GET /health` | No auth, used by load balancer/ECS |
| Auth | `/api/auth/*` | register, login, refresh, logout, profile |
| Jobs | `/api/jobs/*` | CRUD, JD PDF/DOCX upload → AI-extracted criteria, checklist locking + version history |
| Applications | `/api/jobs/:jobId/applications/*`, `/api/applications/:id/*` | list, bulk Excel import, bulk ZIP import, verdict override, trigger evaluation, import batch status |
| Documents | `/api/documents/:documentId/url` | Always goes through an access-control check — never a raw S3 URL |
| AI evaluation pipeline | `/api/recruitment/*` | JD upload, criteria update, candidate upload, evaluate, export results |

All authenticated endpoints check the requesting user's role server-side (`ADMIN` / `RECRUITER` / `HIRING_MANAGER`) — the frontend's UI restrictions are never trusted as the sole access control.

## API surface (AI service)

| Endpoint | Purpose |
|---|---|
| `GET /health` | Static liveness check |
| `GET /ready` | Confirms the configured LLM provider is actually reachable |
| `POST /api/jd/parse` | Upload a JD PDF, get back a job title + structured judging criteria |
| `POST /api/evaluate` | Given candidate profiles (already parsed on the Node side) + criteria, returns per-criterion LLM verdicts (`Match`/`Partial`/`No Match`/`Not Enough Info`) as supporting evidence for a recruiter — this is separate from and does not replace the deterministic eligibility verdict computed in `app/verdict.py`. |

---

## Security notes

- No raw S3 URLs are ever exposed to the frontend; all document access is streamed through an access-controlled endpoint and logged.
- PII (name, email, phone, etc.) is redacted before it ever reaches plain console logs.
- File uploads are allowlisted by type and size (Excel ≤10MB, ZIP ≤100MB, JD documents ≤10MB).
- All database access goes through Prisma's query builder — no raw, string-concatenated SQL.
- `.env` files, API keys, and AWS credentials are never committed; `.env.example` files ship with blank/placeholder values only.

---

## Status

This is an actively developed internship project. The PRD and Design Doc (not included in this repo) are the source of truth for product behavior — where a change conflicts with them or they don't cover a situation, that gets flagged rather than guessed at.
