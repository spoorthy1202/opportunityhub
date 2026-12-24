CREATE EXTENSION IF NOT EXISTS "pgcrypto";

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('student', 'recruiter', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE job_type AS ENUM ('placement', 'internship');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE application_status AS ENUM
    ('applied', 'shortlisted', 'interview', 'selected', 'rejected', 'withdrawn');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE role_preference_mode AS ENUM ('none', 'single', 'ranked_two');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cgpa_request_status AS ENUM ('pending', 'approved', 'rejected', 'withdrawn');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS companies (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          user_role NOT NULL,
  company_id    uuid REFERENCES companies(id),   -- only for recruiters
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_profiles (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  branch     text NOT NULL,
  cgpa       numeric(4,2) NOT NULL CHECK (cgpa >= 0 AND cgpa <= 10),
  backlogs   integer NOT NULL DEFAULT 0 CHECK (backlogs >= 0),
  resume_key text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  created_by       uuid NOT NULL REFERENCES users(id),
  title            text NOT NULL,
  description      text NOT NULL DEFAULT '',
  type             job_type NOT NULL,
  min_cgpa         numeric(4,2) NOT NULL DEFAULT 0,
  max_backlogs     integer NOT NULL DEFAULT 0,
  allowed_branches text[] NOT NULL DEFAULT '{}',   -- empty = all branches
  deadline         timestamptz NOT NULL,
  is_open          boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id     uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     application_status NOT NULL DEFAULT 'applied',
  resume_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, student_id)
);

CREATE TABLE IF NOT EXISTS application_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_status    application_status,
  to_status      application_status NOT NULL,
  actor_id       uuid NOT NULL REFERENCES users(id),
  is_override    boolean NOT NULL DEFAULT false,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotent domain integrity constraints (scoped to target tables via conrelid)
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_users_recruiter_company' AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_recruiter_company
      CHECK ((role = 'recruiter' AND company_id IS NOT NULL) OR (role <> 'recruiter' AND company_id IS NULL));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_jobs_min_cgpa' AND conrelid = 'jobs'::regclass
  ) THEN
    ALTER TABLE jobs
      ADD CONSTRAINT chk_jobs_min_cgpa
      CHECK (min_cgpa >= 0 AND min_cgpa <= 10);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_jobs_max_backlogs' AND conrelid = 'jobs'::regclass
  ) THEN
    ALTER TABLE jobs
      ADD CONSTRAINT chk_jobs_max_backlogs
      CHECK (max_backlogs >= 0);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_events_override_note' AND conrelid = 'application_events'::regclass
  ) THEN
    ALTER TABLE application_events
      ADD CONSTRAINT chk_events_override_note
      CHECK (NOT is_override OR length(btrim(coalesce(note, ''))) > 0);
  END IF;
END $$;

-- Phase 4E: Placement Drive Enhancements (non-destructive, idempotent)
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS preference_mode role_preference_mode NOT NULL DEFAULT 'none';
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS jd_key text;

CREATE TABLE IF NOT EXISTS job_profiles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id       uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  title        text NOT NULL CHECK (length(btrim(title)) >= 2),
  compensation text,
  description  text NOT NULL DEFAULT '',
  sort_order   integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, job_id)
);

CREATE TABLE IF NOT EXISTS job_rounds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id       uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) >= 2),
  scheduled_at timestamptz,
  details      text NOT NULL DEFAULT '',
  sort_order   integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS first_preference_profile_id uuid;
ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS second_preference_profile_id uuid;
ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS first_preference_title_snapshot text;
ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS second_preference_title_snapshot text;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fk_apps_first_pref_profile' AND conrelid = 'applications'::regclass
  ) THEN
    ALTER TABLE applications
      ADD CONSTRAINT fk_apps_first_pref_profile
      FOREIGN KEY (first_preference_profile_id, job_id)
      REFERENCES job_profiles (id, job_id)
      ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fk_apps_second_pref_profile' AND conrelid = 'applications'::regclass
  ) THEN
    ALTER TABLE applications
      ADD CONSTRAINT fk_apps_second_pref_profile
      FOREIGN KEY (second_preference_profile_id, job_id)
      REFERENCES job_profiles (id, job_id)
      ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_apps_distinct_preferences' AND conrelid = 'applications'::regclass
  ) THEN
    ALTER TABLE applications
      ADD CONSTRAINT chk_apps_distinct_preferences
      CHECK (
        first_preference_profile_id IS NULL
        OR second_preference_profile_id IS NULL
        OR first_preference_profile_id <> second_preference_profile_id
      );
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_apps_second_requires_first' AND conrelid = 'applications'::regclass
  ) THEN
    ALTER TABLE applications
      ADD CONSTRAINT chk_apps_second_requires_first
      CHECK (
        second_preference_profile_id IS NULL
        OR first_preference_profile_id IS NOT NULL
      );
  END IF;
