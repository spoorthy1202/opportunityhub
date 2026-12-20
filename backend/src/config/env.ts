import 'dotenv/config';
import { z } from 'zod';

const optionalBool = z.preprocess((v) => {
  if (v === undefined || v === '') return undefined;
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return v;
}, z.boolean().optional());

const optionalNonEmpty = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().min(1).optional()
);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(4000),
    DATABASE_URL: z.string().min(1),
    DATABASE_SSL: z.enum(['disable', 'require', 'verify-full']).default('disable'),
    DATABASE_SSL_CA_PATH: optionalNonEmpty,
    JWT_ACCESS_SECRET: z.string().min(16),
    JWT_REFRESH_SECRET: z.string().min(16),
    ACCESS_TTL: z.string().default('15m'),
    REFRESH_TTL_DAYS: z.coerce.number().default(7),
    STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    UPLOAD_SIGNING_SECRET: z.string().min(16),
    UPLOAD_DIR: z.string().default('./uploads'),
    AWS_REGION: optionalNonEmpty,
    S3_BUCKET: optionalNonEmpty,
    S3_ENDPOINT: optionalNonEmpty,
    S3_FORCE_PATH_STYLE: optionalBool,
    PUBLIC_API_URL: z.string().default('http://localhost:4000'),
    CORS_ORIGIN: z.string().default('http://localhost:3000'),
    COOKIE_SECURE: optionalBool,
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    COOKIE_PATH: z
      .string()
      .regex(/^\/[a-zA-Z0-9/_-]*$/, 'COOKIE_PATH must be a valid path starting with /')
      .default('/auth'),
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  })
  .superRefine((val, ctx) => {
    if (val.STORAGE_PROVIDER === 's3') {
      if (!val.AWS_REGION) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['AWS_REGION'],
          message: 'AWS_REGION is required when STORAGE_PROVIDER=s3',
        });
      }
      if (!val.S3_BUCKET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['S3_BUCKET'],
          message: 'S3_BUCKET is required when STORAGE_PROVIDER=s3',
        });
      }
    }

    if (val.COOKIE_SAME_SITE === 'none' && val.COOKIE_SECURE === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE cannot be false when COOKIE_SAME_SITE=none',
      });
    }
  });

export type EnvConfig = z.infer<typeof schema>;

export function parseEnv(raw: NodeJS.ProcessEnv): EnvConfig {
  return schema.parse(raw);
}

export const env = parseEnv(process.env);
