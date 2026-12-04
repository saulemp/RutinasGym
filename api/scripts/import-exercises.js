import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDatabase, closePool } from '../src/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const exercises = JSON.parse(await fs.readFile(path.join(here, '../data/seed-exercises.json'), 'utf8'));
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const identity = x => `${normalize(x.name)}|${normalize(x.muscle)}`;

const incomingByCode = new Map();
for (const x of exercises) {
  const code = String(x.code ?? '').trim();
  if (!/^\d+$/.test(code) || Number(code) <= 0) throw new Error(`Código inválido: ${code || '(vacío)'}`);
  if (incomingByCode.has(code)) throw new Error(`Código duplicado en la hoja: ${code}`);
  incomingByCode.set(code, x);
  if (!String(x.name ?? '').trim()) throw new Error(`Nombre vacío para el código ${code}`);
  for (const level of ['Basic', 'Advanced', 'Expert']) {
    if (!String(x[`setsReps${level}`] ?? '').trim()) throw new Error(`Falta series/repeticiones ${level} en el código ${code}`);
  }
}

try {
  initDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = db.prepare('SELECT exercise_id,code,name,muscle,is_predefined FROM exercises').all();
    const byCode = new Map(current.map(row => [row.code, row]));

    // If a spreadsheet exercise moved to a new, already-occupied code, carry its database identity
    // (and therefore its saved level prescriptions and routine/history references) to the new code.
    // Only auto-map an exact normalized name+muscle match that is unique on both sides.
    const obsolete = current.filter(row => row.is_predefined && !incomingByCode.has(row.code));
    const obsoleteByIdentity = new Map();
    for (const row of obsolete) {
      const key = identity(row);
      obsoleteByIdentity.set(key, [...(obsoleteByIdentity.get(key) ?? []), row]);
    }
    const incomingByIdentity = new Map();
    for (const x of exercises) {
      const key = identity(x);
      incomingByIdentity.set(key, [...(incomingByIdentity.get(key) ?? []), x]);
    }
    const renumbered = [];
    for (const [key, oldRows] of obsoleteByIdentity) {
      const newRows = incomingByIdentity.get(key) ?? [];
      if (oldRows.length !== 1 || newRows.length !== 1) continue;
      const old = oldRows[0], next = newRows[0], target = byCode.get(String(next.code));
      if (!target || identity(target) === key) continue;
      if (!target.is_predefined) throw new Error(`El código ${next.code} ya pertenece a un ejercicio creado desde la página; no se modificó.`);
      const legacyCode = `legacy-${target.code}-${target.exercise_id}`;
      db.prepare('UPDATE exercises SET code=?,is_active=0 WHERE exercise_id=?').run(legacyCode, target.exercise_id);
      db.prepare('UPDATE exercises SET code=? WHERE exercise_id=?').run(String(next.code), old.exercise_id);
      byCode.delete(target.code);
      byCode.set(String(next.code), { ...old, code: String(next.code) });
      renumbered.push(`${old.code}->${next.code}`);
    }

    const upsert = db.prepare(`INSERT INTO exercises(
      code,name,image_url,description,muscle,sets_reps_basic,sets_reps_advanced,sets_reps_expert,is_predefined,is_active
    ) VALUES(?,?,?,?,?,?,?,?,1,1)
    ON CONFLICT(code) DO UPDATE SET
      name=excluded.name,
      image_url=excluded.image_url,
      description=excluded.description,
      muscle=excluded.muscle,
      is_predefined=1,
      is_active=1`);
    const existing = db.prepare('SELECT is_predefined FROM exercises WHERE code=?');
    let inserted = 0;
    let refreshed = 0;
    for (const x of exercises) {
      const code = String(x.code).trim();
      const row = existing.get(code);
      if (row && !row.is_predefined) {
        throw new Error(`El código de Excel ${code} ya pertenece a un ejercicio creado desde la página; no se modificó.`);
      }
      upsert.run(
        code,
        String(x.name).trim(),
        String(x.image ?? '').trim() || null,
        String(x.description ?? '').trim(),
        String(x.muscle ?? '').trim() || null,
        String(x.setsRepsBasic).trim(),
        String(x.setsRepsAdvanced).trim(),
        String(x.setsRepsExpert).trim(),
      );
      if (row) refreshed += 1;
      else inserted += 1;
    }

    const placeholders = [...incomingByCode.keys()].map(() => '?').join(',');
    db.prepare(`UPDATE exercises SET is_active=0 WHERE is_predefined=1 AND code NOT IN (${placeholders})`).run(...incomingByCode.keys());
    db.exec('COMMIT');
    console.log(`Imported ${exercises.length} spreadsheet records (${inserted} new, ${refreshed} refreshed; ${renumbered.length} renumbered: ${renumbered.join(', ') || 'none'}).`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
} catch (e) {
  console.error('Exercise import failed:', e.message);
  process.exitCode = 1;
} finally {
  try { closePool(); } catch {}
}
