import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, notFound, parse } from '../utils/errors';

const router = Router();
router.use(authenticate, requireRole('student'));

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const p = await queryOne(
      `SELECT sp.branch, sp.cgpa::float AS cgpa, sp.backlogs, sp.resume_key AS "resumeKey", u.name, u.email
         FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.user_id = $1`,
      [currentUser(req).id]
    );
    if (!p) throw notFound('Profile not found');
    res.json(p);
  })
);

// Note: self-reported academic stats are a documented domain limitation;
// production deployments should sync CGPA/backlogs from the university ERP.
const updateSchema = z.object({
  branch: z.string().trim().min(1),
  cgpa: z.number().min(0).max(10),
  backlogs: z.number().int().min(0),
});

router.put(
  '/me',
  asyncHandler(async (req, res) => {
    const b = parse(updateSchema, req.body);
    await query(
      `UPDATE student_profiles SET branch = $2, cgpa = $3, backlogs = $4, updated_at = now() WHERE user_id = $1`,
      [currentUser(req).id, b.branch, b.cgpa, b.backlogs]
    );
    res.json({ ok: true });
  })
);

export default router;
