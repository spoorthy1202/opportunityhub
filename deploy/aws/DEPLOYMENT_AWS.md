# OpportunityHub — Portable AWS Deployment Guide

> **Status:** optional alternative. The planned hosting setup is Vercel + Render (see [../README.md](../README.md)). Nothing in this guide has been deployed, and no AWS resources have been created for this project. The bucket policy, CORS and lifecycle files in this folder also apply when AWS S3 is used as the object store for the Render backend.

This guide documents how to deploy OpportunityHub onto AWS using your choice of compute topology (EC2 + Docker Compose, AWS Amplify + App Runner, ECS Fargate, etc.) while keeping PostgreSQL 16 (Amazon RDS) and PDF storage (Amazon S3) secure and portable.

> **Verification boundary:** Backend unit tests in this repository verify S3 presigning, `If-None-Match: *`, ETag-pinned verification, and `412` race handling against a **mocked S3 client**. Before going live, complete the **Live S3 & RDS Verification Checklist** at the end of this document against your actual AWS bucket and RDS instance.

---

## 1. Amazon RDS for PostgreSQL 16

1. Create a PostgreSQL **16** RDS instance in a private subnet (Block Public Access ON).
2. Keep `rds.force_ssl = 1` enabled (default on RDS PostgreSQL 16).
3. Download the official AWS RDS Global CA bundle (`global-bundle.pem`) into your backend container/host (e.g., `/app/certs/rds-global-bundle.pem`) and set:
   - `DATABASE_URL=postgres://<user>:<password>@<rds-endpoint>:5432/<db>`
   - `DATABASE_SSL=verify-full`
   - `DATABASE_SSL_CA_PATH=/app/certs/rds-global-bundle.pem`
4. Restrict the RDS security group inbound port `5432` strictly to your backend compute security group.

---

## 2. Amazon S3 Bucket for Resumes & Job Descriptions

OpportunityHub uses a two-prefix immutable upload model:
- Browser presigned `PUT` URLs are issued **only** for `staging/resumes/<studentId>/<uuid>.pdf` and `staging/jds/<companyId>/<uuid>.pdf`, signed with `If-None-Match: *` (write-once).
- On confirmation (`POST /uploads/resume/confirm`) or drive save (`POST /jobs`, `PATCH /jobs/:id`), the backend verifies `HeadObject` size (`<= 5 MB`), verifies `%PDF` magic bytes with `If-Match: <etag>`, and atomically copies (`CopyObject` with `CopySourceIfMatch: <etag>`) to an immutable confirmed key under `resumes/*` or `jds/*`.
- Confirmed keys never receive presigned `PUT` URLs, protecting application resume snapshots and JD PDFs from post-confirmation overwrites.

Configure your S3 bucket as follows:
1. **Block all public access:** ON.
2. **Default encryption:** SSE-S3 (AES-256) or SSE-KMS.
3. **CORS:** Apply [s3-cors.json](./s3-cors.json) after replacing `https://REPLACE_WITH_YOUR_FRONTEND_ORIGIN` with your exact HTTPS frontend origin.
4. **Lifecycle rule:** Apply [s3-lifecycle-staging.json](./s3-lifecycle-staging.json) to automatically expire abandoned `staging/` uploads after 1 day.
5. **IAM permissions:** Attach [iam-s3-policy.json](./iam-s3-policy.json) (after replacing `REPLACE_WITH_YOUR_BUCKET_NAME`) to your backend compute **IAM Instance Profile / Task Role** (avoid long-lived static AWS access keys). Notice `s3:DeleteObject` is intentionally **not** granted on `resumes/*` or `jds/*`.

---

## 3. Required Production Environment Variables

### Backend (`backend`)

