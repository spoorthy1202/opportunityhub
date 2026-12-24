import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { env } from './config/env';
import { pool } from './db/pool';
import { CSRF_HEADER_NAME, CsrfOptions } from './middleware/csrf';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestContextMiddleware } from './middleware/requestContext';
import { AuthRateLimitOptions } from './middleware/rateLimit';
import { createAuthRouter } from './routes/auth';
import studentRoutes from './routes/students';
import jobRoutes from './routes/jobs';
import applicationRoutes from './routes/applications';
import analyticsRoutes from './routes/analytics';
import cgpaRequestRoutes from './routes/cgpaRequests';
import { createUploadRouter } from './routes/uploads';
import adminRoutes from './routes/admin';

export interface AppOptions {
  authRateLimit?: AuthRateLimitOptions;
  uploadSignRateLimit?: AuthRateLimitOptions;
  csrf?: CsrfOptions;
  cookiePath?: string;
}

export function createApp(opts: AppOptions = {}) {
  const app = express();

  if (env.TRUST_PROXY > 0) {
    app.set('trust proxy', env.TRUST_PROXY);
  }

  app.use(requestContextMiddleware);

  app.use(
    helmet({
      // Allow the frontend origin to load inline PDFs via signed download URLs.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        CSRF_HEADER_NAME,
        'X-Request-Id',
        'X-Upload-Filename',
      ],
      exposedHeaders: ['X-Request-Id'],
    })
  );
  app.use(cookieParser());

  // express.json only parses application/json, so the raw application/pdf PUT
  // in the uploads router still reaches its own express.raw parser untouched.
  app.use(express.json());
  app.use('/uploads', createUploadRouter(opts.uploadSignRateLimit));

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.get('/health/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: 'up', storage: env.STORAGE_PROVIDER });
    } catch {
      res.status(503).json({ ok: false, db: 'down', storage: env.STORAGE_PROVIDER });
    }
  });
  app.use(
    '/auth',
    createAuthRouter({ rateLimit: opts.authRateLimit, csrf: opts.csrf, cookiePath: opts.cookiePath })
  );
  app.use('/students', studentRoutes);
  app.use('/jobs', jobRoutes);
  app.use('/applications', applicationRoutes);
  app.use('/analytics', analyticsRoutes);
  app.use('/cgpa-requests', cgpaRequestRoutes);
  app.use('/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
