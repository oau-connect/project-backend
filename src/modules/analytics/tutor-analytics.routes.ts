import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { asyncHandler } from '../../common/middleware/async-handler';
import { authenticate, authorize, type AuthenticatedRequest } from '../../common/middleware/authenticate';
import { getTutorAnalytics } from './tutor-analytics.service';

export const tutorAnalyticsRouter = Router();

tutorAnalyticsRouter.get('/tutor/analytics', authenticate, authorize(UserRole.tutor), asyncHandler(
  async (req: AuthenticatedRequest, res) => {
    const data = await getTutorAnalytics(req.auth!.userId);
    res.set('Cache-Control', 'private, no-store').json({ success: true, data });
  },
));
