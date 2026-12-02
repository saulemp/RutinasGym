-- SQLite schema. The live API initializes this idempotently at startup.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  document_norm TEXT NOT NULL UNIQUE,
  username_norm TEXT UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  difficulty_level TEXT NOT NULL DEFAULT 'Basico' CHECK(difficulty_level IN ('Basico','Avanzado','Experto')),
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  expires_on TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS exercises (
  exercise_id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  image_url TEXT,
  description TEXT NOT NULL,
  muscle TEXT,
  sets_reps_basic TEXT NOT NULL,
  sets_reps_advanced TEXT NOT NULL,
  sets_reps_expert TEXT NOT NULL,
  is_predefined INTEGER NOT NULL DEFAULT 0 CHECK(is_predefined IN (0,1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS member_routines (
  routine_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES app_users(user_id),
  routine_name TEXT NOT NULL,
  training_day INTEGER NOT NULL CHECK(training_day BETWEEN 1 AND 7),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, training_day)
);

CREATE TABLE IF NOT EXISTS routine_exercises (
  routine_id INTEGER NOT NULL REFERENCES member_routines(routine_id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(exercise_id),
  position INTEGER NOT NULL,
  sets_reps_override TEXT,
  PRIMARY KEY (routine_id, exercise_id),
  UNIQUE (routine_id, position)
);

CREATE TABLE IF NOT EXISTS routine_templates (
  template_id INTEGER PRIMARY KEY AUTOINCREMENT,
  routine_name TEXT NOT NULL,
  training_day INTEGER NOT NULL UNIQUE CHECK(training_day BETWEEN 1 AND 6),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS routine_template_muscles (
  template_id INTEGER NOT NULL REFERENCES routine_templates(template_id) ON DELETE CASCADE,
  muscle TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY(template_id,muscle),
  UNIQUE(template_id,position)
);

CREATE TABLE IF NOT EXISTS routine_plans (
  plan_id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_standard INTEGER NOT NULL DEFAULT 0 CHECK(is_standard IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS routine_plans_standard_ix ON routine_plans(is_standard) WHERE is_standard=1;
CREATE TABLE IF NOT EXISTS routine_plan_days (
  plan_day_id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES routine_plans(plan_id) ON DELETE CASCADE,
  training_day INTEGER NOT NULL CHECK(training_day BETWEEN 1 AND 7),
  name TEXT NOT NULL,
  UNIQUE(plan_id,training_day)
);
CREATE TABLE IF NOT EXISTS routine_plan_exercises (
  plan_day_id INTEGER NOT NULL REFERENCES routine_plan_days(plan_day_id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(exercise_id),
  position INTEGER NOT NULL,
  PRIMARY KEY(plan_day_id,exercise_id),
  UNIQUE(plan_day_id,position)
);

CREATE INDEX IF NOT EXISTS member_routines_user_ix ON member_routines(user_id, is_active);
CREATE INDEX IF NOT EXISTS routine_exercises_position_ix ON routine_exercises(routine_id, position);
CREATE INDEX IF NOT EXISTS app_users_document_ix ON app_users(document_norm);
