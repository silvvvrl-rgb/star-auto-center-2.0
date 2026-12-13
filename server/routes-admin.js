const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const sharp = require('sharp');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const db = require('./db');
const auth = require('./auth');

const BUCKET = 'uploads';
const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } }) : null;
let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  const { data } = await supabase.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await supabase.storage.createBucket(BUCKET, { public: true, fileSizeLimit: 5 * 1024 * 1024, allowedMimeTypes: ['image/webp'] });
    if (error && !/exists/i.test(error.message)) throw error;
  }
  bucketReady = true;
}
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

const loginLimiter = rateLimit({ windowMs: 15 * 60e3, limit: 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde 15 minutos.' } });

router.post('/login', loginLimiter, wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const u = await db.get('SELECT * FROM admin_users WHERE username=$1', [String(username || '')]);
  let ok = false;
  try { ok = !!u && auth.verifyPassword(String(password || ''), u.password_hash); } catch { ok = false; }
  if (!ok) return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
  await db.run('DELETE FROM sessions WHERE expires_at<$1', [Date.now()]);
  res.cookie('sid', await auth.createSession(u.id), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', maxAge: auth.TTL, path: '/' });
  res.json({ ok: true, username: u.username });
}));
router.post('/logout', wrap(async (req, res) => { await auth.destroySession(req); res.clearCookie('sid', { path: '/' }); res.json({ ok: true }); }));

router.use(auth.requireAdmin);

router.get('/me', wrap(async (req, res) => res.json({ username: (await db.get('SELECT username FROM admin_users WHERE id=$1', [req.userId])).username })));

router.post('/password', wrap(async (req, res) => {
  const { current, next } = req.body || {};
  const u = await db.get('SELECT * FROM admin_users WHERE id=$1', [req.userId]);
  if (!auth.verifyPassword(String(current || ''), u.password_hash)) return res.status(400).json({ error: 'Senha atual incorreta.' });
  if (String(next || '').length < 10) return res.status(400).json({ error: 'A nova senha precisa ter ao menos 10 caracteres.' });
  await db.run('UPDATE admin_users SET password_hash=$1 WHERE id=$2', [auth.hashPassword(next), u.id]);
  await db.run('DELETE FROM sessions WHERE user_id=$1', [u.id]);
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
}));

// CRUD genérico (tabelas e colunas fixas no código: sem risco de injeção)
const NUM = new Set(['duration_min', 'position', 'active', 'rating']);
function pick(cols, body) {
  const o = {};
  for (const c of cols) {
    if (body[c] === undefined) continue;
    let v = body[c];
    if (NUM.has(c)) { v = Number(v); if (!Number.isFinite(v)) throw new Error(`Campo inválido: ${c}`); }
    else v = String(v).slice(0, 2000);
    o[c] = v;
  }
  return o;
}
function crud(table, cols, required) {
  router.get(`/${table}`, wrap(async (q, s) => s.json(await db.all(`SELECT * FROM ${table} ORDER BY position,id`))));
  router.post(`/${table}`, wrap(async (req, res) => {
    let o; try { o = pick(cols, req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
    if (required.some((k) => !o[k])) return res.status(400).json({ error: 'Preencha os campos obrigatórios.' });
    const k = Object.keys(o);
    const row = await db.get(`INSERT INTO ${table}(${k.join(',')}) VALUES(${k.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`, Object.values(o));
    res.status(201).json(row);
  }));
  router.put(`/${table}/:id`, wrap(async (req, res) => {
    let o; try { o = pick(cols, req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
    const k = Object.keys(o);
    if (!k.length) return res.status(400).json({ error: 'Nada para atualizar.' });
    const row = await db.get(`UPDATE ${table} SET ${k.map((c, i) => `${c}=$${i + 1}`).join(',')} WHERE id=$${k.length + 1} RETURNING *`, [...Object.values(o), Number(req.params.id)]);
    row ? res.json(row) : res.status(404).json({ error: 'Não encontrado.' });
  }));
  router.delete(`/${table}/:id`, wrap(async (req, res) => { await db.run(`DELETE FROM ${table} WHERE id=$1`, [Number(req.params.id)]); res.json({ ok: true }); }));
}
crud('services', ['name', 'description', 'duration_min', 'price_text', 'icon', 'image', 'position', 'active'], ['name']);
crud('gallery', ['title', 'caption', 'image', 'position'], ['image']);
crud('reviews', ['author', 'rating', 'text', 'position', 'active'], ['author', 'text']);

router.get('/content', wrap(async (q, s) => { const o = {}; (await db.all('SELECT key,value FROM content')).forEach((r) => { o[r.key] = r.value; }); s.json(o); }));
router.put('/content', wrap(async (req, res) => {
  await db.tx(async (t) => {
    for (const [k, v] of Object.entries(req.body || {}))
      if (/^[a-z0-9_.]{1,60}$/.test(k)) await t.run('INSERT INTO content(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value', [k, String(v).slice(0, 5000)]);
  });
  res.json({ ok: true });
}));

router.get('/hours', wrap(async (q, s) => s.json(await db.all('SELECT * FROM business_hours ORDER BY weekday'))));
router.put('/hours', wrap(async (req, res) => {
  const rows = Array.isArray(req.body) ? req.body : [];
  const ok = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (rows.length !== 7 || rows.some((r) => !ok(r.open) || !ok(r.close) || (!r.closed && r.open >= r.close)))
    return res.status(400).json({ error: 'Horários inválidos.' });
  await db.tx(async (t) => { for (const r of rows) await t.run('UPDATE business_hours SET open=$1,close=$2,closed=$3 WHERE weekday=$4', [r.open, r.close, r.closed ? 1 : 0, Number(r.weekday)]); });
  res.json({ ok: true });
}));

router.get('/blocked', wrap(async (q, s) => s.json(await db.all('SELECT * FROM blocked_slots ORDER BY date,time'))));
router.post('/blocked', wrap(async (req, res) => {
  const { date, time, reason } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || (time && !/^\d{2}:\d{2}$/.test(time))) return res.status(400).json({ error: 'Data ou hora inválida.' });
  const r = await db.get('INSERT INTO blocked_slots(date,time,reason) VALUES($1,$2,$3) RETURNING id', [date, time || null, String(reason || '').slice(0, 200)]);
  res.status(201).json({ id: r.id });
}));
router.delete('/blocked/:id', wrap(async (req, res) => { await db.run('DELETE FROM blocked_slots WHERE id=$1', [Number(req.params.id)]); res.json({ ok: true }); }));

router.get('/appointments', wrap(async (req, res) => {
  const { status, from, to } = req.query;
  const w = []; const p = [];
  if (['pending', 'confirmed', 'cancelled'].includes(status)) { p.push(status); w.push(`status=$${p.length}`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || '')) { p.push(from); w.push(`date>=$${p.length}`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || '')) { p.push(to); w.push(`date<=$${p.length}`); }
  res.json(await db.all(`SELECT * FROM appointments ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY date,time`, p));
}));
router.patch('/appointments/:id', wrap(async (req, res) => {
  const { status } = req.body || {};
  if (!['pending', 'confirmed', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Status inválido.' });
  const r = await db.run('UPDATE appointments SET status=$1 WHERE id=$2', [status, Number(req.params.id)]);
  r.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'Não encontrado.' });
}));
router.delete('/appointments/:id', wrap(async (req, res) => { await db.run('DELETE FROM appointments WHERE id=$1', [Number(req.params.id)]); res.json({ ok: true }); }));

// Upload: valida, converte para WebP e guarda no Supabase Storage (não some quando o Render reinicia)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
router.post('/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Envie um arquivo.' });
  if (!supabase) return res.status(500).json({ error: 'Armazenamento não configurado (SUPABASE_URL e SUPABASE_SERVICE_KEY).' });
  let buf;
  try { buf = await sharp(req.file.buffer).rotate().resize({ width: 1920, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(); }
  catch { return res.status(400).json({ error: 'Arquivo de imagem inválido.' }); }
  await ensureBucket();
  const name = crypto.randomBytes(12).toString('hex') + '.webp';
  const { error } = await supabase.storage.from(BUCKET).upload(name, buf, { contentType: 'image/webp', cacheControl: '31536000' });
  if (error) throw error;
  res.status(201).json({ url: supabase.storage.from(BUCKET).getPublicUrl(name).data.publicUrl });
}));
module.exports = router;
