import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { db, initDatabase } from './db.js';
import { issueSession, clearSession, requireAuth, requireAdmin } from './auth.js';

initDatabase();
const app = express();
const port = Number(process.env.PORT || 3001);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin(origin, cb) { if (!origin || allowedOrigins.includes(origin)) return cb(null, true); cb(new Error('Origin not allowed')); }, credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.get('/api/health', (_req, res) => res.json({ ok: true, database: 'connected', engine: 'sqlite' }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados intentos. Intenta nuevamente en 15 minutos.' } });
function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const identifier = String(req.body?.login ?? req.body?.document ?? '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password || password.length > 200) return res.status(400).json({ error: 'Ingresa usuario o cédula y contraseña.' });
    const norm = identifier.replace(/[^0-9a-z]/gi, '').toUpperCase();
    const row = db.prepare(`SELECT user_id, full_name, password_hash, role, difficulty_level, is_active, expires_on FROM app_users WHERE document_norm=? OR username_norm=?`).get(norm, norm);
    if (!row || row.is_active !== 1 || !(await bcrypt.compare(password, row.password_hash))) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    const today = new Date().toISOString().slice(0, 10);
    if (row.role === 'member' && row.expires_on && row.expires_on < today) return res.status(403).json({ error: `Tu acceso venció el ${row.expires_on.split('-').reverse().join('/')}. Contacta al instructor.` });
    const token = await issueSession(res, { user_id: row.user_id, full_name: row.full_name, role: row.role });
    res.json({ token, user: { id: row.user_id, name: row.full_name, role: row.role, level: row.difficulty_level, expiresOn: row.expires_on } });
  } catch (e) { next(e); }
});
app.post('/api/auth/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });
app.get('/api/auth/me', requireAuth, (req, res) => {
  const row = db.prepare(`SELECT user_id, document_id, full_name, role, difficulty_level, expires_on FROM app_users WHERE user_id=? AND is_active=1`).get(req.auth.userId);
  if (!row) { clearSession(res); return res.status(401).json({ error: 'Cuenta inactiva.' }); }
  if (row.role === 'member' && row.expires_on && row.expires_on < new Date().toISOString().slice(0, 10)) { clearSession(res); return res.status(403).json({ error: `Tu acceso venció el ${row.expires_on.split('-').reverse().join('/')}. Contacta al instructor.` }); }
  res.json({ user: { id: row.user_id, document: row.document_id, name: row.full_name, role: row.role, level: row.difficulty_level, expiresOn: row.expires_on } });
});
app.get('/api/exercises', requireAuth, (_req, res) => {
  const exercises = db.prepare(`SELECT code, name, image_url, description, muscle, sets_reps_basic, sets_reps_advanced, sets_reps_expert FROM exercises WHERE is_active=1 ORDER BY code`).all()
    .map(x => ({ code:x.code, name:x.name, image:x.image_url, description:x.description, muscle:x.muscle, levels:{Basico:x.sets_reps_basic,Avanzado:x.sets_reps_advanced,Experto:x.sets_reps_expert} }));
  res.json({ exercises });
});
app.get('/api/routines/today', requireAuth, (req, res) => {
  const day = new Date().getDay() || 7;
  const user = db.prepare(`SELECT user_id, full_name, difficulty_level FROM app_users WHERE user_id=? AND is_active=1`).get(req.auth.userId);
  if (!user) return res.status(404).json({error:'Usuario no encontrado.'});
  const assignedRoutine=db.prepare(`SELECT routine_name FROM member_routines WHERE user_id=? AND training_day=? AND is_active=1`).get(req.auth.userId,day);
  const rows = db.prepare(`SELECT mr.routine_name, e.code, e.name, e.image_url, e.description, e.muscle, e.sets_reps_basic, e.sets_reps_advanced, e.sets_reps_expert, re.sets_reps_override FROM member_routines mr JOIN routine_exercises re ON re.routine_id=mr.routine_id JOIN exercises e ON e.exercise_id=re.exercise_id WHERE mr.user_id=? AND mr.training_day=? AND mr.is_active=1 AND e.is_active=1 ORDER BY re.position`).all(req.auth.userId,day);
  const levelKey = {Basico:'sets_reps_basic',Avanzado:'sets_reps_advanced',Experto:'sets_reps_expert'}[user.difficulty_level];
  res.json({routine:{name:user.full_name,level:user.difficulty_level,plan:rows[0]?.routine_name||assignedRoutine?.routine_name||(day===7?'Descanso':null),exercises:rows.map(x=>({code:x.code,name:x.name,image:x.image_url,description:x.description,muscle:x.muscle,setsReps:x.sets_reps_override||x[levelKey]}))}});
});
function readRoutinePlan(planId) {
  const plan=db.prepare('SELECT plan_id,name,description,is_standard FROM routine_plans WHERE plan_id=?').get(planId);
  if(!plan)return null;
  const rows=db.prepare(`SELECT d.plan_day_id,d.training_day,d.name AS day_name,e.code,e.name AS exercise_name,e.muscle,e.image_url,e.description,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert
    FROM routine_plan_days d LEFT JOIN routine_plan_exercises pe ON pe.plan_day_id=d.plan_day_id
    LEFT JOIN exercises e ON e.exercise_id=pe.exercise_id AND e.is_active=1
    WHERE d.plan_id=? ORDER BY d.training_day,pe.position`).all(planId);
  const days=new Map();
  for(const row of rows){if(!days.has(row.training_day))days.set(row.training_day,{day:row.training_day,name:row.day_name,exercises:[]});if(row.code)days.get(row.training_day).exercises.push({code:row.code,name:row.exercise_name,muscle:row.muscle,image:row.image_url,description:row.description,levels:{Basico:row.sets_reps_basic,Avanzado:row.sets_reps_advanced,Experto:row.sets_reps_expert}});}
  return {id:plan.plan_id,name:plan.name,description:plan.description,isStandard:Boolean(plan.is_standard),days:[...days.values()]};
}
app.get('/api/admin/routine-plans', requireAuth, requireAdmin, (_req,res)=>{
  const plans=db.prepare(`SELECT p.plan_id,p.name,p.description,p.is_standard,COUNT(DISTINCT d.plan_day_id) AS day_count,COUNT(pe.exercise_id) AS exercise_count
    FROM routine_plans p LEFT JOIN routine_plan_days d ON d.plan_id=p.plan_id LEFT JOIN routine_plan_exercises pe ON pe.plan_day_id=d.plan_day_id
    GROUP BY p.plan_id ORDER BY p.is_standard DESC,p.name COLLATE NOCASE`).all()
    .map(p=>({id:p.plan_id,name:p.name,description:p.description,isStandard:Boolean(p.is_standard),dayCount:p.day_count,exerciseCount:p.exercise_count}));
  res.json({plans});
});
app.get('/api/admin/routine-plans/:id', requireAuth, requireAdmin, (req,res)=>{
  const plan=readRoutinePlan(Number(req.params.id));
  if(!plan)return res.status(404).json({error:'Rutina no encontrada.'});
  res.json({plan});
});
app.post('/api/admin/routine-plans', requireAuth, requireAdmin, (req,res,next)=>saveRoutinePlan(req,res,next,false));
app.put('/api/admin/routine-plans/:id', requireAuth, requireAdmin, (req,res,next)=>saveRoutinePlan(req,res,next,true));
function saveRoutinePlan(req,res,next,isUpdate){
  try{
    const id=isUpdate?Number(req.params.id):null,name=String(req.body?.name||'').trim(),description=String(req.body?.description||'').trim(),days=req.body?.days;
    if((isUpdate&&(!Number.isSafeInteger(id)||!db.prepare('SELECT 1 FROM routine_plans WHERE plan_id=?').get(id)))||!name||name.length>120||description.length>240||!Array.isArray(days)||days.length>7)return res.status(400).json({error:'Nombre, descripción o días de rutina inválidos.'});
    const seenDays=new Set();
    for(const day of days){const number=Number(day.day);
      if(!Number.isInteger(number)||number<1||number>7||seenDays.has(number)||!String(day.name||'').trim()||String(day.name).length>120||!Array.isArray(day.exercises)||day.exercises.length>60)return res.status(400).json({error:'Cada día debe tener nombre y no puede repetir ejercicios.'});
      const codes=day.exercises.map(x=>String(x.code||''));
      if(new Set(codes).size!==codes.length)return res.status(400).json({error:'No se puede repetir el mismo ejercicio en un día.'});
      seenDays.add(number);
    }
    db.exec('BEGIN IMMEDIATE');
    try{
      let planId=id;
      if(isUpdate)db.prepare('UPDATE routine_plans SET name=?,description=?,updated_at=CURRENT_TIMESTAMP WHERE plan_id=?').run(name,description,id);
      else planId=db.prepare('INSERT INTO routine_plans(name,description) VALUES(?,?)').run(name,description).lastInsertRowid;
      db.prepare('DELETE FROM routine_plan_days WHERE plan_id=?').run(planId);
      const addDay=db.prepare('INSERT INTO routine_plan_days(plan_id,training_day,name) VALUES(?,?,?)');
      const addExercise=db.prepare('INSERT INTO routine_plan_exercises(plan_day_id,exercise_id,position) SELECT ?,exercise_id,? FROM exercises WHERE code=? AND is_active=1');
      for(const day of days){const result=addDay.run(planId,Number(day.day),String(day.name).trim());let position=0;for(const exercise of day.exercises||[]){const inserted=addExercise.run(result.lastInsertRowid,++position,String(exercise.code||''));if(inserted.changes!==1)throw new Error('Código de ejercicio desconocido.');}}
      db.exec('COMMIT');
      res.status(isUpdate?200:201).json({ok:true,plan:readRoutinePlan(planId)});
    }catch(e){db.exec('ROLLBACK');throw e;}
  }catch(e){next(e);}
}
app.post('/api/admin/users/:id/assign-routine-plan', requireAuth, requireAdmin, (req,res,next)=>{
  try{
    const userId=Number(req.params.id),plan=readRoutinePlan(Number(req.body?.planId));
    if(!Number.isSafeInteger(userId)||!db.prepare(`SELECT 1 FROM app_users WHERE user_id=? AND is_active=1 AND role='member'`).get(userId))return res.status(404).json({error:'Usuario no encontrado.'});
    if(!plan||!plan.days.length)return res.status(400).json({error:'La rutina no tiene días para asignar.'});
    db.exec('BEGIN IMMEDIATE');
    try{
      // Assigning a plan replaces the member's weekly schedule, not only matching days.
      db.prepare('UPDATE member_routines SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE user_id=?').run(userId);
      for(const day of plan.days){
        let current=db.prepare('SELECT routine_id FROM member_routines WHERE user_id=? AND training_day=?').get(userId,day.day);let routineId;
        if(current){routineId=current.routine_id;db.prepare('UPDATE member_routines SET routine_name=?,is_active=1,updated_at=CURRENT_TIMESTAMP WHERE routine_id=?').run(day.name,routineId);db.prepare('DELETE FROM routine_exercises WHERE routine_id=?').run(routineId);}
        else routineId=db.prepare('INSERT INTO member_routines(user_id,routine_name,training_day) VALUES(?,?,?)').run(userId,day.name,day.day).lastInsertRowid;
        const add=db.prepare('INSERT INTO routine_exercises(routine_id,exercise_id,position) SELECT ?,exercise_id,? FROM exercises WHERE code=? AND is_active=1');
        day.exercises.forEach((exercise,index)=>{if(add.run(routineId,index+1,exercise.code).changes!==1)throw new Error('Código de ejercicio desconocido.');});
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    res.json({ok:true,assignedDays:plan.days.length});
  }catch(e){next(e);}
});
app.post('/api/admin/users', requireAuth, requireAdmin, async (req,res,next)=>{
  try{
    const document=String(req.body?.document||'').trim(), name=String(req.body?.name||'').trim(), password=String(req.body?.password||''), level=String(req.body?.level||'Basico'), expiresOn=String(req.body?.expiresOn||'').trim();
    const norm=document.replace(/[^0-9a-z]/gi,'').toUpperCase();
    if(!norm||norm.length>32||!name||name.length>160||password.length<10||password.length>200||!['Basico','Avanzado','Experto'].includes(level)||!isValidDate(expiresOn)||expiresOn<new Date().toISOString().slice(0,10))return res.status(400).json({error:'Completa nombre, documento, nivel, vencimiento futuro y contraseña inicial válida (mínimo 10 caracteres).'});
    const hash=await bcrypt.hash(password,12);
    db.exec('BEGIN IMMEDIATE');
    let exercisesAssigned=0;
    try {
      const inserted=db.prepare(`INSERT INTO app_users(document_id,document_norm,full_name,password_hash,difficulty_level,role,expires_on) VALUES(?,?,?,?,?,'member',?)`).run(document,norm,name,hash,level,expiresOn);
      const userId=inserted.lastInsertRowid;
      const standard=db.prepare('SELECT plan_id FROM routine_plans WHERE is_standard=1').get();
      const planDays=standard?db.prepare('SELECT plan_day_id,training_day,name FROM routine_plan_days WHERE plan_id=? ORDER BY training_day').all(standard.plan_id):[];
      const planExercises=standard?db.prepare(`SELECT e.exercise_id FROM routine_plan_exercises pe JOIN exercises e ON e.exercise_id=pe.exercise_id WHERE pe.plan_day_id=? AND e.is_active=1 ORDER BY pe.position`):null;
      const addRoutine=db.prepare('INSERT INTO member_routines(user_id,routine_name,training_day) VALUES(?,?,?)');
      const addExercise=db.prepare('INSERT INTO routine_exercises(routine_id,exercise_id,position) VALUES(?,?,?)');
      for(const day of planDays){
        const routine=addRoutine.run(userId,day.name,day.training_day);
        let position=0;
        for(const candidate of planExercises.all(day.plan_day_id)){addExercise.run(routine.lastInsertRowid,candidate.exercise_id,++position);exercisesAssigned++;}
      }
      db.exec('COMMIT');
    } catch(e) { db.exec('ROLLBACK'); throw e; }
    res.status(201).json({ok:true,routinesAssigned:6,exercisesAssigned});
  }catch(e){if(String(e.message).includes('UNIQUE'))return res.status(409).json({error:'Ya existe una cuenta con ese documento.'});next(e);}
});
app.get('/api/admin/users/search', requireAuth, requireAdmin, (req, res) => {
  const raw=String(req.query.document||'').trim();
  if(!raw)return res.status(400).json({error:'Ingresa el documento para buscar.'});
  const norm=raw.replace(/[^0-9a-z]/gi,'').toUpperCase();
  const users=db.prepare(`SELECT user_id,document_id,full_name,difficulty_level,expires_on FROM app_users WHERE is_active=1 AND role='member' AND document_norm LIKE ? ORDER BY full_name COLLATE NOCASE LIMIT 20`).all(`%${norm}%`)
    .map(x=>({id:x.user_id,document:x.document_id,name:x.full_name,level:x.difficulty_level,expiresOn:x.expires_on}));
  res.json({users});
});
app.get('/api/admin/users', requireAuth, requireAdmin, (_req,res)=>{
  const users=db.prepare(`SELECT user_id,document_id,full_name,difficulty_level,expires_on FROM app_users WHERE is_active=1 AND role='member' ORDER BY full_name COLLATE NOCASE`).all()
    .map(x=>({id:x.user_id,document:x.document_id,name:x.full_name,level:x.difficulty_level,expiresOn:x.expires_on}));
  res.json({users});
});
app.get('/api/admin/users/:id', requireAuth, requireAdmin, (req,res)=>{
  const x=db.prepare(`SELECT user_id,document_id,full_name,difficulty_level,expires_on,created_at FROM app_users WHERE user_id=? AND is_active=1 AND role='member'`).get(Number(req.params.id));
  if(!x)return res.status(404).json({error:'Usuario no encontrado.'});
  res.json({user:{id:x.user_id,document:x.document_id,name:x.full_name,level:x.difficulty_level,expiresOn:x.expires_on,createdAt:x.created_at}});
});
app.get('/api/admin/users/:id/routines', requireAuth, requireAdmin, (req,res)=>{
  const rows=db.prepare(`SELECT mr.routine_id,mr.routine_name,mr.training_day,e.code,e.name,e.image_url,e.description,e.muscle,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert,re.position,re.sets_reps_override FROM member_routines mr LEFT JOIN routine_exercises re ON re.routine_id=mr.routine_id LEFT JOIN exercises e ON e.exercise_id=re.exercise_id AND e.is_active=1 WHERE mr.user_id=? AND mr.is_active=1 ORDER BY mr.training_day,re.position`).all(Number(req.params.id));
  const map=new Map();
  for(const x of rows){const d=x.training_day;if(!map.has(d))map.set(d,{day:d,name:x.routine_name,exercises:[]});if(x.code)map.get(d).exercises.push({code:x.code,name:x.name,image:x.image_url,description:x.description,muscle:x.muscle,position:x.position,override:x.sets_reps_override,levels:{Basico:x.sets_reps_basic,Avanzado:x.sets_reps_advanced,Experto:x.sets_reps_expert}});}
  res.json({routines:[...map.values()]});
});
app.put('/api/admin/users/:id/routines', requireAuth, requireAdmin, (req,res,next)=>{
  try{
    const id=Number(req.params.id),level=req.body?.level,routines=req.body?.routines,expiresOn=String(req.body?.expiresOn||'').trim();
    if(!Number.isSafeInteger(id)||!['Basico','Avanzado','Experto'].includes(level)||!Array.isArray(routines)||routines.length>7||!isValidDate(expiresOn))return res.status(400).json({error:'Datos de usuario o rutina inválidos.'});
    const user=db.prepare(`SELECT user_id FROM app_users WHERE user_id=? AND is_active=1`).get(id);if(!user)return res.status(404).json({error:'Usuario no encontrado.'});
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare(`UPDATE app_users SET difficulty_level=?,expires_on=? WHERE user_id=?`).run(level,expiresOn,id);
      const daySeen=new Set();
      for(const routine of routines){const day=Number(routine.day);const codes=[...new Set((routine.exercises||[]).map(x=>String(x.code)))];if(day<1||day>7||daySeen.has(day)||codes.length>60)throw new Error('Datos de rutina inválidos.');daySeen.add(day);if(day===7&&codes.length===0)continue;
        let current=db.prepare(`SELECT routine_id FROM member_routines WHERE user_id=? AND training_day=?`).get(id,day);let rid;
        if(current){rid=current.routine_id;db.prepare(`UPDATE member_routines SET routine_name=?,is_active=1,updated_at=CURRENT_TIMESTAMP WHERE routine_id=?`).run(String(routine.name||'Rutina').slice(0,160),rid);db.prepare(`DELETE FROM routine_exercises WHERE routine_id=?`).run(rid);}
        else{const out=db.prepare(`INSERT INTO member_routines(user_id,routine_name,training_day) VALUES(?,?,?)`).run(id,String(routine.name||'Rutina').slice(0,160),day);rid=out.lastInsertRowid;}
        const insert=db.prepare(`INSERT INTO routine_exercises(routine_id,exercise_id,position) SELECT ?,exercise_id,? FROM exercises WHERE code=? AND is_active=1`);
        for(let i=0;i<codes.length;i++){const result=insert.run(rid,i+1,codes[i]);if(result.changes!==1)throw new Error('Código de ejercicio desconocido.');}
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    res.json({ok:true});
  }catch(e){next(e);}
});
app.post('/api/admin/exercises', requireAuth, requireAdmin, (req,res,next)=>{
  try{
    const x=req.body||{},code=String(x.code||'').trim(),name=String(x.name||'').trim(),description=String(x.description||'').trim(),levels=x.levels||{};
    if(!/^[A-Z0-9][A-Z0-9_-]{0,31}$/i.test(code)||!name||!description||!levels.Basico||!levels.Avanzado||!levels.Experto)return res.status(400).json({error:'Completa código, nombre, descripción y los tres niveles.'});
    db.prepare(`INSERT INTO exercises(code,name,image_url,description,muscle,sets_reps_basic,sets_reps_advanced,sets_reps_expert) VALUES(?,?,?,?,?,?,?,?)`).run(code,name,x.image||null,description,x.muscle||null,levels.Basico,levels.Avanzado,levels.Experto);
    res.status(201).json({ok:true,code});
  }catch(e){if(String(e.message).includes('UNIQUE'))return res.status(409).json({error:'Ese código de ejercicio ya existe.'});next(e);}
});
app.use((err,_req,res,_next)=>{console.error('API error:',err.message);if(res.headersSent)return;res.status(500).json({error:'No se pudo completar la solicitud.'});});
const host=process.env.HOST || '127.0.0.1';
app.listen(port,host,()=>console.log(`RutinasGym API listening on ${host}:${port}`));
