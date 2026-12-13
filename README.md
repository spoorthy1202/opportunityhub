# OpportunityHub — Placement & Internship Management Platform

Full-stack campus placement & internship management system built with **Next.js (TypeScript)**, **Express (TypeScript)**, and **PostgreSQL**.

> **Live Demo:** _Deploy in one click with [`render.yaml`](./render.yaml) (see [Deployment](#deployment)) and add your live URL here._

## System Architecture

```mermaid
flowchart LR
  Browser["Browser (Next.js App Router)"]
  subgraph Frontend["Frontend (:3000)"]
    UI["Role Dashboards (Student / Recruiter / Admin)"]
    ApiClient["API Client (in-memory access token + credentials: include)"]
  end
  subgraph Backend["Express API (:4000)"]
    MW["Helmet · Morgan · CORS · Cookie Parser · Rate Limiter"]
    Auth["JWT Auth + httpOnly Refresh Rotation + RBAC"]
    Domain["Eligibility Engine · Lifecycle State Machine · Pagination"]
    Storage["HMAC Signed-URL Storage (Local / S3-compatible contract)"]
  end
  DB[("PostgreSQL 16")]
  Disk[("Resume PDF Storage")]

  Browser --> UI --> ApiClient
  ApiClient -- "Bearer Access Token + httpOnly Refresh Cookie" --> MW
  MW --> Auth --> Domain --> DB
  ApiClient -- "PUT/GET Signed PDF URL" --> Storage --> Disk
```

## Entity-Relationship Diagram

```mermaid
erDiagram
  COMPANIES ||--o{ USERS : employs
  COMPANIES ||--o{ JOBS : posts
  USERS ||--o| STUDENT_PROFILES : has
  USERS ||--o{ REFRESH_TOKENS : owns
  USERS ||--o{ JOBS : creates
  USERS ||--o{ APPLICATIONS : submits
  JOBS ||--o{ APPLICATIONS : receives
  APPLICATIONS ||--o{ APPLICATION_EVENTS : logs
  USERS ||--o{ APPLICATION_EVENTS : triggers

  COMPANIES {
    uuid id PK
    text name UK
    timestamptz created_at
  }
  USERS {
    uuid id PK
    text email UK
    text password_hash
    text name
    user_role role
    uuid company_id FK
    timestamptz created_at
  }
  STUDENT_PROFILES {
    uuid user_id PK,FK
    text branch
    numeric cgpa
    integer backlogs
    text resume_key
    timestamptz updated_at
  }
  JOBS {
    uuid id PK
    uuid company_id FK
    uuid created_by FK
    text title
    text description
    job_type type
    numeric min_cgpa
    integer max_backlogs
    text[] allowed_branches
    timestamptz deadline
    boolean is_open
    timestamptz created_at
  }
  APPLICATIONS {
    uuid id PK
    uuid job_id FK
    uuid student_id FK
    application_status status
    text resume_key
    timestamptz created_at
    timestamptz updated_at
  }
  APPLICATION_EVENTS {
    uuid id PK
    uuid application_id FK
    application_status from_status
    application_status to_status
    uuid actor_id FK
    boolean is_override
    text note
    timestamptz created_at
  }
  REFRESH_TOKENS {
    uuid id PK
    uuid user_id FK
    text token_hash UK
    timestamptz expires_at
    boolean revoked
    timestamptz created_at
  }
```

## Application Lifecycle

```mermaid
stateDiagram-v2
  [*] --> applied : Student applies (or Admin override)
  applied --> shortlisted : Recruiter / Admin
  shortlisted --> interview : Recruiter / Admin
  interview --> selected : Recruiter / Admin

  applied --> rejected : Recruiter / Admin
  shortlisted --> rejected : Recruiter / Admin
  interview --> rejected : Recruiter / Admin

  applied --> withdrawn : Student (before deadline)
  shortlisted --> withdrawn : Student (before deadline)
  interview --> withdrawn : Student (before deadline)

  selected --> [*]
  rejected --> [*]
  withdrawn --> [*]
```

Admins can force any transition (including out of terminal states) with `override: true` and a mandatory reason note; every change is recorded in `application_events`.

## Quick Start with Docker Compose

Run PostgreSQL, the migrated & seeded API, and the Next.js frontend with one command:

```bash
docker compose up --build
```

- Frontend: http://localhost:3000
- API health check: http://localhost:4000/health
- Demo accounts (password: `Password@123`):
  - `admin@oh.dev`
  - `recruiter@oh.dev` (Acme Technologies)
  - `asha@oh.dev` (CSE, 8.7 CGPA, 0 backlogs — eligible)
  - `ben@oh.dev` (ECE, 7.1 CGPA, 1 backlog)
  - `chitra@oh.dev` (CSE, 6.4 CGPA, 0 backlogs — not eligible)

## Local Development (Without Docker)

1. Create a PostgreSQL database:
   ```bash
   createdb opportunityhub
   ```
2. Start the backend:
   ```bash
   cd backend
   cp .env.example .env        # edit DATABASE_URL and secrets
   npm install
   npm run db:migrate
   npm run db:seed             # demo accounts, password: Password@123
   npm run dev                 # http://localhost:4000
   ```
3. Start the frontend:
   ```bash
   cd frontend
   cp .env.local.example .env.local
   npm install
   npm run dev                 # http://localhost:3000
   ```

## Production Hardening & Security

- **XSS-resistant token architecture**: Refresh tokens are stored exclusively in an `httpOnly` cookie (`oh_refresh`, `Path=/auth`, configurable `Secure` + `SameSite`) and hashed with SHA-256 in PostgreSQL. Access tokens live strictly in browser memory (never in `localStorage`). Refresh token reuse revokes all active sessions for the user.
- **Brute-force protection**: `/auth/login` and `/auth/register` are guarded by `express-rate-limit` (default 10 requests / 15 minutes per IP, configurable via `LOGIN_RATE_LIMIT_MAX` and `LOGIN_RATE_LIMIT_WINDOW_MS`).
- **HTTP security headers & logging**: `helmet` sets security headers (`X-Content-Type-Options`, `X-Frame-Options`, `CSP`, hides `X-Powered-By`) and `morgan` provides structured request logging (`combined` in production, `dev` locally, disabled during tests).
- **Concurrency-safe application inserts**: Concurrent `POST /jobs/:id/apply` and admin override requests catch PostgreSQL unique-violation (`23505`) errors and return a clean `409 Conflict` instead of a `500`.
- **Consistent pagination**: All list endpoints (`GET /jobs`, `GET /applications/mine`, `GET /jobs/:id/applications`, `GET /admin/students`, `GET /admin/applications`) support `?page=1&limit=20` (max `limit=100`) and return `{ data, pagination: { page, limit, total, totalPages } }`.
- **SQL / TypeScript eligibility parity**: `ELIGIBILITY_SQL_PREDICATE` in `routes/analytics.ts` is cross-checked against `evaluateEligibility()` in integration tests across CGPA boundaries, backlog boundaries, branch whitespace/casing, and open-to-all jobs.

## Known Design Limitations

- **Self-reported academic credentials**: `POST /auth/register` and `PUT /students/me` accept client-supplied `cgpa`, `backlogs`, and `branch` values without external verification. In a real campus deployment, academic records should be synced read-only from the university registrar/ERP system or locked behind a placement-admin verification workflow before students can apply.
- **Local disk resume storage**: `services/storage.ts` uses HMAC-signed local URLs with the exact same 3-step presigned contract as S3/GCS (`sign -> direct PUT -> confirm`, and short-lived signed `GET`). In production across multiple containers, swap `createSignedUrl` for `@aws-sdk/s3-request-presigner`.

## Testing & CI

- **Backend unit tests** (eligibility, lifecycle state machine, pagination, auth/RBAC middleware, signed-URL storage):
  ```bash
  cd backend && npm run test:unit
  ```
- **Backend integration tests** (`supertest` against PostgreSQL — Helmet headers, httpOnly cookie rotation & theft detection, login rate limiting, cross-company RBAC, apply rules, concurrent apply 409 race test, lifecycle & admin overrides, pagination, and SQL vs TS eligibility parity):
  ```bash
  cd backend && npm run test:integration
  ```
- **Frontend component & API client tests** (Vitest + React Testing Library):
  ```bash
  cd frontend && npm test
  ```
- **GitHub Actions CI** ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) runs typecheck, builds, unit tests, PostgreSQL-backed integration tests, and frontend component tests on every push and pull request.

## Deployment

### One-Click Render Blueprint

This repository includes [`render.yaml`](./render.yaml) defining a managed PostgreSQL database, the Express API service, and the Next.js frontend service:

1. Push this repository to GitHub.
2. In [Render](https://render.com), choose **New → Blueprint** and connect the repository.
3. Fill in the two cross-service URLs when prompted:
   - `CORS_ORIGIN` on `opportunityhub-api`: your deployed frontend URL (e.g. `https://opportunityhub-web.onrender.com`)
   - `PUBLIC_API_URL` on `opportunityhub-api` and `NEXT_PUBLIC_API_URL` on `opportunityhub-web`: your deployed API URL (e.g. `https://opportunityhub-api.onrender.com`)
4. Render automatically provisions PostgreSQL, runs migrations + seed, sets `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, `TRUST_PROXY=1`, and generates strong JWT/upload signing secrets.

## Code Map

| Feature | Files |
|---|---|
| Role-based dashboards & pagination UI | `frontend/src/app/{student,recruiter,admin}/page.tsx`, `components/RoleGuard.tsx`, `components/Pagination.tsx` |
| Eligibility engine & SQL parity | `backend/src/services/eligibility.ts`, `backend/src/routes/analytics.ts` |
| Application lifecycle, concurrency & overrides | `backend/src/services/applications.ts`, `backend/src/routes/applications.ts` |
| JWT, httpOnly refresh rotation, rate limiting, RBAC | `backend/src/utils/jwt.ts`, `middleware/auth.ts`, `middleware/rateLimit.ts`, `routes/auth.ts` |
| Resume upload via signed URL | `backend/src/services/storage.ts`, `routes/uploads.ts`, `frontend/src/lib/api.ts` |
| Integration & unit test suites | `backend/src/tests/integration.test.ts`, `backend/src/**/*.test.ts`, `frontend/src/**/*.test.ts*` |
| Containers & CI/CD | `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `render.yaml`, `.github/workflows/ci.yml` |
