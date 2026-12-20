# OpportunityHub

OpportunityHub is a full-stack university campus placement and internship management system built with **Next.js (App Router)**, **React**, **TypeScript**, **Express**, and **PostgreSQL**.

It replaces ad-hoc spreadsheets and email threads with dedicated workspaces for **students**, **recruiters**, and **placement administrators**, enforcing academic eligibility rules, role-preference constraints, immutable application snapshots, audited lifecycle transitions, and administrator-controlled CGPA verification.

---

## Key Capabilities

### Students
- **Opportunity discovery & eligibility evaluation:** Browse open full-time placement and internship drives with search, role-type filters, sorting, and server-side pagination. Each drive evaluates CGPA, active backlog limits, and allowed engineering branches before application submission. *(Graduation year is stored as profile metadata and is not currently an eligibility predicate.)*
- **Multi-profile drives & ranked preferences:** Inspect drive descriptions, multiple job profiles with per-profile CTC or monthly stipend (distinguishing undisclosed compensation from explicit values), ordered selection rounds (including TBA schedules), and attached JD PDFs. Submit one application per drive with single or ranked 1st/2nd role preferences according to the drive's rules.
- **Application tracking & withdrawal:** Track statuses (`applied`, `shortlisted`, `interview`, `selected`, `rejected`, `withdrawn`), view full chronological status history, inspect the exact resume PDF snapshot submitted with each application, and withdraw active applications before the deadline.
- **Verified CGPA change requests:** Verified CGPA is read-only on the student profile. Students submit CGPA update requests with a reason and optional private supporting academic PDF, see a clear **"CGPA change in progress"** state while their existing verified CGPA stays active for eligibility, and can withdraw pending requests or inspect administrator review notes.

