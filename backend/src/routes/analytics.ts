import { Router } from 'express';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler } from '../utils/errors';
import { ELIGIBILITY_SQL_PREDICATE, getAdminAnalytics, getRecruiterAnalytics } from '../services/analytics';

export { ELIGIBILITY_SQL_PREDICATE };

const router = Router();
router.use(authenticate);

router.get(
  '/recruiter',
  requireRole('recruiter'),
  asyncHandler(async (req, res) => {
    res.json(await getRecruiterAnalytics(currentUser(req).companyId));
  })
);

router.get(
  '/admin',
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    res.json(await getAdminAnalytics());
  })
);

export default router;
