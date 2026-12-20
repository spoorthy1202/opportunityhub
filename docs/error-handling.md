# API Error Handling & Diagnostics

OpportunityHub uses a single centralized error pipeline across all Express routes (`backend/src/utils/errors.ts`, `backend/src/middleware/requestContext.ts`, and `backend/src/middleware/errorHandler.ts`).

## Standard Error Response Format

Every non-2xx API error returns a JSON object with a consistent shape and an `X-Request-Id` response header:

```json
{
  "error": "You already have a CGPA change request in progress. Withdraw it first to submit a new request.",
  "code": "CGPA_REQUEST_ALREADY_PENDING",
  "requestId": "9c3f1d28-6b2f-4e11-8e62-2f08d6c2c1ab"
}
```

When request validation fails (`400 VALIDATION_ERROR`, `400 CGPA_DIRECT_UPDATE_FORBIDDEN`, `400 CGPA_REJECTION_REASON_REQUIRED`), a `details` object carries field-level messages:

```json
{
  "error": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": {
    "reason": ["Provide a reason of at least 5 characters explaining the CGPA change"]
  },
  "requestId": "9c3f1d28-6b2f-4e11-8e62-2f08d6c2c1ab"
}
```

## HTTP Status Code Conventions

| Status | Meaning in OpportunityHub |
| --- | --- |
| `200 OK` | Successful read or update |
| `201 Created` | Resource created (registration, drive, application, recruiter, CGPA request) |
| `204 No Content` | Successful logout |
| `400 Bad Request` | Schema validation failure, invalid UUID, malformed JSON, invalid PDF magic bytes, invalid CGPA, or disallowed business state |
| `401 Unauthorized` | Missing/expired/invalid JWT access token or revoked/reused refresh cookie |
| `403 Forbidden` | Authenticated caller lacks role or resource ownership (e.g. cross-company access, recruiter accessing private CGPA documents, untrusted CSRF `Origin`/`Referer`) |
| `404 Not Found` | Unknown route, missing resource, or missing document/snapshot |
| `409 Conflict` | Duplicate email, duplicate application, duplicate pending CGPA request, concurrent resolution conflict, stale CGPA baseline, upload URL reuse, or post-application drive edit lock |
| `413 Payload Too Large` | PDF upload exceeds 5 MB limit |
| `415 Unsupported Media Type` | Upload `Content-Type` is not `application/pdf` |
| `429 Too Many Requests` | Auth or upload-signing rate limit exceeded (`express-rate-limit`) |
| `500 Internal Server Error` | Unhandled server error (sanitized generic message in client response) |
| `503 Service Unavailable` | Database unreachable (`/health/ready` or connection failure) or object storage outage |

## Stable Application Error Codes

| Code | Status | When Returned |
| --- | --- | --- |
| `VALIDATION_ERROR` | `400` | Zod input validation failure |
| `INVALID_ID` | `400` | Path or query UUID parameter failed format check |
| `INVALID_JSON` | `400` | Request body contains malformed JSON |
| `INVALID_PDF` | `400` | Uploaded file is empty or does not start with `%PDF` magic bytes |
| `INVALID_CGPA` | `400` | CGPA is outside `0.00–10.00`, non-numeric, or has more than 2 decimal places |
| `CGPA_UNCHANGED` | `400` | Requested CGPA matches the student's current verified CGPA |
| `CGPA_DIRECT_UPDATE_FORBIDDEN` | `400` | Student attempted to pass `cgpa` directly to `PUT /students/me` |
| `CGPA_REJECTION_REASON_REQUIRED` | `400` | Admin attempted to reject a CGPA request with a blank or `< 3` character note |
| `UNAUTHORIZED` | `401` | Invalid/expired access token or refresh token |
| `FORBIDDEN` | `403` | Role, company ownership, or CSRF check denied the request |
| `CGPA_DOCUMENT_ACCESS_DENIED` | `403` | Recruiter or non-owning student attempted to access a private CGPA supporting PDF |
| `NOT_FOUND` | `404` | Route or entity does not exist |
| `CGPA_REQUEST_NOT_FOUND` | `404` | CGPA request ID does not exist |
| `CONFLICT` | `409` | Generic uniqueness or state conflict (duplicate apply, upload reuse, locked drive edit) |
| `CGPA_REQUEST_ALREADY_PENDING` | `409` | Student already has an active pending CGPA request |
| `CGPA_REQUEST_ALREADY_RESOLVED` | `409` | Concurrent approve/reject/withdraw raced against an already-resolved CGPA request |
| `CGPA_REQUEST_STALE` | `409` | Student's verified CGPA changed after the request was submitted |
| `FILE_TOO_LARGE` | `413` | Uploaded file exceeds 5 MB |
| `UNSUPPORTED_MEDIA_TYPE` | `415` | Non-PDF `Content-Type` sent to upload endpoint |
| `RATE_LIMITED` | `429` | Rate limiter triggered on `/auth/login`, `/auth/register`, or `/uploads/*/sign` |
| `INTERNAL_ERROR` | `500` | Unexpected unhandled exception |
| `STORAGE_UNAVAILABLE` | `503` | S3/object storage request failed unexpectedly |
| `DATABASE_UNAVAILABLE` | `503` | PostgreSQL connection or pool failure |

## PostgreSQL Error Translation

Unexpected database constraint or connectivity errors are caught in `errorHandler.ts` and mapped cleanly rather than leaking raw PostgreSQL diagnostics:

- `23505` (unique violation) -> `409 CONFLICT` (or `409 CGPA_REQUEST_ALREADY_PENDING` on `uq_cgpa_req_one_pending_per_student`)
- `23503` (foreign key violation) -> `409 CONFLICT`
- `23514` (check constraint violation) -> `400 VALIDATION_ERROR`
- `22P02` (invalid text representation) -> `400 INVALID_ID`
- `40001` / `40P01` (serialization failure / deadlock) -> `409 CONFLICT`
- `08xxx` / `57P01` / `ECONNREFUSED` -> `503 DATABASE_UNAVAILABLE`

All multi-statement mutations execute inside `withTx()`, which guarantees `ROLLBACK` (safely catching broken-connection rollback errors) and `client.release()` in `finally`.

## Request Correlation & Structured Logging

Every incoming request is assigned a correlation ID in `requestContextMiddleware`:

1. If the caller passes a safe `X-Request-Id` header (`/^[a-zA-Z0-9._-]{8,64}$/`), it is echoed back; otherwise a UUID v4 is generated.
2. The ID is sent in both the `X-Request-Id` response header and JSON error payloads (`requestId`).
3. Outside `NODE_ENV=test`, each completed request emits one structured JSON log line:

```json
{"timestamp":"2026-04-15T10:12:04.211Z","level":"warn","requestId":"...","method":"POST","route":"/cgpa-requests","status":409,"durationMs":14.32,"errorCode":"CGPA_REQUEST_ALREADY_PENDING"}
```

### Sensitive-Data Redaction Policy

Server logs explicitly **never** capture:
- Request bodies or raw headers (`Authorization`, `Cookie`, `Set-Cookie`)
- Passwords, JWT access/refresh tokens, or signed upload/download URLs
- Database connection strings or credentials (any `postgres://...` or `Bearer ...` substring in an unexpected exception message is redacted before logging)
- Resume or academic document contents

Client responses never include stack traces, SQL text, internal file paths, or PostgreSQL error details.
