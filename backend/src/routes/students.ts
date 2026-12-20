import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, badRequest, notFound, parse } from '../utils/errors';

const router = Router();
router.use(authenticate, requireRole('student'));

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const userId = currentUser(req).id;
    const [p, pendingCgpaRequest] = await Promise.all([
      queryOne<{
        branch: string;
        cgpa: number;
        backlogs: number;
        resumeKey: string | null;
        registrationNumber: string | null;
        graduationYear: number | null;
        name: string;
        email: string;
      }>(
        `SELECT sp.branch, sp.cgpa::float AS cgpa, sp.backlogs, sp.resume_key AS "resumeKey",
                sp.registration_number AS "registrationNumber",
                sp.graduation_year AS "graduationYear",
                u.name, u.email
           FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.user_id = $1`,
        [userId]
      ),
      queryOne<{
        id: string;
        previousCgpa: number;
        requestedCgpa: number;
        reason: string;
        hasDocument: boolean;
        status: string;
        createdAt: string;
      }>(
        `SELECT id,
                previous_cgpa::float AS "previousCgpa",
                requested_cgpa::float AS "requestedCgpa",
                reason,
                (document_key IS NOT NULL) AS "hasDocument",
                status,
                created_at AS "createdAt"
           FROM cgpa_change_requests
          WHERE student_id = $1 AND status = 'pending'
          LIMIT 1`,
        [userId]
      ),
    ]);
    if (!p) throw notFound('Profile not found');
    res.json({ ...p, pendingCgpaRequest: pendingCgpaRequest ?? null });
  })
);

// Verified CGPA cannot be modified directly by students — changes go through
// the administrator-controlled CGPA change request workflow (/cgpa-requests).
const updateSchema = z.object({
  branch: z.string().trim().min(1),
  backlogs: z.number().int().min(0),
});

router.put(
  '/me',
  asyncHandler(async (req, res) => {
    if (req.body && typeof req.body === 'object' && 'cgpa' in req.body) {
      throw badRequest(
        'Verified CGPA cannot be edited directly. Submit a CGPA change request for administrator approval.',
        { cgpa: ['Submit a CGPA change request for administrator approval'] },
        'CGPA_DIRECT_UPDATE_FORBIDDEN'
      );
    }
    const b = parse(updateSchema, req.body);
    await query(
      `UPDATE student_profiles SET branch = $2, backlogs = $3, updated_at = now() WHERE user_id = $1`,
      [currentUser(req).id, b.branch, b.backlogs]
    );
    res.json({ ok: true });
  })
);

export default router;
