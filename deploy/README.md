# OpportunityHub Deployment Guide

This guide covers deploying OpportunityHub using the primary target stack:

- **Frontend:** Vercel (Next.js 14 App Router, `frontend/` root directory)
- **Backend API:** Render Web Service (Express + TypeScript via [`render.yaml`](../render.yaml), `backend/` root directory)
- **Database:** Managed PostgreSQL 16 (Render PostgreSQL, Amazon RDS, or Neon/Supabase PostgreSQL 16)
- **Object Storage:** Persistent S3-compatible bucket for resumes, JD PDFs, and private CGPA supporting documents
- **CI:** GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) running PostgreSQL 16 backend integration tests, frontend Vitest unit tests, production build, and Playwright E2E tests

Optional AWS EC2/RDS/S3 configuration templates remain available under [`deploy/aws/`](aws/DEPLOYMENT_AWS.md), and local container configs are in [`docker-compose.yml`](../docker-compose.yml) and [`docker-compose.prod.yml`](../docker-compose.prod.yml).

> **Verification status:** Nothing in this repository has been deployed to cloud accounts yet. AWS S3 presigned URLs, conditional uploads (`If-None-Match: *`), and ETag-pinned promotion (`CopySourceIfMatch`) are verified via mocked AWS SDK unit tests in CI; live cloud bucket smoke verification must be performed once your bucket is provisioned.

---

## 1. Recommended Same-Origin API Proxy (Vercel -> Render)

### Why proxy `/api/*` through Vercel?

Refresh tokens are stored in an `httpOnly` cookie (`oh_refresh`). When a frontend on `*.vercel.app` calls an API on `*.onrender.com` directly, browsers treat `oh_refresh` as a **third-party cookie**, which Safari ITP and privacy-hardened browsers block or partition even with `SameSite=None; Secure`.

OpportunityHub solves this cleanly using Next.js `rewrites()` in [`frontend/next.config.mjs`](../frontend/next.config.mjs):

- Browser sends API calls to `/api/...` on the **same Vercel origin** (`https://your-app.vercel.app/api/auth/refresh`).
- Vercel proxies `/api/:path*` server-to-server to `${BACKEND_API_ORIGIN}/:path*`.
- The backend sets `oh_refresh` with **`HttpOnly; Secure; SameSite=Lax; Path=/api/auth`**.
- Existing `Origin` / `Referer` CSRF validation on `/auth/refresh` and `/auth/logout` stays strictly enforced against `CORS_ORIGIN=https://your-app.vercel.app` — no CSRF checks are weakened.

### Required Environment Variables

#### Vercel (`frontend/` root directory)

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `/api` |
| `BACKEND_API_ORIGIN` | `https://<your-render-api>.onrender.com` (server-only, no trailing slash) |

#### Render (`backend/` root directory via `render.yaml`)

| Variable | Value / Notes |
| --- | --- |
| `NODE_VERSION` | `24` (matches `.nvmrc` and CI) |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` (single reverse proxy hop on Render) |
| `DATABASE_URL` | Managed PostgreSQL 16 connection string |
| `DATABASE_SSL` | `require` (or `verify-full` + `DATABASE_SSL_CA_PATH` for RDS) |
| `JWT_ACCESS_SECRET` | Generated 32+ byte random secret |
| `JWT_REFRESH_SECRET` | Generated 32+ byte random secret |
| `UPLOAD_SIGNING_SECRET` | Generated 32+ byte random secret |
| `CORS_ORIGIN` | Exact Vercel origin, e.g. `https://opportunityhub.vercel.app` (no trailing slash) |
| `COOKIE_SECURE` | `true` |
| `COOKIE_SAME_SITE` | `lax` (when using Vercel `/api` proxy) |
| `COOKIE_PATH` | `/api/auth` (must match the `/api` rewrite prefix!) |
| `STORAGE_PROVIDER` | `s3` |
| `AWS_REGION` | Bucket region (e.g. `ap-south-1` or `auto` for R2) |
| `S3_BUCKET` | Private bucket name (block all public access) |
| `S3_ENDPOINT` | Blank for AWS S3; custom HTTPS endpoint URL for R2/MinIO |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Scoped bucket credentials (least-privilege policy in `deploy/aws/iam-s3-policy.json`) |

