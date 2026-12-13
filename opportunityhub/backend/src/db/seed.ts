import bcrypt from 'bcryptjs';
import { pool } from './pool';

async function main() {
  const hash = await bcrypt.hash('Password@123', 10);

  const company = await pool.query(
    `INSERT INTO companies (name) VALUES ('Acme Technologies')
     ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`
  );
  const companyId = company.rows[0].id;

  await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES
     ('admin@oh.dev', $1, 'Placement Admin', 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [hash]
  );

  const recruiter = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, company_id) VALUES
     ('recruiter@oh.dev', $1, 'Rita Recruiter', 'recruiter', $2)
     ON CONFLICT (email) DO UPDATE SET company_id = EXCLUDED.company_id RETURNING id`,
    [hash, companyId]
  );

  const students = [
    ['asha@oh.dev', 'Asha Rao', 'CSE', 8.7, 0],
    ['ben@oh.dev', 'Ben Thomas', 'ECE', 7.1, 1],
    ['chitra@oh.dev', 'Chitra Nair', 'CSE', 6.4, 0],
  ] as const;

  for (const [email, name, branch, cgpa, backlogs] of students) {
    const u = await pool.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'student')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [email, hash, name]
    );
    await pool.query(
      `INSERT INTO student_profiles (user_id, branch, cgpa, backlogs) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET branch = $2, cgpa = $3, backlogs = $4`,
      [u.rows[0].id, branch, cgpa, backlogs]
    );
  }

  await pool.query(
    `INSERT INTO jobs (company_id, created_by, title, description, type, min_cgpa, max_backlogs, allowed_branches, deadline)
     SELECT $1, $2, 'Software Engineer', 'Backend role on the platform team', 'placement', 7.5, 0,
            ARRAY['CSE','ISE'], now() + interval '14 days'
     WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE title = 'Software Engineer' AND company_id = $1)`,
    [companyId, recruiter.rows[0].id]
  );

  console.log('Seeded. All accounts use password: Password@123');
  console.log('admin@oh.dev | recruiter@oh.dev | asha@oh.dev | ben@oh.dev | chitra@oh.dev');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