### Recruiters
- **Drive authoring & safe post-publication editing:** Publish single- or multi-profile placement and internship drives with compensation, ordered selection schedules, eligibility cutoffs, preference modes (`none`, `single`, `ranked_two`), and JD PDFs. Once applications exist, edits cannot delete referenced profiles, replace a single-profile drive's profile, or alter the preference mode or opportunity type.
- **Company-isolated applicant management:** Review applicants only for the recruiter's own company, filter by branch/status/search, sort deterministically by application time or verified CGPA, inspect submitted resume snapshots and ranked role preferences, and move candidates along valid lifecycle transitions.
- **Strict privacy boundary:** Recruiters see only verified student CGPAs (plus historical `appliedCgpa` when a student's verified CGPA changed after applying) and have zero API or UI access to pending CGPA requests, reasons, admin notes, or private academic documents.

### Placement Administrators
- **Campus-wide analytics & audit trail:** Monitor total students, distinct placed students, branch-wise placement rates, per-drive funnels, and administrative override history computed from live relational data.
- **CGPA approval queue:** Review pending, approved, rejected, and withdrawn CGPA requests with search (name, email, registration number), status filters, private supporting PDF inspection, optional approval notes, and mandatory rejection reasons. Approval atomically updates `student_profiles.cgpa` and resolves the request in one transaction.
- **Operational overrides & recruiter provisioning:** Extend deadlines, open/close drives, provision company recruiter accounts, apply on behalf of students with mandatory audit notes, and force status overrides with audited reasons.

---

## Application Preview

*Screenshots captured from the local `opportunityhub_demo` synthetic dataset (250 fictional students, 20 companies, 28 recruiters, 40 drives, 62 job profiles, 619 applications, and 37 CGPA change requests). Additional views are stored in [`docs/screenshots/`](docs/screenshots/).*

### Placement Cell Overview & Branch Analytics
![Placement Cell Administration overview showing 250 students across 8 branches, 20 companies, and 40 drives](docs/screenshots/08-admin-overview.png)

### Multi-Profile Placement Drive Details
![Multi-profile placement drive modal showing job profiles with CTC, ordered selection rounds, and JD PDF](docs/screenshots/03-student-drive-details.png)

### Student Verified CGPA & Pending Change Request
![Student profile showing read-only Verified CGPA and a pending CGPA change request in progress](docs/screenshots/05-student-cgpa-pending.png)

### Administrator CGPA Approval Queue
![Admin CGPA Change Requests queue with pending count, supporting PDF inspection, and approve/reject actions](docs/screenshots/09-admin-cgpa-requests.png)

### Recruiter Applicant Pipeline & Ranked Preferences
![Recruiter applicants table showing verified CGPA, ranked 1st and 2nd role preferences, and submitted resume snapshots](docs/screenshots/07-recruiter-applicants.png)

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | Next.js 14 (App Router, standalone output), React 18, TypeScript, CSS design tokens (`Newsreader`, `IBM Plex Sans`, `IBM Plex Mono`) |
| **Backend** | Node.js 24 LTS (`.nvmrc`), Express 4, TypeScript, Zod validation, `bcryptjs`, `jsonwebtoken`, `helmet`, `express-rate-limit` |
| **Database** | PostgreSQL 16 (`pg` connection pool, SQL migrations in `backend/src/db/schema.sql`, explicit row locking & check/partial unique constraints) |
| **Document Storage** | Pluggable storage adapter (`local` HMAC-signed disk storage for local dev/CI; `@aws-sdk/client-s3` + presigned URLs for private S3-compatible buckets) |
| **Testing & CI** | Node test runner + Supertest (backend unit & PostgreSQL integration), Vitest + React Testing Library (frontend unit), Playwright (browser E2E), GitHub Actions |

---

## Architecture & Data Model

### System Architecture

```mermaid
flowchart LR
  Browser["Browser (Student / Recruiter / Admin)"]
  Vercel["Next.js Frontend (Vercel)\nApp Router + /api/* Same-Origin Rewrite"]
  API["Express API (Render)\nJWT + Refresh Rotation + CSRF + Zod"]
  PG[("PostgreSQL 16\nRow-Locked Transactions & Audit Trail")]
  S3[("Private Object Storage (S3 / R2)\nWrite-Once Staging -> Immutable PDFs")]

  Browser -- "HTTPS (Same-Origin /api/* + httpOnly Cookie)" --> Vercel
  Vercel -- "Server-to-Server Proxy" --> API
  API -- "Parameterized SQL / withTx()" --> PG
  API -- "Presigned PUT / ETag-Pinned Copy / Signed GET" --> S3
  Browser -. "Direct Presigned PDF Upload & Download" .-> S3
```

### Database Schema (ER Diagram)

```mermaid
erDiagram
  companies ||--o{ users : employs
  companies ||--o{ jobs : posts
  users ||--o| student_profiles : has
  users ||--o{ refresh_tokens : holds
  users ||--o{ jobs : creates
  jobs ||--o{ job_profiles : offers
  jobs ||--o{ job_rounds : schedules
  jobs ||--o{ applications : receives
  users ||--o{ applications : submits
  applications ||--o{ application_events : logs
  users ||--o{ cgpa_change_requests : requests
  users ||--o{ cgpa_change_requests : reviews

  companies {
    uuid id PK
    text name UK
  }
  users {
    uuid id PK
    text email UK
    text role
    uuid company_id FK
  }
  student_profiles {
    uuid user_id PK
    text registration_number UK
    text branch
    int graduation_year
    numeric cgpa
    int backlogs
    text resume_key
  }
  jobs {
    uuid id PK
    uuid company_id FK
    text title
    text type
    numeric min_cgpa
    int max_backlogs
    text[] allowed_branches
    timestamptz deadline
    boolean is_open
    text preference_mode
    text jd_key
  }
  job_profiles {
    uuid id PK
    uuid job_id FK
    text title
    text compensation
    int sort_order
  }
  job_rounds {
    uuid id PK
    uuid job_id FK
    text name
    timestamptz scheduled_at
    int sort_order
  }
  applications {
    uuid id PK
    uuid job_id FK
    uuid student_id FK
    text status
    text resume_key
    numeric cgpa_snapshot
    uuid first_preference_profile_id FK
    uuid second_preference_profile_id FK
    text first_preference_title_snapshot
    text second_preference_title_snapshot
  }
  application_events {
    uuid id PK
    uuid application_id FK
    text from_status
    text to_status
    uuid actor_id FK
    boolean is_override
    text note
  }
  cgpa_change_requests {
    uuid id PK
    uuid student_id FK
    numeric previous_cgpa
    numeric requested_cgpa
    text reason
    text document_key
    text status
    uuid reviewed_by FK
    text review_note
  }
```

### CGPA Change Approval Workflow

```mermaid
sequenceDiagram
  actor Student
  participant API as Express API
  participant DB as PostgreSQL
  actor Admin as Placement Admin

  Student->>API: POST /cgpa-requests (requestedCgpa, reason, optional documentKey)
  API->>DB: Lock student_profiles FOR UPDATE + verify no pending request
  DB-->>API: Insert cgpa_change_requests (status='pending', previous_cgpa=verified)
  API-->>Student: 201 Created (Verified CGPA unchanged; "CGPA change in progress")

  Note over Student,DB: While pending, eligibility & recruiter views strictly use student_profiles.cgpa

  Admin->>API: POST /admin/cgpa-requests/:id/approve (optional note)
  API->>DB: BEGIN TX -> Lock student_profiles & request FOR UPDATE
  API->>DB: Check status='pending' & previous_cgpa == current verified CGPA
  API->>DB: UPDATE student_profiles SET cgpa = requested_cgpa
  API->>DB: UPDATE cgpa_change_requests SET status = 'approved', reviewed_by, reviewed_at
  DB-->>API: COMMIT (atomic)
  API-->>Admin: 200 OK (Eligibility immediately reflects updated verified CGPA; past applications preserve cgpa_snapshot)
```

---

## Security, Concurrency & Error Handling

- **Authentication & session hygiene:** Short-lived JWT access tokens are kept in browser memory (never `localStorage`). Refresh tokens are stored in `httpOnly` cookies (`SameSite=Lax` with configurable `COOKIE_PATH=/api/auth` for the Vercel same-origin proxy), hashed with SHA-256 in PostgreSQL, and rotated atomically under `FOR UPDATE`. Refresh-token reuse revokes the entire token family in a committed write before returning `401`.
- **CSRF & RBAC:** Cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) validate parsed `Origin`/`Referer` headers strictly against `CORS_ORIGIN` (with a custom header fallback when neither is present in production). Resource ownership is verified server-side on every route.
- **Private PDF upload pipeline:** Resumes, JD PDFs, and CGPA supporting documents use isolated prefixes (`staging/{resumes,jds,cgpa-docs}/*` -> `{resumes,jds,cgpa-docs}/*`). Uploads are write-once (`wx` locally; `If-None-Match: *` on S3), validated for `%PDF` magic bytes and 5 MB max size, and promoted via ETag-pinned copy (`CopySourceIfMatch`) to prevent overwrite races. Download URLs are short-lived and served with `Cache-Control: private, no-store`.
- **Transactional concurrency & locking:** Multi-step workflows coordinate through an acyclic row-locking order (`jobs` -> `student_profiles` -> `cgpa_change_requests`) to prevent deadlocks across concurrent applies, drive edits, resume confirmations, and CGPA approvals/withdrawals.
- **Standardized error responses & structured logging:** Every error returns `{ error, code, details?, requestId }` with semantic HTTP codes (`400`, `401`, `403`, `404`, `409`, `413`, `415`, `429`, `500`, `503`), PostgreSQL SQLSTATE translation, `X-Request-Id` correlation, and strict secret/PII redaction. See [`docs/error-handling.md`](docs/error-handling.md).
- **Documented design limitation:** Student self-registration (`POST /auth/register`) accepts initial academic values without university ERP integration; post-registration CGPA modifications require administrator approval through `/cgpa-requests`.

