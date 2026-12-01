import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import oracledb from 'oracledb';
import { withConnection } from './db.js';
import { issueSession, clearSession, requireAuth, requireAdmin } from './auth.js';

const app = express();
const port = Number(process.env.PORT || 3001);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin(origin, cb) { if (!origin || allowedOrigins.includes(origin)) return cb(null, true); cb(new Error('Origin not allowed')); }, credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.get('/api/health', async (_req, res) => {
  try { await withConnection(c => c.execute('SELECT 1 FROM dual')); res.json({ ok: true, database: 'connected' }); }
  catch { res.status(503).json({ ok: false, database: 'unavailable' }); }
});
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados intentos. Intenta nuevamente en 15 minutos.' } });
app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const identifier = String(req.body?.login ?? req.body?.document ?? '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password || password.length > 200) return res.status(400).json({ error: 'Ingresa usuario o cédula y contraseña.' });
    const norm = identifier.replace(/[^0-9a-z]/gi, '').toUpperCase();
    const row = await withConnection(async c => {
      const r = await c.execute(`SELECT user_id, full_name, password_hash, role, difficulty_level, is_active FROM app_users WHERE document_norm = :login OR username_norm = :login`, { login: norm }, { outFormat: 4002 });
      return r.rows?.[0];
    });
    if (!row || Number(row.IS_ACTIVE) !== 1 || !(await bcrypt.compare(password, row.PASSWORD_HASH))) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    await issueSession(res, { user_id: row.USER_ID, full_name: row.FULL_NAME, role: row.ROLE });
    res.json({ user: { id: Number(row.USER_ID), name: row.FULL_NAME, role: row.ROLE, level: row.DIFFICULTY_LEVEL } });
  } catch (e) { next(e); }
});
app.post('/api/auth/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });
app.get('/api/auth/me', requireAuth, async (req, res, next) => {
  try {
    const user = await withConnection(async c => {
      const r = await c.execute(`SELECT user_id, document_id, full_name, role, difficulty_level FROM app_users WHERE user_id=:id AND is_active=1`, { id: req.auth.userId }, { outFormat: 4002 });
      return r.rows?.[0];
    });
    if (!user) { clearSession(res); return res.status(401).json({ error: 'Cuenta inactiva.' }); }
    res.json({ user: { id: Number(user.USER_ID), document: user.DOCUMENT_ID, name: user.FULL_NAME, role: user.ROLE, level: user.DIFFICULTY_LEVEL } });
  } catch (e) { next(e); }
});
app.get('/api/exercises', requireAuth, async (_req, res, next) => {
  try {
    const exercises = await withConnection(async c => {
      const r = await c.execute(`SELECT code, name, image_url, description, muscle, sets_reps_basic, sets_reps_advanced, sets_reps_expert FROM exercises WHERE is_active=1 ORDER BY code`, {}, { outFormat: 4002 });
      return r.rows.map(x => ({ code:x.CODE, name:x.NAME, image:x.IMAGE_URL, description:x.DESCRIPTION, muscle:x.MUSCLE, levels:{Basico:x.SETS_REPS_BASIC,Avanzado:x.SETS_REPS_ADVANCED,Experto:x.SETS_REPS_EXPERT} }));
    });
    res.json({ exercises });
  } catch (e) { next(e); }
});
app.get('/api/routines/today', requireAuth, async (req, res, next) => {
  try {
    const day = new Date().getDay() || 7;
    const data = await withConnection(async c => {
      const u = await c.execute(`SELECT user_id, full_name, difficulty_level FROM app_users WHERE user_id=:id AND is_active=1`, { id:req.auth.userId }, { outFormat:4002 });
      if (!u.rows?.[0]) return null;
      const user = u.rows[0];
      const r = await c.execute(`SELECT mr.routine_name, e.code, e.name, e.image_url, e.description, e.muscle, e.sets_reps_basic, e.sets_reps_advanced, e.sets_reps_expert, re.sets_reps_override FROM member_routines mr JOIN routine_exercises re ON re.routine_id=mr.routine_id JOIN exercises e ON e.exercise_id=re.exercise_id WHERE mr.user_id=:id AND mr.training_day=:day AND mr.is_active=1 AND e.is_active=1 ORDER BY re.position`, {id:req.auth.userId,day}, {outFormat:4002});
      return { name:user.FULL_NAME, level:user.DIFFICULTY_LEVEL, plan:r.rows?.[0]?.ROUTINE_NAME || null, exercises:r.rows.map(x=>({code:x.CODE,name:x.NAME,image:x.IMAGE_URL,description:x.DESCRIPTION,muscle:x.MUSCLE,setsReps:x.SETS_REPS_OVERRIDE||({Basico:x.SETS_REPS_BASIC,Avanzado:x.SETS_REPS_ADVANCED,Experto:x.SETS_REPS_EXPERT}[user.DIFFICULTY_LEVEL])})) };
    });
    if (!data) return res.status(404).json({error:'Usuario no encontrado.'});
    res.json({routine:data});
  } catch (e) { next(e); }
});
app.post('/api/admin/users', requireAuth, requireAdmin, async (req,res,next)=>{
  try{
    const document=String(req.body?.document||'').trim(), name=String(req.body?.name||'').trim(), password=String(req.body?.password||''), level=String(req.body?.level||'Basico');
    const norm=document.replace(/[^0-9a-z]/gi,'').toUpperCase();
    if(!norm||norm.length>32||!name||name.length>160||password.length<10||password.length>200||!['Basico','Avanzado','Experto'].includes(level))return res.status(400).json({error:'Documento, nombre, nivel y contraseña inicial válida son obligatorios (mínimo 10 caracteres).'});
    const hash=await bcrypt.hash(password,12);
    await withConnection(async c=>c.execute(`INSERT INTO app_users(document_id,document_norm,full_name,password_hash,difficulty_level,role) VALUES(:doc,:norm,:name,:hash,:level,'member')`,{doc:document,norm,name,hash,level},{autoCommit:true}));
    res.status(201).json({ok:true});
  }catch(e){if(e.errorNum===1)return res.status(409).json({error:'Ya existe una cuenta con ese documento.'});next(e);}
});
app.get('/api/admin/users/search', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const raw = String(req.query.document || '').trim();
    if (!raw) return res.status(400).json({error:'Ingresa el documento para buscar.'});
    const norm = raw.replace(/[^0-9a-z]/gi,'').toUpperCase();
    const users = await withConnection(async c => {
      const r=await c.execute(`SELECT user_id, document_id, full_name, difficulty_level FROM app_users WHERE is_active=1 AND document_norm LIKE :doc ORDER BY full_name FETCH FIRST 20 ROWS ONLY`,{doc:`%${norm}%`},{outFormat:4002});
      return r.rows.map(x=>({id:Number(x.USER_ID),document:x.DOCUMENT_ID,name:x.FULL_NAME,level:x.DIFFICULTY_LEVEL}));
    });
    res.json({users});
  } catch(e){next(e);}
});
app.get('/api/admin/users/:id/routines', requireAuth, requireAdmin, async (req,res,next)=>{
  try {
    const routines=await withConnection(async c=>{
      const r=await c.execute(`SELECT mr.routine_id,mr.routine_name,mr.training_day,e.code,e.name,e.image_url,e.description,e.muscle,e.sets_reps_basic,e.sets_reps_advanced,e.sets_reps_expert,re.position,re.sets_reps_override FROM member_routines mr LEFT JOIN routine_exercises re ON re.routine_id=mr.routine_id LEFT JOIN exercises e ON e.exercise_id=re.exercise_id AND e.is_active=1 WHERE mr.user_id=:id AND mr.is_active=1 ORDER BY mr.training_day,re.position`,{id:Number(req.params.id)},{outFormat:4002});
      const map=new Map(); for(const x of r.rows){const d=Number(x.TRAINING_DAY);if(!map.has(d))map.set(d,{day:d,name:x.ROUTINE_NAME,exercises:[]});if(x.CODE)map.get(d).exercises.push({code:x.CODE,name:x.NAME,image:x.IMAGE_URL,description:x.DESCRIPTION,muscle:x.MUSCLE,position:Number(x.POSITION),override:x.SETS_REPS_OVERRIDE,levels:{Basico:x.SETS_REPS_BASIC,Avanzado:x.SETS_REPS_ADVANCED,Experto:x.SETS_REPS_EXPERT}});}return [...map.values()];
    });
    res.json({routines});
  }catch(e){next(e);}
});
app.put('/api/admin/users/:id/routines', requireAuth, requireAdmin, async(req,res,next)=>{
  try{
    const id=Number(req.params.id), level=req.body?.level, routines=req.body?.routines;
    if(!Number.isSafeInteger(id)||!['Basico','Avanzado','Experto'].includes(level)||!Array.isArray(routines)||routines.length>7) return res.status(400).json({error:'Datos de rutina inválidos.'});
    await withConnection(async c=>{
      const user=await c.execute(`SELECT user_id FROM app_users WHERE user_id=:id AND is_active=1`,{id});if(!user.rowsAffected)return null;
      await c.execute(`UPDATE app_users SET difficulty_level=:level WHERE user_id=:id`,{level,id});
      const daySeen=new Set();
      for(const routine of routines){const day=Number(routine.day);const codes=[...new Set((routine.exercises||[]).map(x=>String(x.code)))];if(day<1||day>7||daySeen.has(day)||codes.length>60)throw new Error('Invalid routine data');daySeen.add(day);
        const exists=await c.execute(`SELECT routine_id FROM member_routines WHERE user_id=:id AND training_day=:day`,{id,day},{outFormat:4002});let rid;
        if(exists.rows?.length){rid=exists.rows[0].ROUTINE_ID;await c.execute(`UPDATE member_routines SET routine_name=:name,is_active=1,updated_at=CURRENT_TIMESTAMP WHERE routine_id=:rid`,{name:String(routine.name||'Rutina').slice(0,160),rid});await c.execute(`DELETE FROM routine_exercises WHERE routine_id=:rid`,{rid});}
        else{const out=await c.execute(`INSERT INTO member_routines(user_id,routine_name,training_day) VALUES(:id,:name,:day) RETURNING routine_id INTO :rid`,{id,name:String(routine.name||'Rutina').slice(0,160),day,rid:{dir:oracledb.BIND_OUT,type:oracledb.NUMBER}});rid=out.outBinds.rid[0];}
        for(let i=0;i<codes.length;i++){const inserted=await c.execute(`INSERT INTO routine_exercises(routine_id,exercise_id,position) SELECT :rid,exercise_id,:pos FROM exercises WHERE code=:code AND is_active=1`,{rid,code:codes[i],pos:i+1});if(inserted.rowsAffected!==1)throw new Error('Unknown exercise code');}
      }
      await c.commit();return true;
    });
    res.json({ok:true});
  }catch(e){next(e);}
});
app.post('/api/admin/exercises', requireAuth, requireAdmin, async(req,res,next)=>{
  try{
    const x=req.body||{};const code=String(x.code||'').trim(),name=String(x.name||'').trim(),description=String(x.description||'').trim(),levels=x.levels||{};
    if(!/^[A-Z0-9][A-Z0-9_-]{0,31}$/i.test(code)||!name||!description||!levels.Basico||!levels.Avanzado||!levels.Experto)return res.status(400).json({error:'Completa código, nombre, descripción y los tres niveles.'});
    await withConnection(async c=>{await c.execute(`INSERT INTO exercises(code,name,image_url,description,muscle,sets_reps_basic,sets_reps_advanced,sets_reps_expert) VALUES(:code,:name,:image,:description,:muscle,:b,:a,:e)`,{code,name,image:x.image||null,description,muscle:x.muscle||null,b:levels.Basico,a:levels.Avanzado,e:levels.Experto},{autoCommit:true});});
    res.status(201).json({ok:true,code});
  }catch(e){if(e.errorNum===1)return res.status(409).json({error:'Ese código de ejercicio ya existe.'});next(e);}
});
app.use((err,_req,res,_next)=>{console.error('API error:',err.message);if(res.headersSent)return;res.status(500).json({error:'No se pudo completar la solicitud.'});});
app.listen(port,'0.0.0.0',()=>console.log(`RutinasGym API listening on ${port}`));
