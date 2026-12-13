const crypto = require('crypto');
const db = require('./db');

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const TTL = 8 * 3600 * 1000;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
function verifyPassword(pw, stored) {
  const [s, h] = stored.split(':');
  const c = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  return crypto.timingSafeEqual(c, Buffer.from(h, 'hex'));
}
async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [sha(token), userId, Date.now() + TTL]);
  return token;
}
function readCookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
async function destroySession(req) {
  const t = readCookie(req, 'sid');
  if (t) await db.run('DELETE FROM sessions WHERE token_hash=$1', [sha(t)]);
}
async function requireAdmin(req, res, next) {
  try {
    const t = readCookie(req, 'sid');
    const s = t && await db.get('SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>$2', [sha(t), Date.now()]);
    if (!s) return res.status(401).json({ error: 'Não autenticado' });
    req.userId = s.user_id;
    next();
  } catch (e) { next(e); }
}
async function ensureAdmin() {
  if (await db.get('SELECT 1 x FROM admin_users LIMIT 1')) return;
  const user = process.env.ADMIN_USER || 'star.auto';
  let pw = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!pw || pw.length < 10) { pw = crypto.randomBytes(12).toString('base64url'); generated = true; }
  await db.run('INSERT INTO admin_users(username,password_hash) VALUES($1,$2)', [user, hashPassword(pw)]);
  console.log(`\n[Star Auto Center] Proprietário criado. Usuário: ${user}`);
  if (generated) console.log(`Senha temporária (mostrada apenas agora): ${pw}\nTroque-a no painel após o primeiro acesso.\n`);
}
module.exports = { hashPassword, verifyPassword, createSession, destroySession, readCookie, requireAdmin, ensureAdmin, sha, TTL };