---

## API Overview

| Group | Endpoints |
| --- | --- |
| **Health** | `GET /health`, `GET /health/ready` |
| **Auth** | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` |
| **Student Profile** | `GET /students/me`, `PUT /students/me` *(branch & backlogs only; direct `cgpa` rejected with `400 CGPA_DIRECT_UPDATE_FORBIDDEN`)* |
| **CGPA Requests** | `POST /cgpa-requests`, `GET /cgpa-requests/mine`, `POST /cgpa-requests/:id/withdraw` |
| **Drives & Applicants** | `GET /jobs`, `POST /jobs`, `PATCH /jobs/:id`, `GET /jobs/:id/eligibility`, `POST /jobs/:id/apply`, `GET /jobs/:id/applications` |
| **Applications** | `GET /applications/mine`, `PATCH /applications/:id/status`, `GET /applications/:id/history`, `POST /applications/override` |
| **Analytics** | `GET /analytics/recruiter`, `GET /analytics/admin` |
| **Admin** | `POST /admin/recruiters`, `GET /admin/students`, `GET /admin/applications`, `GET /admin/cgpa-requests`, `GET /admin/cgpa-requests/:id`, `POST /admin/cgpa-requests/:id/approve`, `POST /admin/cgpa-requests/:id/reject` |
| **Uploads** | `POST /uploads/resume/sign`, `POST /uploads/resume/confirm`, `GET /uploads/resume/:studentId/url`, `POST /uploads/jd/sign`, `GET /uploads/jd/:jobId/url`, `POST /uploads/cgpa-doc/sign`, `GET /uploads/cgpa-doc/:requestId/url` |

---

## Local Development Setup

### Prerequisites
- **Node.js 24 LTS** (see [`.nvmrc`](.nvmrc))
- **PostgreSQL 16+** (or Docker Desktop for Compose)

### Option 1: Local Node + PostgreSQL

```bash
# 1. Configure environment files
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local

