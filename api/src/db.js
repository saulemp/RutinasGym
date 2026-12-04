import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const file = process.env.DB_PATH || '/mnt/videos/RutinasGymData/rutinas-gym.sqlite';
mkdirSync(dirname(file), { recursive: true });
export const db = new DatabaseSync(file);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

export function initDatabase() {
  db.exec(`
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
      gender TEXT CHECK(gender IS NULL OR gender IN ('Hombre','Mujer')),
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
      PRIMARY KEY(routine_id, exercise_id),
      UNIQUE(routine_id, position)
    );
    CREATE TABLE IF NOT EXISTS exercise_completions (
      completion_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES app_users(user_id),
      routine_id INTEGER NOT NULL REFERENCES member_routines(routine_id),
      exercise_id INTEGER NOT NULL REFERENCES exercises(exercise_id),
      training_day INTEGER NOT NULL CHECK(training_day BETWEEN 1 AND 7),
      performed_on TEXT NOT NULL,
      routine_name_snapshot TEXT,
      exercise_code_snapshot TEXT,
      exercise_name_snapshot TEXT,
      muscle_snapshot TEXT,
      completed INTEGER NOT NULL DEFAULT 1 CHECK(completed IN (0,1)),
      completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id,routine_id,exercise_id,performed_on)
    );
    CREATE INDEX IF NOT EXISTS exercise_completions_history_ix ON exercise_completions(user_id,performed_on,completed);
    CREATE TABLE IF NOT EXISTS member_weight_entries (
      weight_entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
      measured_on TEXT NOT NULL,
      weight_kg REAL NOT NULL CHECK(weight_kg > 0 AND weight_kg <= 500),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, measured_on)
    );
    CREATE INDEX IF NOT EXISTS member_weight_entries_history_ix ON member_weight_entries(user_id, measured_on DESC);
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
      target_gender TEXT CHECK(target_gender IS NULL OR target_gender IN ('Hombre','Mujer')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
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
  `);
  const userColumns = db.prepare('PRAGMA table_info(app_users)').all().map(column => column.name);
  if (!userColumns.includes('expires_on')) db.exec('ALTER TABLE app_users ADD COLUMN expires_on TEXT');
  if (!userColumns.includes('gender')) db.exec("ALTER TABLE app_users ADD COLUMN gender TEXT CHECK(gender IS NULL OR gender IN ('Hombre','Mujer'))");
  const exerciseColumns = db.prepare('PRAGMA table_info(exercises)').all().map(column => column.name);
  if (!exerciseColumns.includes('is_predefined')) db.exec('ALTER TABLE exercises ADD COLUMN is_predefined INTEGER NOT NULL DEFAULT 0 CHECK(is_predefined IN (0,1))');
  const planColumns = db.prepare('PRAGMA table_info(routine_plans)').all().map(column => column.name);
  if (!planColumns.includes('description')) db.exec("ALTER TABLE routine_plans ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  if (!planColumns.includes('target_gender')) db.exec("ALTER TABLE routine_plans ADD COLUMN target_gender TEXT CHECK(target_gender IS NULL OR target_gender IN ('Hombre','Mujer'))");
  db.exec('DROP INDEX IF EXISTS routine_plans_standard_ix');
  db.prepare("UPDATE routine_plans SET target_gender='Hombre',name='Predeterminada Hombre' WHERE is_standard=1 AND target_gender IS NULL").run();
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS routine_plans_standard_gender_ix ON routine_plans(target_gender) WHERE is_standard=1 AND target_gender IS NOT NULL");
  const completionColumns = db.prepare('PRAGMA table_info(exercise_completions)').all().map(column => column.name);
  for (const [name,type] of [['routine_name_snapshot','TEXT'],['exercise_code_snapshot','TEXT'],['exercise_name_snapshot','TEXT'],['muscle_snapshot','TEXT']]) {
    if (!completionColumns.includes(name)) db.exec(`ALTER TABLE exercise_completions ADD COLUMN ${name} ${type}`);
  }
  const standards = [
    [1, 'Lunes · Brazos, espalda y pecho', ['BRantebrazos','BRbiceps','BRhombros','BRtriceps','ESdorsales','ESromboides','EStrapecios','BRpecho']],
    [2, 'Martes · Piernas', ['PIcuadriceps','PIgluteos','PIisquiotibiales','PIGemelos']],
    [3, 'Miércoles · Brazos, espalda y pecho', ['BRantebrazos','BRbiceps','BRhombros','BRtriceps','ESdorsales','ESromboides','EStrapecios','BRpecho']],
    [4, 'Jueves · Piernas', ['PIcuadriceps','PIgluteos','PIisquiotibiales','PIGemelos']],
    [5, 'Viernes · Brazos, espalda y pecho', ['BRantebrazos','BRbiceps','BRhombros','BRtriceps','ESdorsales','ESromboides','EStrapecios','BRpecho']],
    [6, 'Sábado · Piernas', ['PIcuadriceps','PIgluteos','PIisquiotibiales','PIGemelos']]
  ];
  const addTemplate = db.prepare('INSERT OR IGNORE INTO routine_templates(routine_name,training_day) VALUES(?,?)');
  const getTemplate = db.prepare('SELECT template_id FROM routine_templates WHERE training_day=?');
  const addMuscle = db.prepare('INSERT OR IGNORE INTO routine_template_muscles(template_id,muscle,position) VALUES(?,?,?)');
  for (const [day,name,muscles] of standards) {
    addTemplate.run(name,day);
    const templateId = getTemplate.get(day).template_id;
    muscles.forEach((muscle,index)=>addMuscle.run(templateId,muscle,index+1));
  }
  // Create a separate editable default plan per gender, carrying forward the existing plan.
  if (!db.prepare("SELECT 1 FROM routine_plans WHERE is_standard=1 AND target_gender='Hombre'").get()) {
    const standardPlan=db.prepare("INSERT INTO routine_plans(name,is_standard,target_gender) VALUES(?,1,'Hombre')").run('Predeterminada Hombre');
    const addDay=db.prepare('INSERT INTO routine_plan_days(plan_id,training_day,name) VALUES(?,?,?)');
    const addExercise=db.prepare('INSERT INTO routine_plan_exercises(plan_day_id,exercise_id,position) VALUES(?,?,?)');
    const firstExercise=db.prepare('SELECT exercise_id FROM exercises WHERE is_active=1 AND muscle=? ORDER BY CAST(code AS INTEGER),code LIMIT 1');
    for (const [day,name,muscles] of standards) {
      const planDay=addDay.run(standardPlan.lastInsertRowid,day,name);
      let position=0;
      for (const muscle of muscles) {
        const exercise=firstExercise.get(muscle);
        if (exercise) addExercise.run(planDay.lastInsertRowid,exercise.exercise_id,++position);
      }
    }
  }
  if (!db.prepare("SELECT 1 FROM routine_plans WHERE is_standard=1 AND target_gender='Mujer'").get()) {
    const source=db.prepare("SELECT plan_id FROM routine_plans WHERE is_standard=1 AND target_gender='Hombre'").get();
    const planId=db.prepare("INSERT INTO routine_plans(name,is_standard,target_gender) VALUES(?,1,'Mujer')").run('Predeterminada Mujer').lastInsertRowid;
    const days=db.prepare('SELECT training_day,name FROM routine_plan_days WHERE plan_id=? ORDER BY training_day').all(source.plan_id);
    const exercises=db.prepare('SELECT e.code,pe.position FROM routine_plan_days d JOIN routine_plan_exercises pe ON pe.plan_day_id=d.plan_day_id JOIN exercises e ON e.exercise_id=pe.exercise_id WHERE d.plan_id=? AND d.training_day=? ORDER BY pe.position');
    const addDay=db.prepare('INSERT INTO routine_plan_days(plan_id,training_day,name) VALUES(?,?,?)');
    const addExercise=db.prepare('INSERT INTO routine_plan_exercises(plan_day_id,exercise_id,position) SELECT ?,exercise_id,? FROM exercises WHERE code=? AND is_active=1');
    for (const day of days) {
      const dayId=addDay.run(planId,day.training_day,day.name).lastInsertRowid;
      for (const exercise of exercises.all(source.plan_id,day.training_day)) addExercise.run(dayId,exercise.position,exercise.code);
    }
  }
}

export function withConnection(fn) { return Promise.resolve(fn(db)); }
export function closePool() { db.close(); }
