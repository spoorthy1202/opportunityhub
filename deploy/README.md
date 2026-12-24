# OpportunityHub Deployment Guide

OpportunityHub uses a streamlined, zero-AWS production architecture with **PostgreSQL 16 as the sole persistent storage system** (structured relational data + binary `BYTEA` PDF documents):

- **Frontend:** Vercel (Next.js 14 App Router, `frontend/` root directory)
- **Backend API:** Render Web Service (Express + TypeScript via [`render.yaml`](../render.yaml), `backend/` root directory)
- **Database & Document Storage:** Managed PostgreSQL 16 (Render PostgreSQL or any PostgreSQL 16 host; stores resumes, job description PDFs, and private CGPA supporting documents in `stored_files.content` as `BYTEA`)
- **CI:** GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) running PostgreSQL 16 backend unit & integration tests, frontend Vitest unit tests, production build, and Playwright E2E tests

---

## 1. Same-Origin API Proxy (Vercel -> Render) & Upload Size Limits

### Why proxy `/api/*` through Vercel?

Refresh tokens live in an `httpOnly` cookie (`oh_refresh`). When a frontend on `*.vercel.app` calls an API on `*.onrender.com` directly, browsers treat `oh_refresh` as a third-party cookie, which Safari ITP and strict browser privacy settings block even with `SameSite=None; Secure`.

OpportunityHub uses Next.js `rewrites()` in [`frontend/next.config.mjs`](../frontend/next.config.mjs):

- Browser sends API requests (and signed PDF uploads/downloads) to `/api/...` on the **same Vercel origin** (`https://your-app.vercel.app/api/...`).
- Vercel proxies `/api/:path*` server-to-server to `${BACKEND_API_ORIGIN}/:path*`.
- The backend sets `oh_refresh` with **`HttpOnly; Secure; SameSite=Lax; Path=/api/auth`**.
- `Origin` / `Referer` CSRF validation on `/auth/refresh` and `/auth/logout` remains strictly enforced against `CORS_ORIGIN=https://your-app.vercel.app`.

### Accounting for Vercel's 4.5 MB Request Body Limit

Vercel's proxy/serverless request body limit is **4.5 MB**. To ensure proxied PDF uploads never hit an unhandled gateway 413:

- Both backend (`MAX_UPLOAD_MB`, default `4`) and frontend (`NEXT_PUBLIC_MAX_UPLOAD_MB`, default `4`) enforce a configurable **4 MB** PDF cap by default, returning a clean JSON `413 FILE_TOO_LARGE` response.
- Because `PUBLIC_API_URL=/api` routes signed `PUT /api/uploads/file` and `GET /api/uploads/file` requests through Vercel, everything stays same-origin with zero extra CORS rules.
- If you ever need larger PDFs (up to `MAX_UPLOAD_MB=10`), set `PUBLIC_API_URL=https://<your-render-api>.onrender.com` so binary PDF `PUT`/`GET` requests bypass Vercel and go directly to Render (still protected by CORS + HMAC signatures).

---

## 2. Production Environment Variables

### Render (`backend/` via `render.yaml`)

| Variable | Value / Notes |
| --- | --- |
| `NODE_VERSION` | `24` (matches `.nvmrc` and CI) |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` (single reverse proxy hop on Render) |
| `DATABASE_URL` | Managed PostgreSQL 16 connection string (auto-wired from `opportunityhub-db` in `render.yaml`) |
| `DATABASE_SSL` | `require` (or `verify-full` + `DATABASE_SSL_CA_PATH` if using a custom CA bundle) |
| `JWT_ACCESS_SECRET` | Auto-generated 32+ byte random secret (`generateValue: true`) |
| `JWT_REFRESH_SECRET` | Auto-generated 32+ byte random secret (`generateValue: true`) |
| `UPLOAD_SIGNING_SECRET` | Auto-generated 32+ byte random secret (`generateValue: true`) |
| `STORAGE_PROVIDER` | `postgres` (stores PDFs durably in PostgreSQL `BYTEA` — never Render's ephemeral disk) |
| `PUBLIC_API_URL` | `/api` (same-origin through Vercel proxy) |
| `MAX_UPLOAD_MB` | `4` (fits safely under Vercel's 4.5 MB proxy body limit) |
| `CORS_ORIGIN` | Exact Vercel origin, e.g. `https://opportunityhub.vercel.app` (**no trailing slash**) |
| `COOKIE_SECURE` | `true` |
| `COOKIE_SAME_SITE` | `lax` |
| `COOKIE_PATH` | `/api/auth` (must match the `/api` rewrite prefix) |
| `BOOTSTRAP_ADMIN_NAME` | One-off initial admin name (remove after first deploy) |
| `BOOTSTRAP_ADMIN_EMAIL` | One-off initial admin email (remove after first deploy) |
| `BOOTSTRAP_ADMIN_PASSWORD` | One-off strong initial admin password, 12+ chars (remove after first deploy) |

