import bcrypt from 'bcryptjs';
import { withConnection, closePool } from '../src/db.js';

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
  const hash = await bcrypt.hash(password, 12);
  await withConnection(async c => {
    await c.execute(`MERGE INTO app_users dst
      USING (SELECT :norm document_norm FROM dual) src
      ON (dst.document_norm = src.document_norm)
      WHEN MATCHED THEN UPDATE SET dst.username_norm=:usernameNorm, dst.full_name=:name,
        dst.password_hash=:hash, dst.role='admin', dst.is_active=1
      WHEN NOT MATCHED THEN INSERT (document_id, document_norm, username_norm, full_name, password_hash, difficulty_level, role)
        VALUES (:document, :norm, :usernameNorm, :name, :hash, 'Basico', 'admin')`,
      { document, norm, usernameNorm, name, hash }, { autoCommit: true });
  });
  console.log('Administrator account provisioned or updated.');
} catch (e) {
  console.error('Could not provision administrator account:', e.message);
  process.exitCode = 1;
} finally {
  try { await closePool(); } catch {}
}
