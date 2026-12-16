import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env } from './common/config/env';
import { logger } from './common/config/logger';
import { errorHandler } from './common/middleware/error-handler';
import { authRouter } from './modules/auth/auth.routes';
import { profileRouter } from './modules/profiles/profile.routes';
import { healthRouter } from './modules/health/health.routes';
import { tutorialRouter } from './modules/tutorials/tutorial.routes';
import { newsRouter } from './modules/news/news.routes';
import { enrolmentRouter } from './modules/enrolments/enrolment.routes';
import { paymentRouter } from './modules/payments/payment.routes';
import { webhookRouter } from './modules/payments/webhook.routes';
import { checkinRouter } from './modules/checkin/checkin.routes';
import { tutorAnalyticsRouter } from './modules/analytics/tutor-analytics.routes';

export const app = express();
app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use(helmet());
app.use(cors({ origin: env.FRONTEND_URL, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(pinoHttp({ logger }));
app.use('/api/v1', rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
app.use('/api/v1/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false }));

app.use('/api/v1', healthRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1', tutorAnalyticsRouter);
app.use('/api/v1', profileRouter);
app.use('/api/v1', tutorialRouter);
app.use('/api/v1', newsRouter);
app.use('/api/v1', enrolmentRouter);
app.use('/api/v1', paymentRouter);
app.use('/api/v1', webhookRouter);
app.use('/api/v1', checkinRouter);

app.use((_req, res) => {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } });
});
app.use(errorHandler);
