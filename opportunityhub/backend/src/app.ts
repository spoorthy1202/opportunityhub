import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { AuthRateLimitOptions } from './middleware/rateLimit';
import { createAuthRouter } from './routes/auth';
import studentRoutes from './routes/students';
import jobRoutes from './routes/jobs';
import applicationRoutes from './routes/applications';
import analyticsRoutes from './routes/analytics';
import uploadRoutes from './routes/uploads';
import adminRoutes from './routes/admin';

export interface AppOptions {
  authRateLimit?: AuthRateLimitOptions;
}

export function createApp(opts: AppOptions = {}) {
  const app = express();

  if (env.TRUST_PROXY > 0) {
    app.set('trust proxy', env.TRUST_PROXY);
  }

  app.use(
    helmet({
      // Allow the frontend origin to load inline PDFs via signed download URLs.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(cookieParser());

  // express.json only parses application/json, so the raw application/pdf PUT
  // in the uploads router still reaches its own express.raw parser untouched.
  app.use(express.json());
  app.use('/uploads', uploadRoutes);

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/auth', createAuthRouter(opts.authRateLimit));
  app.use('/students', studentRoutes);
  app.use('/jobs', jobRoutes);
  app.use('/applications', applicationRoutes);
  app.use('/analytics', analyticsRoutes);
  app.use('/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
