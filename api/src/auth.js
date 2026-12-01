import { SignJWT, jwtVerify } from 'jose';
import { withConnection } from './db.js';

const cookieName = 'rg_session';
function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  return new TextEncoder().encode(value);
}
export async function issueSession(res, user) {
  const token = await new SignJWT({ role: user.role, name: user.full_name })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(String(user.user_id))
    .setIssuedAt().setExpirationTime('8h').sign(secret());
  res.cookie(cookieName, token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.COOKIE_SAME_SITE || 'lax', path: '/', maxAge: 8 * 60 * 60 * 1000
  });
}
export function clearSession(res) {
  res.clearCookie(cookieName, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: process.env.COOKIE_SAME_SITE || 'lax', path: '/' });
}
export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[cookieName];
    if (!token) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    const { payload } = await jwtVerify(token, secret());
    req.auth = { userId: Number(payload.sub), role: payload.role, name: payload.name };
    next();
  } catch { res.status(401).json({ error: 'Sesión vencida. Inicia sesión nuevamente.' }); }
}
export async function requireAdmin(req, res, next) {
  if (req.auth?.role !== 'admin') return res.status(403).json({ error: 'Acceso solo para instructores.' });
  try {
    const valid = await withConnection(async c => { const r=await c.execute(`SELECT role FROM app_users WHERE user_id=:id AND is_active=1`,{id:req.auth.userId},{outFormat:4002}); return r.rows?.[0]?.ROLE==='admin'; });
    if (!valid) return res.status(403).json({ error: 'Acceso solo para instructores.' });
    next();
  } catch { res.status(503).json({ error: 'Servicio de base de datos no disponible.' }); }
}
