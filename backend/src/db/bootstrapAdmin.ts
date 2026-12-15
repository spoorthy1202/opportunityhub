import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from './pool';

const bootstrapSchema = z.object({
  BOOTSTRAP_ADMIN_NAME: z.string().trim().min(2, 'BOOTSTRAP_ADMIN_NAME must be at least 2 characters'),
  BOOTSTRAP_ADMIN_EMAIL: z.string().trim().email('BOOTSTRAP_ADMIN_EMAIL must be a valid email'),
  BOOTSTRAP_ADMIN_PASSWORD: z
    .string()
    .min(12, 'BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters'),
});

/**
 * Production-safe database initialization: creates ONLY the initial placement
 * administrator account from environment variables. Never inserts demo students,
 * demo recruiters, known passwords, or E2E records, and never resets an existing
 * account's password on subsequent runs.
 */
export async function runBootstrapAdmin(rawEnv: NodeJS.ProcessEnv = process.env) {
  const parsed = bootstrapSchema.parse(rawEnv);
  const email = parsed.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const hash = await bcrypt.hash(parsed.BOOTSTRAP_ADMIN_PASSWORD, 12);

  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, name, role, company_id)
     VALUES ($1, $2, $3, 'admin', NULL)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [email, hash, parsed.BOOTSTRAP_ADMIN_NAME]
  );

  if (inserted.rows[0]) {
    console.log(`Initial admin account created for ${email}.`);
    return { created: true, id: inserted.rows[0].id };
  }

  console.log(`Account ${email} already exists; preserved existing credentials unchanged.`);
  return { created: false, id: null };
}

if (require.main === module) {
  runBootstrapAdmin()
    .then(() => pool.end())
    .catch((err) => {
      console.error('Bootstrap admin failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
