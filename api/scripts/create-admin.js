import bcrypt from 'bcryptjs';
import { withConnection, closePool } from '../src/db.js';
const document=String(process.env.ADMIN_DOCUMENT||'').trim();
const name=String(process.env.ADMIN_NAME||'').trim();
const password=String(process.env.ADMIN_PASSWORD||'');
const norm=document.replace(/[^0-9a-z]/gi,'').toUpperCase();
if(!norm||!name||password.length<14){console.error('Set ADMIN_DOCUMENT, ADMIN_NAME and ADMIN_PASSWORD (at least 14 characters) in the environment.');process.exit(1);}
try{
  const hash=await bcrypt.hash(password,12);
  await withConnection(async c=>{
    const found=await c.execute(`SELECT user_id FROM app_users WHERE document_norm=:norm`,{norm},{outFormat:4002});
    if(found.rows?.length){
      await c.execute(`UPDATE app_users SET full_name=:name,password_hash=:hash,role='admin',is_active=1 WHERE document_norm=:norm`,{name,hash,norm},{autoCommit:true});
    }else{
      await c.execute(`INSERT INTO app_users(document_id,document_norm,full_name,password_hash,difficulty_level,role) VALUES(:doc,:norm,:name,:hash,'Basico','admin')`,{doc:document,norm,name,hash},{autoCommit:true});
    }
  });
  console.log('Admin account created or updated.');
  await closePool();
}catch(e){console.error('Could not create admin account:',e.message);process.exitCode=1;try{await closePool();}catch{}}
