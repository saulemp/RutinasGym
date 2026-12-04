import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDatabase, closePool } from '../src/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const exercises = JSON.parse(await fs.readFile(path.join(here, '../data/seed-exercises.json'), 'utf8'));

const seen = new Set();
for (const x of exercises) {
  const code = String(x.code ?? '').trim();
  if (!/^\d+$/.test(code) || Number(code) <= 0) throw new Error(`Código inválido: ${code || '(vacío)'}`);
  if (seen.has(code)) throw new Error(`Código duplicado en la hoja: ${code}`);
  seen.add(code);
  if (!String(x.name ?? '').trim()) throw new Error(`Nombre vacío para el código ${code}`);
  for (const level of ['Basic', 'Advanced', 'Expert']) {
    if (!String(x[`setsReps${level}`] ?? '').trim()) throw new Error(`Falta series/repeticiones ${level} en el código ${code}`);
  }
}

try {
  initDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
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
    // Retire the spreadsheet's ten replaced legacy codes, without touching instructor-created entries.
    db.prepare(`UPDATE exercises SET is_active=0 WHERE code BETWEEN '140' AND '149' AND is_predefined=1`).run();
    db.exec('COMMIT');
    console.log(`Imported ${exercises.length} spreadsheet records (${inserted} new, ${refreshed} refreshed).`);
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
