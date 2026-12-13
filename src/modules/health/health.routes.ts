import { Router } from 'express';

export const healthRouter = Router();
healthRouter.get('/health', (_req, res) => {
  res.status(200).json({ success: true, data: { status: 'ok', time: new Date().toISOString() } });
});
