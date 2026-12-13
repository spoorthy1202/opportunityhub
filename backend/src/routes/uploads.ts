import express, { Router } from 'express';
import fs from 'fs';
import { z } from 'zod';
import { query, queryOne } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, badRequest, forbidden, notFound, parse } from '../utils/errors';
import {
  assertValidKey,
  createSignedUrl,
  fileExists,
  filePathFor,
  newResumeKey,
  saveFile,
  verifySignature,
} from '../services/storage';

const router = Router();

/* ---- Step 1 (student): ask for a short-lived signed PUT URL ---- */
router.post(
  '/resume/sign',
  authenticate,
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const key = newResumeKey(currentUser(req).id);
    res.json({ key, uploadUrl: createSignedUrl('PUT', key, 300), method: 'PUT', contentType: 'application/pdf' });
  })
);

/* ---- Step 2 (browser): PUT the PDF straight to the signed URL.
        No bearer token here; the signature is the authorisation. ---- */
router.put(
  '/local',
  express.raw({ type: 'application/pdf', limit: '5mb' }),
  asyncHandler(async (req, res) => {
    const key = String(req.query.key ?? '');
    const expires = Number(req.query.expires);
    const sig = String(req.query.sig ?? '');
    assertValidKey(key);
    if (!verifySignature('PUT', key, expires, sig)) throw forbidden('Invalid or expired upload URL');
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Send the PDF as the request body');
    if (req.body.subarray(0, 4).toString() !== '%PDF') throw badRequest('File is not a valid PDF');
    saveFile(key, req.body);
    res.status(200).json({ ok: true });
  })
);

/* ---- Step 3 (student): confirm, which links the uploaded file to the profile ---- */
router.post(
  '/resume/confirm',
  authenticate,
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const { key } = parse(z.object({ key: z.string() }), req.body);
    assertValidKey(key);
    if (!key.startsWith(`resumes/${user.id}/`)) throw forbidden('Not your upload');
    if (!fileExists(key)) throw badRequest('File was not uploaded');
    await query(`UPDATE student_profiles SET resume_key = $2, updated_at = now() WHERE user_id = $1`, [user.id, key]);
    res.json({ ok: true, key });
  })
);

/* ---- Download: authorised users get a short-lived signed GET URL ---- */
router.get(
  '/resume/:studentId/url',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const studentId = req.params.studentId;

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
    res.json({ url: createSignedUrl('GET', row.resume_key, 120) });
  })
);

router.get(
  '/local',
  asyncHandler(async (req, res) => {
    const key = String(req.query.key ?? '');
    assertValidKey(key);
    if (!verifySignature('GET', key, Number(req.query.expires), String(req.query.sig ?? ''))) {
      throw forbidden('Invalid or expired download URL');
    }
    const p = filePathFor(key);
    if (!fs.existsSync(p)) throw notFound('File not found');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="resume.pdf"');
    fs.createReadStream(p).pipe(res);
  })
);

export default router;
