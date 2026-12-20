import { Router } from 'express';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler } from '../utils/errors';
import {
  listMyCgpaRequests,
  submitCgpaRequest,
  withdrawCgpaRequest,
} from '../services/cgpaRequests';

const router = Router();
router.use(authenticate, requireRole('student'));

// Student submits a new CGPA change request (max 1 pending enforced in service & DB).
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const created = await submitCgpaRequest(currentUser(req), req.body);
    res.status(201).json(created);
  })
);

// Student views their own CGPA request history (paginated).
router.get(
  '/mine',
  asyncHandler(async (req, res) => {
    res.json(await listMyCgpaRequests(currentUser(req), req.query as Record<string, unknown>));
  })
);

// Student withdraws their own pending CGPA change request.
router.post(
  '/:id/withdraw',
  asyncHandler(async (req, res) => {
    res.json(await withdrawCgpaRequest(currentUser(req), req.params.id));
  })
);

export default router;
