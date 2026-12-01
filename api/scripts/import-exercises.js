import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withConnection, closePool } from '../src/db.js';
const here=path.dirname(fileURLToPath(import.meta.url));
const exercises=JSON.parse(await fs.readFile(path.join(here,'../data/seed-exercises.json'),'utf8'));
try{
  await withConnection(async c=>{
    for(const x of exercises){
      const value=String(x.setsReps||'').trim()||'3 x 10';
      await c.execute(`MERGE INTO exercises dst USING (SELECT :code code FROM dual) src ON (dst.code=src.code) WHEN MATCHED THEN UPDATE SET dst.name=:name,dst.image_url=:image,dst.description=:description,dst.muscle=:muscle,dst.sets_reps_basic=:basic,dst.sets_reps_advanced=:advanced,dst.sets_reps_expert=:expert,dst.is_active=1 WHEN NOT MATCHED THEN INSERT (code,name,image_url,description,muscle,sets_reps_basic,sets_reps_advanced,sets_reps_expert) VALUES (:code,:name,:image,:description,:muscle,:basic,:advanced,:expert)`,{code:x.code,name:x.name,image:x.image||null,description:x.description||'Descripción pendiente.',muscle:x.muscle||null,basic:value,advanced:value,expert:value});
    }
    await c.commit();
  });
  console.log(`Imported ${exercises.length} exercise records. Legacy sets/reps were copied to each level; instructors can edit level-specific values for new exercises.`);
} catch(e) {console.error('Exercise import failed:',e.message);process.exitCode=1;}
finally {try{await closePool();}catch{}}