# 2. Install dependencies
npm --prefix backend install
npm --prefix frontend install

# 3. Create database, apply schema, and seed lightweight local data
createdb -U postgres opportunityhub
npm --prefix backend run db:migrate
npm --prefix backend run db:seed

# 4. Run backend (port 4000) and frontend (port 3000) in two terminals
npm --prefix backend run dev
npm --prefix frontend run dev
```

### Option 2: Rich University Demo Dataset (Isolated `opportunityhub_demo` DB)

To explore the platform populated with 250 synthetic students, 20 fictional companies, 28 recruiters, 40 drives, 62 job profiles, 619 applications, 37 CGPA change requests, and 279 generated PDFs without touching your primary `opportunityhub` database:

```bash
createdb -U postgres opportunityhub_demo
cd backend
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" UPLOAD_DIR=./uploads-demo npm run db:migrate
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" UPLOAD_DIR=./uploads-demo npm run db:seed-demo
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" UPLOAD_DIR=./uploads-demo npm run db:verify-demo
```

Designated demo accounts (default password `Password@123`, configurable via `DEMO_SEED_PASSWORD`):
- **Placement Admin:** `placement.admin@campus-demo.edu`
- **Recruiters (same company isolation demo):** `ananya.menon@kaveri-demo.example`, `rohan.desai@kaveri-demo.example` (Kaveri Cloud Systems); `vikram.kulkarni@aranya-demo.example` (Aranya Semiconductor)
- **Students:** `aarav.sharma@campus-demo.edu` (active, 8.92 CGPA), `meera.nair@campus-demo.edu` (pending CGPA request 7.82 -> 8.34), `karthik.reddy@campus-demo.edu` (approved CGPA 7.65 -> 8.22), `divya.krishnan@campus-demo.edu` (rejected CGPA request), `rohit.patel@campus-demo.edu` (limited eligibility)

### Option 3: Docker Compose

```bash
docker compose up --build
```

---

## Testing & Verification

```bash
# Backend typecheck, unit tests (33), and PostgreSQL integration tests (26)
npm --prefix backend run typecheck
npm --prefix backend run test:unit
DATABASE_URL="postgres://postgres:postgres@localhost:5432/opportunityhub_test" npm --prefix backend run test:integration

# Frontend typecheck, Vitest component tests (56), production build, and Playwright E2E (18)
npm --prefix frontend run typecheck
npm --prefix frontend run test
npm --prefix frontend run build
npm --prefix frontend run test:e2e
```

**Verification scope:**
- **GitHub Actions CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all backend unit & integration tests against **PostgreSQL 16**, frontend Vitest tests, Next.js standalone production build, and the Playwright E2E suite on every push and pull request.
- **S3 storage adapter** conditional uploads (`If-None-Match: *`) and ETag-pinned promotion (`CopySourceIfMatch`) are verified with mocked AWS SDK unit tests; live cloud bucket smoke testing happens upon cloud provisioning.

---

## Deployment

See [`deploy/README.md`](deploy/README.md) for the complete **Vercel + Render + Managed PostgreSQL 16 + S3-compatible storage** deployment guide, same-origin `/api/*` proxy configuration, environment variables, production admin bootstrapping (`bootstrapAdmin.js`), and optional hosted demo sandbox safeguards. Optional AWS EC2/RDS/S3 templates live under [`deploy/aws/`](deploy/aws/DEPLOYMENT_AWS.md).

---

## License

Licensed under the [MIT License](LICENSE).
