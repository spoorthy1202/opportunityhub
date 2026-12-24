import express, { Router } from 'express';
import { z } from 'zod';
import { queryOne, withTx } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { AuthRateLimitOptions, createUploadSignRateLimiter } from '../middleware/rateLimit';
import {
  asyncHandler,
  badRequest,
  forbidden,
  notFound,
  parse,
  parseUuid,
  unsupportedMediaType,
} from '../utils/errors';
import {
  assertValidConfirmedKey,
  assertValidStagingKey,
  confirmedFileExists,
  createSignedDownloadUrl,
  createSignedUpload,
  getMaxPdfBytes,
  isConfirmedResumeKey,
  isStagedResumeKey,
  newResumeKey,
  newStagedCgpaDocKey,
  newStagedJdKey,
  newStagedResumeKey,
  promoteStagedPdf,
  pruneExpiredStagedFiles,
  readConfirmedFile,
  saveStagedFileOnce,
  verifySignature,
} from '../services/storage';

export function createUploadRouter(rateLimitOpts?: AuthRateLimitOptions) {
  const router = Router();
  const signLimiter = createUploadSignRateLimiter(rateLimitOpts);
  const maxBytes = getMaxPdfBytes();

  /* ---- Step 1a (student): request a short-lived signed PUT URL to a staging resume key ---- */
  router.post(
    '/resume/sign',
    authenticate,
    requireRole('student'),
    signLimiter,
    asyncHandler(async (req, res) => {
      void pruneExpiredStagedFiles().catch(() => {});
      const key = newStagedResumeKey(currentUser(req).id);
      const { uploadUrl, headers } = await createSignedUpload(key, 300);
      res.json({
        key,
        uploadUrl,
        method: 'PUT',
        contentType: 'application/pdf',
        maxBytes,
        headers,
      });
    })
  );

  /* ---- Step 1b (recruiter/admin): request a short-lived signed PUT URL for a JD PDF ---- */
  router.post(
    '/jd/sign',
    authenticate,
    requireRole('recruiter', 'admin'),
    signLimiter,
    asyncHandler(async (req, res) => {
      const user = currentUser(req);
      let companyId = user.companyId;
      if (user.role === 'admin') {
        const parsed = parse(z.object({ companyId: z.string().uuid() }), req.body);
        const company = await queryOne<{ id: string }>(`SELECT id FROM companies WHERE id = $1`, [
          parsed.companyId,
        ]);
        if (!company) throw notFound('Company not found');
        companyId = company.id;
      }
      if (!companyId) throw forbidden('A company is required to upload a job description');

      void pruneExpiredStagedFiles().catch(() => {});
      const key = newStagedJdKey(companyId);
      const { uploadUrl, headers } = await createSignedUpload(key, 300);
      res.json({
        key,
        uploadUrl,
        method: 'PUT',
        contentType: 'application/pdf',
        maxBytes,
        headers,
      });
    })
  );

  /* ---- Step 1c (student): request a short-lived signed PUT URL for a CGPA supporting PDF ---- */
  router.post(
    '/cgpa-doc/sign',
    authenticate,
    requireRole('student'),
    signLimiter,
    asyncHandler(async (req, res) => {
      void pruneExpiredStagedFiles().catch(() => {});
      const key = newStagedCgpaDocKey(currentUser(req).id);
      const { uploadUrl, headers } = await createSignedUpload(key, 300);
      res.json({
        key,
        uploadUrl,
        method: 'PUT',
        contentType: 'application/pdf',
        maxBytes,
        headers,
      });
    })
  );

  /* ---- Step 2 (backend-managed storage: PostgreSQL BYTEA or local disk):
          PUT the raw PDF bytes to the signed staging URL. Write-once staging prevents
          reusing a signed URL to overwrite an existing upload (`409 Conflict`). ---- */
  router.put(
    '/file',
    (req, _res, next) => {
      if (!req.is('application/pdf')) {
        return next(unsupportedMediaType('Only application/pdf uploads are supported'));
      }
      next();
    },
    express.raw({ type: 'application/pdf', limit: maxBytes }),
    asyncHandler(async (req, res) => {
      const key = String(req.query.key ?? '');
      const expires = Number(req.query.expires);
      const sig = String(req.query.sig ?? '');
      assertValidStagingKey(key);
      if (!verifySignature('PUT', key, expires, sig)) {
        throw forbidden('Invalid or expired upload URL');
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw badRequest('Send the PDF as the request body', undefined, 'INVALID_PDF');
      }
      if (req.body.subarray(0, 4).toString('utf8') !== '%PDF') {
        throw badRequest('File is not a valid PDF', undefined, 'INVALID_PDF');
      }
      await saveStagedFileOnce(key, req.body, req.get('x-upload-filename'));
      res.status(200).json({ ok: true });
    })
  );

  /* ---- Step 3 (student): verify & atomically promote staged PDF to an immutable confirmed key,
          then link it to student_profiles under FOR UPDATE. Superseded confirmed PDFs are retained
          so in-flight signed URLs and historical application snapshots never break. ---- */
  router.post(
    '/resume/confirm',
    authenticate,
    requireRole('student'),
    asyncHandler(async (req, res) => {
      const user = currentUser(req);
      const { key } = parse(z.object({ key: z.string() }), req.body);

      let confirmedKey: string;
      if (isStagedResumeKey(key)) {
        if (!key.startsWith(`staging/resumes/${user.id}/`)) throw forbidden('Not your upload');
        confirmedKey = await promoteStagedPdf(key, newResumeKey(user.id));
      } else if (isConfirmedResumeKey(key)) {
        if (!key.startsWith(`resumes/${user.id}/`)) throw forbidden('Not your upload');
        if (!(await confirmedFileExists(key))) throw badRequest('File was not uploaded');
        confirmedKey = key;
      } else {
        throw badRequest('Invalid resume file key');
      }

      await withTx(async (db) => {
        const { rows: existing } = await db.query<{ resume_key: string | null }>(
          `SELECT resume_key FROM student_profiles WHERE user_id = $1 FOR UPDATE`,
          [user.id]
        );
        if (!existing[0]) throw notFound('Profile not found');

        await db.query(
          `UPDATE student_profiles SET resume_key = $2, updated_at = now() WHERE user_id = $1`,
          [user.id, confirmedKey]
        );
      });

      res.json({ ok: true, key: confirmedKey });
    })
  );

  /* ---- Download: authorised users get a short-lived signed GET URL.
          When `?applicationId=<uuid>` is supplied, `applications.resume_key` is the
          authoritative snapshot (no fallback to student_profiles.resume_key). ---- */
  router.get(
    '/resume/:studentId/url',
    authenticate,
    asyncHandler(async (req, res) => {
      const user = currentUser(req);
      const studentId = parseUuid(req.params.studentId, 'student ID');
      const rawAppId =
        typeof req.query.applicationId === 'string' && req.query.applicationId !== ''
          ? req.query.applicationId
          : undefined;

      if (rawAppId) {
        const applicationId = parseUuid(rawAppId, 'application ID');
        const appRow = await queryOne<{ student_id: string; company_id: string; resume_key: string | null }>(
          `SELECT a.student_id, j.company_id, a.resume_key
             FROM applications a
             JOIN jobs j ON j.id = a.job_id
            WHERE a.id = $1 AND a.student_id = $2`,
          [applicationId, studentId]
        );
        if (!appRow) throw notFound('Application not found');
        if (user.role === 'student' && user.id !== appRow.student_id) throw forbidden();
        if (user.role === 'recruiter' && user.companyId !== appRow.company_id) {
          throw forbidden('This application does not belong to your company');
        }
        if (!appRow.resume_key) {
          throw notFound('No resume was submitted with this application');
        }
        return res.json({ url: await createSignedDownloadUrl(appRow.resume_key, 120) });
      }

      if (user.role === 'student' && user.id !== studentId) throw forbidden();
      if (user.role === 'recruiter') {
        // Recruiters may only see resumes of students who applied to their company's jobs.
        const link = await queryOne(
          `SELECT 1 FROM applications a JOIN jobs j ON j.id = a.job_id
            WHERE a.student_id = $1 AND j.company_id = $2 LIMIT 1`,
          [studentId, user.companyId]
        );
        if (!link) throw forbidden('This student has not applied to your company');
      }

      const row = await queryOne<{ resume_key: string | null }>(
        `SELECT resume_key FROM student_profiles WHERE user_id = $1`,
        [studentId]
      );
      if (!row?.resume_key) throw notFound('No resume uploaded');
      res.json({ url: await createSignedDownloadUrl(row.resume_key, 120) });
    })
  );

  /* ---- JD PDF Download: separate authorization rules from student resumes.
          - admin: any job
          - recruiter: own company's jobs only
          - student: open jobs OR jobs the student has already applied to ---- */
  router.get(
    '/jd/:jobId/url',
    authenticate,
    asyncHandler(async (req, res) => {
      const user = currentUser(req);
      const jobId = parseUuid(req.params.jobId, 'job ID');

      const job = await queryOne<{ id: string; company_id: string; is_open: boolean; jd_key: string | null }>(
        `SELECT id, company_id, is_open, jd_key FROM jobs WHERE id = $1`,
        [jobId]
      );
      if (!job) throw notFound('Job not found');

      if (user.role === 'recruiter' && job.company_id !== user.companyId) {
        throw forbidden('This opportunity does not belong to your company');
      }
      if (user.role === 'student' && !job.is_open) {
        const applied = await queryOne(
          `SELECT 1 FROM applications WHERE job_id = $1 AND student_id = $2 LIMIT 1`,
          [jobId, user.id]
        );
        if (!applied) throw forbidden('This opportunity is closed');
      }

      if (!job.jd_key) throw notFound('No job description PDF attached');
      if (!(await confirmedFileExists(job.jd_key))) throw notFound('Job description file not found');
      res.json({ url: await createSignedDownloadUrl(job.jd_key, 120) });
    })
  );

  /* ---- CGPA Supporting Academic Document Download: strictly private.
          - admin: any CGPA request with an attached supporting document
          - student: owning student only (other students receive 403)
          - recruiter: ALWAYS 403 CGPA_DOCUMENT_ACCESS_DENIED ---- */
  router.get(
    '/cgpa-doc/:requestId/url',
    authenticate,
    asyncHandler(async (req, res) => {
      const user = currentUser(req);
      if (user.role === 'recruiter') {
        throw forbidden(
          'Recruiters are not authorized to access academic supporting documents',
          'CGPA_DOCUMENT_ACCESS_DENIED'
        );
      }

      const requestId = parseUuid(req.params.requestId, 'CGPA request ID');
      const row = await queryOne<{ id: string; student_id: string; document_key: string | null }>(
        `SELECT id, student_id, document_key FROM cgpa_change_requests WHERE id = $1`,
        [requestId]
      );
      if (!row) throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');

      if (user.role === 'student' && row.student_id !== user.id) {
        throw forbidden(
          'You are not authorized to access another student’s academic supporting document',
          'CGPA_DOCUMENT_ACCESS_DENIED'
        );
      }

      if (!row.document_key) {
        throw notFound('No supporting document was attached to this CGPA change request');
      }
      if (!(await confirmedFileExists(row.document_key))) {
        throw notFound('Supporting document file not found');
      }

      res.json({ url: await createSignedDownloadUrl(row.document_key, 120) });
    })
  );

  /* ---- Signed binary retrieval (PostgreSQL BYTEA or local disk) ---- */
  router.get(
    '/file',
    asyncHandler(async (req, res) => {
      const key = String(req.query.key ?? '');
      assertValidConfirmedKey(key);
      if (!verifySignature('GET', key, Number(req.query.expires), String(req.query.sig ?? ''))) {
        throw forbidden('Invalid or expired download URL');
      }
      const file = await readConfirmedFile(key);
      if (!file) throw notFound('File not found');
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
      res.setHeader('Content-Length', String(file.sizeBytes));
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(file.content);
    })
  );

  return router;
}

export default createUploadRouter();