### Vercel (`frontend/` root directory)

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `/api` |
| `BACKEND_API_ORIGIN` | `https://<your-render-api>.onrender.com` (server-only, **no trailing slash**) |
| `NEXT_PUBLIC_MAX_UPLOAD_MB` | `4` (optional, defaults to `4`; keep aligned with backend `MAX_UPLOAD_MB`) |

---

## 3. Step-by-Step Deployment

### Step 1: Deploy Backend + PostgreSQL 16 on Render

1. Open [Render Dashboard](https://dashboard.render.com) → **New +** → **Blueprint**.
2. Connect your GitHub repository (`main` branch). Render loads [`render.yaml`](../render.yaml), which uses `buildCommand: npm ci --include=dev && npm run build` and runs:
   ```sh
   node dist/db/migrate.js &&
   if [ -n "$BOOTSTRAP_ADMIN_EMAIL" ]; then node dist/db/bootstrapAdmin.js; fi &&
   node dist/server.js
   ```
3. Enter the `sync: false` variables:
   - `CORS_ORIGIN`: temporarily `https://placeholder.vercel.app` (updated in Step 3)
   - `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`
4. Apply the Blueprint and confirm `https://<your-render-api>.onrender.com/health/ready` returns `{"ok":true,"db":"up","storage":"postgres"}`.

### Step 2: Deploy Frontend on Vercel

1. Open [Vercel](https://vercel.com/new) and import your repository.
2. Set **Root Directory** to `frontend`.
3. Add `NEXT_PUBLIC_API_URL=/api` and `BACKEND_API_ORIGIN=https://<your-render-api>.onrender.com`.
4. Deploy and copy your production URL (e.g. `https://opportunityhub.vercel.app`).

### Step 3: Wire `CORS_ORIGIN`, Smoke Test & Clean Up

1. In Render → `opportunityhub-api` → **Environment**, set `CORS_ORIGIN` to your exact Vercel URL (`https://opportunityhub.vercel.app`, no trailing slash) and let Render redeploy.
2. Verify `https://<your-vercel-app>/api/health/ready` returns `{"ok":true,"db":"up","storage":"postgres"}`.
3. Sign in at `/login` with your bootstrapped admin account, reload the page (confirms `httpOnly` cookie refresh rotation), and test uploading & previewing a PDF (confirms PostgreSQL `BYTEA` persistence).
4. Remove `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD` from Render after confirming admin login works.

---

## 4. Initializing a Local Rich Demo Database (`opportunityhub_demo`)

To evaluate OpportunityHub locally with the synthetic university dataset (250 students, 20 companies, 28 recruiters, 40 drives, 62 profiles, 619 applications, 37 CGPA requests, and 279 generated PDFs stored in PostgreSQL `stored_files`) without touching your regular `opportunityhub` database:

```bash
createdb -U postgres opportunityhub_demo
cd backend
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" STORAGE_PROVIDER=postgres npm run db:migrate
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" STORAGE_PROVIDER=postgres npm run db:seed-demo
DATABASE_URL="postgres://postgres:<password>@localhost:5432/opportunityhub_demo" STORAGE_PROVIDER=postgres npm run db:verify-demo
```

> **Production safety:** Never enable `ALLOW_DEMO_SEED=true` in a real production deployment. `render.yaml` only runs `migrate.js` and optional one-off `bootstrapAdmin.js`.
