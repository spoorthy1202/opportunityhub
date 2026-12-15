import { Router } from 'express';
import { z } from 'zod';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, parse, parseUuid } from '../utils/errors';
import { applyToJob } from '../services/applications';
import {
  createJobForUser,
  getJobEligibilityForStudent,
  listApplicantsForJob,
  listJobsForUser,
  patchJobForUser,
} from '../services/jobs';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listJobsForUser(currentUser(req), req.query as Record<string, unknown>));
  })
);

router.post(
  '/',
  requireRole('recruiter', 'admin'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await createJobForUser(currentUser(req), req.body));
  })
);

router.patch(
  '/:id',
  requireRole('recruiter', 'admin'),
  asyncHandler(async (req, res) => {
    res.json(await patchJobForUser(currentUser(req), req.params.id, req.body));
  })
);

router.get(
  '/:id/eligibility',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    res.json(await getJobEligibilityForStudent(currentUser(req), req.params.id));
  })
);

const applyBodySchema = z
  .object({
    firstPreferenceProfileId: z.string().uuid().nullable().optional(),
    secondPreferenceProfileId: z.string().uuid().nullable().optional(),
  })
  .optional();

router.post(
  '/:id/apply',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const jobId = parseUuid(req.params.id, 'job ID');
    const prefs = parse(applyBodySchema, req.body ?? undefined) ?? {};
    res.status(201).json(await applyToJob(currentUser(req), jobId, prefs));
  })
);

router.get(
  '/:id/applications',
  requireRole('recruiter', 'admin'),
  asyncHandler(async (req, res) => {
    res.json(await listApplicantsForJob(currentUser(req), req.params.id, req.query as Record<string, unknown>));
  })
);

export default router;
