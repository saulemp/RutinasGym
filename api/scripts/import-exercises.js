import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDatabase, closePool } from '../src/db.js';

const here=path.dirname(fileURLToPath(import.meta.url));
const exercises=JSON.parse(await fs.readFile(path.join(here,'../data/seed-exercises.json'),'utf8'));
try{
  initDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const upsert=db.prepare(`INSERT INTO exercises(code,name,image_url,description,muscle,sets_reps_basic,sets_reps_advanced,sets_reps_expert,is_predefined,is_active)
      VALUES(?,?,?,?,?,?,?,?,1,1) ON CONFLICT(code) DO UPDATE SET name=excluded.name,image_url=excluded.image_url,description=excluded.description,muscle=excluded.muscle,is_predefined=1,is_active=1`);
    const existing=db.prepare('SELECT is_predefined FROM exercises WHERE code=?');
    for(const x of exercises){
      const code=String(x.code),row=existing.get(code);
      if(row&&!row.is_predefined)throw new Error(`El código de Excel ${code} ya pertenece a un ejercicio creado desde la página; no se modificó.`);
      const value=String(x.setsReps||'').trim()||'3 x 10';
      upsert.run(code,x.name,x.image||null,x.description||'Descripción pendiente.',x.muscle||null,value,value,value);
    }
    // Retire the spreadsheet's ten replaced legacy codes, without touching instructor-created entries.
    db.prepare(`UPDATE exercises SET is_active=0 WHERE code BETWEEN '140' AND '149'`).run();
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
  console.log(`Imported ${exercises.length} exercise records.`);
} catch(e) {console.error('Exercise import failed:',e.message);process.exitCode=1;}
finally {try{closePool();}catch{}}