END $$;

-- Phase A (CGPA approval workflow & academic metadata — non-destructive, idempotent)
ALTER TABLE student_profiles
  ADD COLUMN IF NOT EXISTS registration_number text;
ALTER TABLE student_profiles
  ADD COLUMN IF NOT EXISTS graduation_year integer;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_student_profiles_grad_year' AND conrelid = 'student_profiles'::regclass
  ) THEN
    ALTER TABLE student_profiles
      ADD CONSTRAINT chk_student_profiles_grad_year
      CHECK (graduation_year IS NULL OR (graduation_year >= 2000 AND graduation_year <= 2100));
  END IF;
END $$;

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS cgpa_snapshot numeric(4,2);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_apps_cgpa_snapshot' AND conrelid = 'applications'::regclass
  ) THEN
    ALTER TABLE applications
      ADD CONSTRAINT chk_apps_cgpa_snapshot
      CHECK (cgpa_snapshot IS NULL OR (cgpa_snapshot >= 0 AND cgpa_snapshot <= 10));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS cgpa_change_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_cgpa  numeric(4,2) NOT NULL CHECK (previous_cgpa >= 0 AND previous_cgpa <= 10),
  requested_cgpa numeric(4,2) NOT NULL CHECK (requested_cgpa >= 0 AND requested_cgpa <= 10),
  reason         text NOT NULL CHECK (length(btrim(reason)) >= 5),
  document_key   text,
  status         cgpa_request_status NOT NULL DEFAULT 'pending',
  reviewed_by    uuid REFERENCES users(id),
  review_note    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  reviewed_at    timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_cgpa_req_changed CHECK (requested_cgpa <> previous_cgpa),
  CONSTRAINT chk_cgpa_req_reject_note CHECK (
    status <> 'rejected' OR length(btrim(coalesce(review_note, ''))) >= 3
  ),
  CONSTRAINT chk_cgpa_req_review_meta CHECK (
    (status IN ('pending', 'withdrawn') AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved', 'rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

-- PostgreSQL persistent binary PDF storage (BYTEA — never Base64).
-- Ordinary metadata & listing queries read only key columns on student_profiles,
-- applications, jobs, and cgpa_change_requests without touching binary content.
CREATE TABLE IF NOT EXISTS stored_files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_key   text NOT NULL UNIQUE,
  filename   text NOT NULL,
  mime_type  text NOT NULL DEFAULT 'application/pdf',
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  content    bytea NOT NULL,
  is_staged  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_stored_files_staged_created
  ON stored_files (created_at)
  WHERE is_staged = true;
CREATE UNIQUE INDEX IF NOT EXISTS uq_student_profiles_reg_no
  ON student_profiles (lower(btrim(registration_number)))
  WHERE registration_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cgpa_req_one_pending_per_student
  ON cgpa_change_requests (student_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_cgpa_req_student_created
  ON cgpa_change_requests (student_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_cgpa_req_status_created
  ON cgpa_change_requests (status, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_jobs_company        ON jobs(company_id);
CREATE INDEX IF NOT EXISTS idx_jobs_open_deadline  ON jobs(is_open, deadline);
CREATE INDEX IF NOT EXISTS idx_job_profiles_job    ON job_profiles(job_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_job_rounds_job      ON job_rounds(job_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_apps_job            ON applications(job_id);
CREATE INDEX IF NOT EXISTS idx_apps_student        ON applications(student_id);
CREATE INDEX IF NOT EXISTS idx_apps_status         ON applications(status);
CREATE INDEX IF NOT EXISTS idx_apps_updated_at     ON applications(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_apps_resume_key     ON applications(resume_key) WHERE resume_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_apps_first_pref     ON applications(first_preference_profile_id) WHERE first_preference_profile_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_apps_second_pref    ON applications(second_preference_profile_id) WHERE second_preference_profile_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_application  ON application_events(application_id);
CREATE INDEX IF NOT EXISTS idx_events_overrides    ON application_events(created_at DESC) WHERE is_override = true;
CREATE INDEX IF NOT EXISTS idx_refresh_user        ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_expires     ON refresh_tokens(expires_at);
