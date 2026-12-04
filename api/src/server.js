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
function oneMonthFromToday() {
  const now=new Date(),day=now.getUTCDate(),next=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1));
  const lastDay=new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate();
  next.setUTCDate(Math.min(day,lastDay));
  return next.toISOString().slice(0,10);
}
function searchText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}
function searchCompact(value) {
  return searchText(value).replace(/[^a-z0-9]/g, '');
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
  const exercises = db.prepare(`SELECT code, name, image_url, description, muscle, sets_reps_basic, sets_reps_advanced, sets_reps_expert, is_predefined FROM exercises WHERE is_active=1 ORDER BY code`).all()
    .map(x => ({ code:x.code, name:x.name, image:x.image_url, description:x.description, muscle:x.muscle, isPredefined:Boolean(x.is_predefined), levels:{Basico:x.sets_reps_basic,Avanzado:x.sets_reps_advanced,Experto:x.sets_reps_expert} }));
  res.json({ exercises });
});
app.get('/api/routines/today', requireAuth, (req, res) => {
  const day = new Date().getDay() || 7;
  const today = new Date().toISOString().slice(0,10);
  const user = db.prepare(`SELECT user_id, full_name, difficulty_level FROM app_users WHERE user_id=? AND is_active=1`).get(req.auth.userId);
  if (!user) return res.status(404).json({error:'Usuario no encontrado.'});
  const assignedRoutine=db.prepare(`SELECT routine_id,routine_name FROM member_routines WHERE user_id=? AND training_day=? AND is_active=1`).get(req.auth.userId,day);
  const rows = db.prepare(`SELECT mr.routine_id,mr.routine_name,e.code,e.name,e.image_url,e.description,e.muscle,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert,re.sets_reps_override,COALESCE(ec.completed,0) AS completed FROM member_routines mr JOIN routine_exercises re ON re.routine_id=mr.routine_id JOIN exercises e ON e.exercise_id=re.exercise_id LEFT JOIN exercise_completions ec ON ec.user_id=mr.user_id AND ec.routine_id=mr.routine_id AND ec.exercise_id=e.exercise_id AND ec.performed_on=? AND ec.completed=1 WHERE mr.user_id=? AND mr.training_day=? AND mr.is_active=1 AND e.is_active=1 ORDER BY re.position`).all(today,req.auth.userId,day);
  const levelKey = {Basico:'sets_reps_basic',Avanzado:'sets_reps_advanced',Experto:'sets_reps_expert'}[user.difficulty_level];
  res.json({routine:{day,routineId:rows[0]?.routine_id||assignedRoutine?.routine_id||null,name:user.full_name,level:user.difficulty_level,plan:rows[0]?.routine_name||assignedRoutine?.routine_name||(day===7?'Descanso':null),exercises:rows.map(x=>({code:x.code,name:x.name,image:x.image_url,description:x.description,muscle:x.muscle,setsReps:x.sets_reps_override||x[levelKey],completed:Boolean(x.completed)}))}});
});
app.get('/api/routines/week', requireAuth, (req,res)=>{
  const today=new Date().toISOString().slice(0,10);
  const rows=db.prepare(`SELECT mr.routine_id,mr.routine_name,mr.training_day,e.code,e.name,e.image_url,e.description,e.muscle,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert,re.sets_reps_override,COALESCE(ec.completed,0) AS completed FROM member_routines mr LEFT JOIN routine_exercises re ON re.routine_id=mr.routine_id LEFT JOIN exercises e ON e.exercise_id=re.exercise_id AND e.is_active=1 LEFT JOIN exercise_completions ec ON ec.user_id=mr.user_id AND ec.routine_id=mr.routine_id AND ec.exercise_id=e.exercise_id AND ec.performed_on=? AND ec.completed=1 WHERE mr.user_id=? AND mr.is_active=1 ORDER BY mr.training_day,re.position`).all(today,req.auth.userId);
  const user=db.prepare('SELECT difficulty_level FROM app_users WHERE user_id=? AND is_active=1').get(req.auth.userId);
  const levelKey={Basico:'sets_reps_basic',Avanzado:'sets_reps_advanced',Experto:'sets_reps_expert'}[user?.difficulty_level];
  const days=new Map();for(const x of rows){if(!days.has(x.training_day))days.set(x.training_day,{routineId:x.routine_id,day:x.training_day,name:x.routine_name,exercises:[]});if(x.code)days.get(x.training_day).exercises.push({code:x.code,name:x.name,image:x.image_url,description:x.description,muscle:x.muscle,setsReps:x.sets_reps_override||x[levelKey],completed:Boolean(x.completed)});}
  res.json({days:[...days.values()],today:new Date().getDay()||7});
});
app.put('/api/routines/completion', requireAuth, (req,res,next)=>{
  try{
    if(req.auth.role!=='member')return res.status(403).json({error:'Solo los usuarios pueden registrar sus ejercicios.'});
    const routineId=Number(req.body?.routineId),code=String(req.body?.code||''),completed=Boolean(req.body?.completed);
    const row=db.prepare(`SELECT mr.routine_id,mr.training_day,mr.routine_name,e.exercise_id,e.code,e.name,e.muscle FROM member_routines mr JOIN routine_exercises re ON re.routine_id=mr.routine_id JOIN exercises e ON e.exercise_id=re.exercise_id WHERE mr.routine_id=? AND mr.user_id=? AND mr.is_active=1 AND e.code=? AND e.is_active=1`).get(routineId,req.auth.userId,code);
    if(!row)return res.status(404).json({error:'El ejercicio no pertenece a esta rutina.'});
    const performedOn=new Date().toISOString().slice(0,10);
    db.prepare(`INSERT INTO exercise_completions(user_id,routine_id,exercise_id,training_day,performed_on,routine_name_snapshot,exercise_code_snapshot,exercise_name_snapshot,muscle_snapshot,completed,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(user_id,routine_id,exercise_id,performed_on) DO UPDATE SET routine_name_snapshot=excluded.routine_name_snapshot,exercise_code_snapshot=excluded.exercise_code_snapshot,exercise_name_snapshot=excluded.exercise_name_snapshot,muscle_snapshot=excluded.muscle_snapshot,completed=excluded.completed,completed_at=CURRENT_TIMESTAMP`).run(req.auth.userId,row.routine_id,row.exercise_id,row.training_day,performedOn,row.routine_name,row.code,row.name,row.muscle,completed?1:0);
    res.json({ok:true,completed,performedOn});
  }catch(e){next(e);}
});
app.get('/api/member/weight', requireAuth, (req,res)=>{
  if(req.auth.role!=='member')return res.status(403).json({error:'Esta sección es solo para usuarios.'});
  const entries=db.prepare('SELECT weight_entry_id,measured_on,weight_kg,created_at,updated_at FROM member_weight_entries WHERE user_id=? ORDER BY measured_on DESC,weight_entry_id DESC').all(req.auth.userId)
    .map(x=>({id:x.weight_entry_id,measuredOn:x.measured_on,weightKg:x.weight_kg,createdAt:x.created_at,updatedAt:x.updated_at}));
  res.json({entries});
});
app.post('/api/member/weight', requireAuth, (req,res)=>{
  if(req.auth.role!=='member')return res.status(403).json({error:'Esta sección es solo para usuarios.'});
  const measuredOn=String(req.body?.measuredOn||''),weightKg=Number(req.body?.weightKg);
  const today=new Date().toISOString().slice(0,10);
  if(!isValidDate(measuredOn)||measuredOn>today)return res.status(400).json({error:'Indica una fecha válida, no futura.'});
  if(!Number.isFinite(weightKg)||weightKg<20||weightKg>500)return res.status(400).json({error:'El peso debe estar entre 20 y 500 kg.'});
  db.prepare('INSERT INTO member_weight_entries(user_id,measured_on,weight_kg) VALUES(?,?,?) ON CONFLICT(user_id,measured_on) DO UPDATE SET weight_kg=excluded.weight_kg,updated_at=CURRENT_TIMESTAMP').run(req.auth.userId,measuredOn,Math.round(weightKg*10)/10);
  const entry=db.prepare('SELECT weight_entry_id,measured_on,weight_kg,created_at,updated_at FROM member_weight_entries WHERE user_id=? AND measured_on=?').get(req.auth.userId,measuredOn);
  res.status(201).json({entry:{id:entry.weight_entry_id,measuredOn:entry.measured_on,weightKg:entry.weight_kg,createdAt:entry.created_at,updatedAt:entry.updated_at}});
});
app.delete('/api/member/weight/:id', requireAuth, (req,res)=>{
  if(req.auth.role!=='member')return res.status(403).json({error:'Esta sección es solo para usuarios.'});
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Registro de peso no válido.'});
  const result=db.prepare('DELETE FROM member_weight_entries WHERE weight_entry_id=? AND user_id=?').run(id,req.auth.userId);
  if(!result.changes)return res.status(404).json({error:'No se encontró ese registro de peso.'});
  res.json({ok:true,id});
});
function readRoutinePlan(planId) {
  const plan=db.prepare('SELECT plan_id,name,description,is_standard,target_gender FROM routine_plans WHERE plan_id=?').get(planId);
  if(!plan)return null;
  const rows=db.prepare(`SELECT d.plan_day_id,d.training_day,d.name AS day_name,e.code,e.name AS exercise_name,e.muscle,e.image_url,e.description,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert
    FROM routine_plan_days d LEFT JOIN routine_plan_exercises pe ON pe.plan_day_id=d.plan_day_id
    LEFT JOIN exercises e ON e.exercise_id=pe.exercise_id AND e.is_active=1
    WHERE d.plan_id=? ORDER BY d.training_day,pe.position`).all(planId);
  const days=new Map();
  for(const row of rows){if(!days.has(row.training_day))days.set(row.training_day,{day:row.training_day,name:row.day_name,exercises:[]});if(row.code)days.get(row.training_day).exercises.push({code:row.code,name:row.exercise_name,muscle:row.muscle,image:row.image_url,description:row.description,levels:{Basico:row.sets_reps_basic,Avanzado:row.sets_reps_advanced,Experto:row.sets_reps_expert}});}
  return {id:plan.plan_id,name:plan.name,description:plan.description,isStandard:Boolean(plan.is_standard),targetGender:plan.target_gender||null,days:[...days.values()]};
}
app.get('/api/admin/routine-plans', requireAuth, requireAdmin, (_req,res)=>{
  const plans=db.prepare(`SELECT p.plan_id,p.name,p.description,p.is_standard,p.target_gender,COUNT(DISTINCT d.plan_day_id) AS day_count,COUNT(pe.exercise_id) AS exercise_count
    FROM routine_plans p LEFT JOIN routine_plan_days d ON d.plan_id=p.plan_id LEFT JOIN routine_plan_exercises pe ON pe.plan_day_id=d.plan_day_id
    GROUP BY p.plan_id ORDER BY p.is_standard DESC,p.name COLLATE NOCASE`).all()
    .map(p=>({id:p.plan_id,name:p.name,description:p.description,isStandard:Boolean(p.is_standard),targetGender:p.target_gender||null,dayCount:p.day_count,exerciseCount:p.exercise_count}));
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
    const user=Number.isSafeInteger(userId)?db.prepare(`SELECT gender FROM app_users WHERE user_id=? AND is_active=1 AND role='member'`).get(userId):null;
    if(!user)return res.status(404).json({error:'Usuario no encontrado.'});
    if(!plan||!plan.days.length)return res.status(400).json({error:'La rutina no tiene días para asignar.'});
    if(plan.isStandard&&plan.targetGender!==user.gender)return res.status(400).json({error:'Esta rutina predeterminada corresponde a otro sexo.'});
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
    const document=String(req.body?.document||'').trim(), name=String(req.body?.name||'').trim(), password=String(req.body?.password||''), level=String(req.body?.level||'Basico'), gender=String(req.body?.gender||''), expiresOn=String(req.body?.expiresOn||oneMonthFromToday()).trim();
    const norm=document.replace(/[^0-9a-z]/gi,'').toUpperCase();
    if(!norm||norm.length>32||!name||name.length>160||password.length<6||password.length>200||!['Basico','Avanzado','Experto'].includes(level)||!['Hombre','Mujer'].includes(gender)||!isValidDate(expiresOn)||expiresOn<new Date().toISOString().slice(0,10))return res.status(400).json({error:'Completa nombre, documento, sexo, nivel, vencimiento futuro y una contraseña inicial de al menos 6 caracteres.'});
    const hash=await bcrypt.hash(password,12);
    db.exec('BEGIN IMMEDIATE');
    let exercisesAssigned=0;
    try {
      const inserted=db.prepare(`INSERT INTO app_users(document_id,document_norm,full_name,password_hash,difficulty_level,role,expires_on,gender) VALUES(?,?,?,?,?,'member',?,?)`).run(document,norm,name,hash,level,expiresOn,gender);
      const userId=inserted.lastInsertRowid;
      const standard=db.prepare('SELECT plan_id FROM routine_plans WHERE is_standard=1 AND target_gender=?').get(gender);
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
  const raw=String(req.query.query??req.query.document??'').trim();
  if(!raw)return res.status(400).json({error:'Escribe un nombre, usuario o documento para buscar.'});
  const text=searchText(raw),compact=searchCompact(raw);
  const users=db.prepare(`SELECT user_id,document_id,username_norm,full_name,difficulty_level,expires_on,gender FROM app_users WHERE is_active=1 AND role='member' ORDER BY full_name COLLATE NOCASE`).all()
    .filter(x=>searchText(x.full_name).includes(text)||searchCompact(x.document_id).includes(compact)||(x.username_norm||'').toLowerCase().includes(compact))
    .slice(0,20)
    .map(x=>({id:x.user_id,document:x.document_id,name:x.full_name,level:x.difficulty_level,expiresOn:x.expires_on,gender:x.gender||null}));
  res.json({users});
});
app.get('/api/admin/users', requireAuth, requireAdmin, (_req,res)=>{
  const users=db.prepare(`SELECT user_id,document_id,full_name,difficulty_level,expires_on,gender FROM app_users WHERE is_active=1 AND role='member' ORDER BY full_name COLLATE NOCASE`).all()
    .map(x=>({id:x.user_id,document:x.document_id,name:x.full_name,level:x.difficulty_level,expiresOn:x.expires_on,gender:x.gender||null}));
  res.json({users});
});
app.get('/api/admin/users/:id', requireAuth, requireAdmin, (req,res)=>{
  const x=db.prepare(`SELECT user_id,document_id,full_name,difficulty_level,expires_on,gender,created_at FROM app_users WHERE user_id=? AND is_active=1 AND role='member'`).get(Number(req.params.id));
  if(!x)return res.status(404).json({error:'Usuario no encontrado.'});
  res.json({user:{id:x.user_id,document:x.document_id,name:x.full_name,level:x.difficulty_level,expiresOn:x.expires_on,gender:x.gender||null,createdAt:x.created_at}});
});
app.put('/api/admin/users/:id', requireAuth, requireAdmin, async (req,res,next)=>{
  try{
    const id=Number(req.params.id),document=String(req.body?.document||'').trim(),name=String(req.body?.name||'').trim(),level=String(req.body?.level||''),expiresOn=String(req.body?.expiresOn||'').trim(),password=String(req.body?.password||''),gender=String(req.body?.gender||'');
    const norm=document.replace(/[^0-9a-z]/gi,'').toUpperCase();
    if(!Number.isSafeInteger(id)||!norm||norm.length>32||!name||name.length>160||!['Basico','Avanzado','Experto'].includes(level)||!isValidDate(expiresOn)||password&&(password.length<6||password.length>200))return res.status(400).json({error:'Revisa nombre, documento, nivel, vencimiento o contraseña (mínimo 6 caracteres si vas a cambiarla).'});
    const user=db.prepare(`SELECT user_id,gender FROM app_users WHERE user_id=? AND is_active=1 AND role='member'`).get(id);if(!user)return res.status(404).json({error:'Usuario no encontrado.'});
    if(user.gender&&gender&&gender!==user.gender)return res.status(400).json({error:'El sexo no se puede cambiar una vez asignado.'});
    const assignedGender=user.gender||gender;if(!['Hombre','Mujer'].includes(assignedGender))return res.status(400).json({error:'Selecciona Hombre o Mujer para completar la ficha del usuario.'});
    const conflict=db.prepare(`SELECT user_id FROM app_users WHERE user_id<>? AND (document_norm=? OR username_norm=?) LIMIT 1`).get(id,norm,norm);if(conflict)return res.status(409).json({error:'Ese documento ya está asociado a otra cuenta.'});
    if(password){const hash=await bcrypt.hash(password,12);db.prepare(`UPDATE app_users SET document_id=?,document_norm=?,full_name=?,difficulty_level=?,expires_on=?,gender=?,password_hash=? WHERE user_id=?`).run(document,norm,name,level,expiresOn,assignedGender,hash,id);}
    else db.prepare(`UPDATE app_users SET document_id=?,document_norm=?,full_name=?,difficulty_level=?,expires_on=?,gender=? WHERE user_id=?`).run(document,norm,name,level,expiresOn,assignedGender,id);
    res.json({ok:true,user:{id,document,name,level,expiresOn,gender:assignedGender}});
  }catch(e){next(e);}
});
app.get('/api/admin/users/:id/routines', requireAuth, requireAdmin, (req,res)=>{
  const rows=db.prepare(`SELECT mr.routine_id,mr.routine_name,mr.training_day,e.code,e.name,e.image_url,e.description,e.muscle,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert,re.position,re.sets_reps_override FROM member_routines mr LEFT JOIN routine_exercises re ON re.routine_id=mr.routine_id LEFT JOIN exercises e ON e.exercise_id=re.exercise_id AND e.is_active=1 WHERE mr.user_id=? AND mr.is_active=1 ORDER BY mr.training_day,re.position`).all(Number(req.params.id));
  const map=new Map();
  for(const x of rows){const d=x.training_day;if(!map.has(d))map.set(d,{day:d,name:x.routine_name,exercises:[]});if(x.code)map.get(d).exercises.push({code:x.code,name:x.name,image:x.image_url,description:x.description,muscle:x.muscle,position:x.position,override:x.sets_reps_override,levels:{Basico:x.sets_reps_basic,Avanzado:x.sets_reps_advanced,Experto:x.sets_reps_expert}});}
  res.json({routines:[...map.values()]});
});
app.get('/api/admin/users/:id/completions', requireAuth, requireAdmin, (req,res)=>{
  const userId=Number(req.params.id),from=String(req.query.from||''),to=String(req.query.to||''),today=new Date().toISOString().slice(0,10);
  if(!Number.isSafeInteger(userId)||!isValidDate(from)||!isValidDate(to)||from>to||to>today||new Date(`${to}T00:00:00Z`)-new Date(`${from}T00:00:00Z`)>366*86400000)return res.status(400).json({error:'Elige un rango válido de hasta un año, sin fechas futuras.'});
  const user=db.prepare(`SELECT 1 FROM app_users WHERE user_id=? AND role='member'`).get(userId);if(!user)return res.status(404).json({error:'Usuario no encontrado.'});
  const entries=db.prepare(`SELECT ec.performed_on,ec.training_day,ec.completed_at,COALESCE(ec.routine_name_snapshot,mr.routine_name) AS routine_name,COALESCE(ec.exercise_code_snapshot,e.code) AS code,COALESCE(ec.exercise_name_snapshot,e.name) AS exercise_name,COALESCE(ec.muscle_snapshot,e.muscle) AS muscle FROM exercise_completions ec JOIN member_routines mr ON mr.routine_id=ec.routine_id JOIN exercises e ON e.exercise_id=ec.exercise_id WHERE ec.user_id=? AND ec.completed=1 AND ec.performed_on BETWEEN ? AND ? ORDER BY ec.performed_on DESC,ec.completed_at DESC,ec.training_day,e.name COLLATE NOCASE`).all(userId,from,to).map(x=>({performedOn:x.performed_on,trainingDay:x.training_day,routineName:x.routine_name,code:x.code,name:x.exercise_name,muscle:x.muscle,completedAt:x.completed_at}));
  res.json({entries});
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
    const x=req.body||{},name=String(x.name||'').trim(),description=String(x.description||'').trim(),levels=x.levels||{};
    if(!name||name.length>160||!description||description.length>4000||!levels.Basico||!levels.Avanzado||!levels.Experto)return res.status(400).json({error:'Completa nombre, descripción y los tres niveles.'});
    const used=db.prepare(`SELECT code FROM exercises`).all().map(row=>/^\d+$/.test(row.code)?Number(row.code):0);
    const code=String(Math.max(999,...used.filter(n=>n>=1000))+1);
    db.prepare(`INSERT INTO exercises(code,name,image_url,description,muscle,sets_reps_basic,sets_reps_advanced,sets_reps_expert,is_predefined) VALUES(?,?,?,?,?,?,?,?,0)`).run(code,name,String(x.image||'').trim()||null,description,x.muscle||null,String(levels.Basico),String(levels.Avanzado),String(levels.Experto));
    res.status(201).json({ok:true,code});
  }catch(e){if(String(e.message).includes('UNIQUE'))return res.status(409).json({error:'Ese código de ejercicio ya existe.'});next(e);}
});
app.put('/api/admin/exercises/:code', requireAuth, requireAdmin, (req,res,next)=>{
  try{
    const code=String(req.params.code||'').trim(),x=req.body||{},levels=x.levels||{};
    if(!/^[A-Z0-9][A-Z0-9_-]{0,31}$/i.test(code)||!levels.Basico||!levels.Avanzado||!levels.Experto)return res.status(400).json({error:'Completa las series y repeticiones de los tres niveles.'});
    const current=db.prepare(`SELECT is_predefined FROM exercises WHERE code=? AND is_active=1`).get(code);
    if(!current)return res.status(404).json({error:'Ejercicio no encontrado.'});
    let result;
    if(current.is_predefined){
      result=db.prepare(`UPDATE exercises SET sets_reps_basic=?,sets_reps_advanced=?,sets_reps_expert=? WHERE code=? AND is_active=1`).run(String(levels.Basico),String(levels.Avanzado),String(levels.Experto),code);
    }else{
      const name=String(x.name||'').trim(),description=String(x.description||'').trim();
      if(!name||name.length>160||!description||description.length>4000)return res.status(400).json({error:'Completa nombre, descripción y los tres niveles.'});
      result=db.prepare(`UPDATE exercises SET name=?,image_url=?,description=?,muscle=?,sets_reps_basic=?,sets_reps_advanced=?,sets_reps_expert=? WHERE code=? AND is_active=1`).run(name,String(x.image||'').trim()||null,description,String(x.muscle||'').trim()||null,String(levels.Basico),String(levels.Avanzado),String(levels.Experto),code);
    }
    if(!result.changes)return res.status(404).json({error:'Ejercicio no encontrado.'});
    res.json({ok:true,code});
  }catch(e){next(e);}
});
app.use((err,_req,res,_next)=>{console.error('API error:',err.message);if(res.headersSent)return;res.status(500).json({error:'No se pudo completar la solicitud.'});});
const host=process.env.HOST || '127.0.0.1';
app.listen(port,host,()=>console.log(`RutinasGym API listening on ${host}:${port}`));
