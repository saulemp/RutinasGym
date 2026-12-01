import bcrypt from 'bcryptjs';
import { db, initDatabase, closePool } from '../src/db.js';

const username = String(process.env.ADMIN_USERNAME || '').trim();
const document = String(process.env.ADMIN_DOCUMENT || '').trim();
const name = String(process.env.ADMIN_NAME || '').trim();
const password = String(process.env.ADMIN_PASSWORD || '');
const norm = document.replace(/[^0-9a-z]/gi, '').toUpperCase();
const usernameNorm = username.replace(/[^0-9a-z]/gi, '').toUpperCase();

if (!norm || !usernameNorm || !name || !password || password.length > 200) {
  console.error('Set ADMIN_USERNAME, ADMIN_DOCUMENT, ADMIN_NAME and ADMIN_PASSWORD in the protected environment.');
  process.exit(1);
}

try {
  initDatabase();
  const hash = await bcrypt.hash(password, 12);
  const existing = db.prepare('SELECT user_id FROM app_users WHERE document_norm=?').get(norm);
  if (existing) {
    db.prepare(`UPDATE app_users SET username_norm=?, full_name=?, password_hash=?, role='admin', is_active=1 WHERE user_id=?`).run(usernameNorm, name, hash, existing.user_id);
  } else {
    db.prepare(`INSERT INTO app_users(document_id,document_norm,username_norm,full_name,password_hash,difficulty_level,role) VALUES(?,?,?,?,?,'Basico','admin')`).run(document, norm, usernameNorm, name, hash);
  }
  console.log('Administrator account provisioned or updated.');
} catch (e) {
  console.error('Could not provision administrator account:', e.message);
  process.exitCode = 1;
} finally {
  try { closePool(); } catch {}
}