| Variable | Required | Example / Production Value | Notes |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | `production` | Enables production logging, secure cookie defaults, and demo-seed refusal guard. |
| `PORT` | No | `4000` | Port Express listens on. |
| `DATABASE_URL` | Yes | `postgres://user:pass@rds-host:5432/opportunityhub` | RDS PostgreSQL 16 connection string. |
| `DATABASE_SSL` | Yes (RDS) | `verify-full` | Use `verify-full` with AWS RDS CA bundle (`require` skips cert hostname verification). |
| `DATABASE_SSL_CA_PATH` | Recommended | `/app/certs/rds-global-bundle.pem` | Path to AWS RDS CA bundle PEM file. |
| `JWT_ACCESS_SECRET` | Yes | *(>= 32 random bytes)* | Generate with `openssl rand -hex 32`. Never commit. |
| `JWT_REFRESH_SECRET` | Yes | *(>= 32 random bytes)* | Distinct from `JWT_ACCESS_SECRET`. |
| `UPLOAD_SIGNING_SECRET` | Yes | *(>= 32 random bytes)* | Required by schema (used for local provider; keep strong random value). |
| `STORAGE_PROVIDER` | Yes | `s3` | Enables `@aws-sdk/client-s3` presigned URLs and disables `/uploads/local`. |
| `AWS_REGION` | Yes (S3) | `ap-south-1` | Region of your S3 bucket. |
| `S3_BUCKET` | Yes (S3) | `my-opportunityhub-pdfs` | Private S3 bucket name. |
| `PUBLIC_API_URL` | Yes | `https://api.yourdomain.edu` | Public HTTPS base URL of the backend API. |
| `CORS_ORIGIN` | Yes | `https://placements.yourdomain.edu` | Exact HTTPS frontend origin (no trailing slash). |
| `COOKIE_SECURE` | Yes | `true` | Must be `true` over HTTPS (required when `COOKIE_SAME_SITE=none`). |
| `COOKIE_SAME_SITE` | Yes | `lax` or `none` | Use `lax` if frontend & API share a site/origin; use `none` across separate origins. |
| `TRUST_PROXY` | Yes | `1` | Set to proxy hop count (`1` behind ALB / Caddy / Nginx / CloudFront / App Runner). |
| `LOGIN_RATE_LIMIT_MAX` | No | `10` | Max login attempts per IP per window. |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | No | `900000` | Rate-limit window in ms (15 minutes). |

### Frontend (`frontend`)

| Variable | Required | Example / Production Value | Notes |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | Yes (build-time) | `https://api.yourdomain.edu` | Must be supplied during `npm run build` / Docker build so client bundles call the production API. |
| `PORT` | No | `3000` | Port used by `node scripts/start-standalone.mjs` / `frontend/Dockerfile`. |

---

## 4. Production Database Initialization (No Demo Accounts)

**Never** run `seed.js` in production (`seed.js` automatically refuses to run when `NODE_ENV=production`). Instead, run these two idempotent commands once against your RDS database from a secure task/host inside your VPC:

```bash
# 1. Apply schema (non-destructive & idempotent)
node dist/db/migrate.js

# 2. Create ONLY the initial Placement Cell Admin account (password >= 12 chars)
BOOTSTRAP_ADMIN_NAME="Placement Cell Admin" \
BOOTSTRAP_ADMIN_EMAIL="admin@yourdomain.edu" \
BOOTSTRAP_ADMIN_PASSWORD="<strong-unique-password>" \
node dist/db/bootstrapAdmin.js
```

After signing in as this admin, provision recruiter accounts through the **Admin Workspace -> Recruiters & Companies** tab.

---

## 5. Portable Hosting Options on AWS

OpportunityHub ships with standard multi-stage `Dockerfile`s (`backend/Dockerfile`, `frontend/Dockerfile`) and `output: 'standalone'` (`frontend/scripts/start-standalone.mjs`), so you can choose any AWS compute model without code changes:

1. **EC2 + Docker Compose + Reverse Proxy (Caddy / Nginx):** Use [docker-compose.prod.yml](../../docker-compose.prod.yml) on an EC2 instance with an attached IAM Instance Profile (for S3) and terminate HTTPS via Caddy/Nginx (`TRUST_PROXY=1`). Same-origin routing (`https://placements.yourdomain.edu` -> `:3000`, `/api` or `api.` subdomain -> `:4000`) keeps cookies `SameSite=lax`.
2. **AWS Amplify (Frontend) + App Runner or ECS (Backend):** Deploy `frontend/` to Amplify Hosting with `NEXT_PUBLIC_API_URL` pointing to your backend HTTPS URL, and deploy `backend/Dockerfile` via ECR to App Runner or ECS Fargate with an IAM Instance/Task Role for S3 and VPC access to RDS. Set `COOKIE_SAME_SITE=none` and `COOKIE_SECURE=true` if Amplify and the backend use different domains.

---

## 6. Health Endpoints & Live Verification Checklist

- **Liveness:** `GET /health` -> `200 { "ok": true }`
- **Readiness:** `GET /health/ready` -> `200 { "ok": true, "db": "up", "storage": "s3" }` (returns `503` if PostgreSQL is unreachable)

After your first AWS deployment, verify live end-to-end behavior:
1. `curl -f https://<api>/health/ready` returns `{"ok":true,"db":"up","storage":"s3"}`.
2. Sign in as the bootstrapped admin; confirm refresh works across page reload and logout clears the `httpOnly` cookie.
3. Upload a student resume PDF -> confirm the S3 bucket shows the confirmed object under `resumes/<studentId>/<uuid>.pdf` and the temporary `staging/` object was removed.
4. Attempt to reuse the original presigned `PUT` URL -> confirm S3 rejects it (`412 Precondition Failed`) and the confirmed resume snapshot is unchanged.
5. Attach a JD PDF to a placement drive -> confirm `jds/<companyId>/<uuid>.pdf` downloads inline with `Content-Type: application/pdf` for authorized users and returns `403` for unauthorized recruiters/students.