---

## 2. Object Storage Compatibility (Conditional Writes & ETag Promotion)

OpportunityHub protects uploaded PDFs against overwrite races using a two-step staging pipeline (`backend/src/services/storage.ts`):

1. Presigned `PUT` targets `staging/{resumes,jds,cgpa-docs}/<ownerId>/<uuid>.pdf` with `If-None-Match: *` (write-once).
2. On confirm/submit, the backend executes `HeadObject` -> `GetObject (Range: bytes=0-3, IfMatch: etag)` -> `CopyObject (CopySourceIfMatch: etag)` into an immutable confirmed key -> deletes the staging object.

| Provider | `If-None-Match: *` on PutObject | `CopySourceIfMatch` on CopyObject | Notes |
| --- | --- | --- | --- |
| **Amazon S3** | Supported natively | Supported natively | Primary recommended store; apply `deploy/aws/iam-s3-policy.json` and `deploy/aws/s3-cors.json`. |
| **Cloudflare R2** | Supported | Supported (verify on live bucket) | Set `S3_ENDPOINT=https://<accountid>.r2.cloudflarestorage.com`, `AWS_REGION=auto`; configure bucket CORS for your Vercel origin. |
| **MinIO / S3-compatible** | Supported on modern releases | Supported on modern releases | Set `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE=true`. |

> **Important:** After creating your production bucket, run a live smoke test uploading a resume, a JD PDF, and a CGPA supporting PDF and confirming download + upload-URL reuse rejection (`409` / `412`).

---

## 3. Production Initialization vs. Hosted Demo Sandbox

### Standard Production Setup (No Demo Accounts)

[`render.yaml`](../render.yaml) runs:

```sh
node dist/db/migrate.js &&
if [ -n "$BOOTSTRAP_ADMIN_EMAIL" ]; then node dist/db/bootstrapAdmin.js; fi &&
node dist/server.js
```

1. Set `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD` (min 12 chars) for the first deploy only.
2. Once the initial placement administrator is created, remove those three env vars from Render. `bootstrapAdmin.js` never overwrites an existing account's password.
3. **Never** set `ALLOW_DEMO_SEED=true` in a real production deployment.

### Initializing a Local Rich Demo Database (`opportunityhub_demo`)

To evaluate OpportunityHub locally with the full synthetic university dataset (250 students, 20 companies, 28 recruiters, 40 drives, 62 profiles, 619 applications, 37 CGPA requests, and 279 generated PDFs) without touching your regular `opportunityhub` database:

```bash
createdb -U postgres opportunityhub_demo
cd backend
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" UPLOAD_DIR=./uploads-demo npm run db:migrate
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" UPLOAD_DIR=./uploads-demo npm run db:seed-demo
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" UPLOAD_DIR=./uploads-demo npm run db:verify-demo
```

### Proposal for an Optional Public Portfolio Demo Sandbox

If you later choose to expose a public portfolio demo environment, treat it as an **isolated sandbox** completely separate from production:

- **Isolated DB & bucket:** Use a dedicated `opportunityhub_demo` database and dedicated demo S3 bucket/prefix with a 7-day lifecycle rule on `staging/*`.
- **Clear sandbox banner & synthetic disclaimer:** Explicitly indicate that all records are fictional demonstration data and may be reset periodically.
- **Credential & admin safety:** Do not reuse any real password; consider rotating/resetting the sandbox on a scheduled nightly job (`TRUNCATE` + `seedDemo.js`) so visitor edits or destructive actions never permanently corrupt the demo.
- **Upload & abuse controls:** Keep strict 5 MB PDF limits, `express-rate-limit` on `/uploads/*/sign` and `/auth/*`, and S3 bucket size/billing alarms.
- **Zero shared secrets:** Never share JWT secrets, DB credentials, or IAM keys between a public demo sandbox and a real deployment.
