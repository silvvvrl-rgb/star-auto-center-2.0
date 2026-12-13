const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const db = require('./db');
const { slotsFor } = require('./slots');
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

router.get('/public', wrap(async (req, res) => {
  const content = {};
  (await db.all('SELECT key,value FROM content')).forEach((r) => { if (!r.key.startsWith('setting.')) content[r.key] = r.value; });
  const [services, gallery, reviews, hours] = await Promise.all([
    db.all('SELECT id,name,description,duration_min,price_text,icon,image FROM services WHERE active=1 ORDER BY position,id'),
    db.all('SELECT id,title,caption,image FROM gallery ORDER BY position,id'),
    db.all('SELECT id,author,rating,text FROM reviews WHERE active=1 ORDER BY position,id'),
    db.all('SELECT weekday,open,close,closed FROM business_hours ORDER BY weekday')
  ]);
  res.set('Cache-Control', 'no-cache');
  res.json({ content, services, gallery, reviews, hours });
}));

router.get('/availability', wrap(async (req, res) => {
  const date = String(req.query.date || '');
  res.json({ date, slots: await slotsFor(date) });
}));

const limiter = rateLimit({ windowMs: 3600e3, limit: 15, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas solicitações. Tente mais tarde.' } });
const str = (v, max) => String(v ?? '').trim().slice(0, max);

router.post('/appointments', limiter, wrap(async (req, res) => {
  const b = req.body || {};
  const phone = str(b.phone, 30).replace(/\D/g, '');
  const year = b.vehicle_year ? Number(b.vehicle_year) : null;
  const a = {
    customer_name: str(b.customer_name, 80), email: str(b.email, 120),
    vehicle_make: str(b.vehicle_make, 40), vehicle_model: str(b.vehicle_model, 60),
    plate: str(b.plate, 10).toUpperCase(), notes: str(b.notes, 500), date: str(b.date, 10), time: str(b.time, 5)
  };
  const err =
    a.customer_name.length < 2 ? 'Informe seu nome.' :
    phone.length < 10 || phone.length > 13 ? 'Telefone inválido.' :
    a.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email) ? 'E-mail inválido.' :
    !a.vehicle_make || !a.vehicle_model ? 'Informe marca e modelo do veículo.' :
    year !== null && !(year >= 1950 && year <= new Date().getFullYear() + 1) ? 'Ano do veículo inválido.' : null;
  if (err) return res.status(400).json({ error: err });

  const service = await db.get('SELECT id,name FROM services WHERE id=$1 AND active=1', [Number(b.service_id) || 0]);
  if (!service) return res.status(400).json({ error: 'Serviço inválido.' });

  // Transação com trava por data: dois clientes nunca pegam o mesmo horário.
  const id = await db.tx(async (t) => {
    await t.run('SELECT pg_advisory_xact_lock(hashtext($1))', [a.date]);
    const slot = (await slotsFor(a.date, t)).find((s) => s.time === a.time);
    if (!slot || !slot.available) return null;
    const r = await t.get(`INSERT INTO appointments(service_id,service_name,customer_name,phone,email,vehicle_make,vehicle_model,vehicle_year,plate,notes,date,time)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [service.id, service.name, a.customer_name, phone, a.email, a.vehicle_make, a.vehicle_model, year, a.plate, a.notes, a.date, a.time]);
    return r.id;
  });
  if (!id) return res.status(409).json({ error: 'Este horário não está mais disponível. Escolha outro.' });
  res.status(201).json({ id, status: 'pending' });
}));
module.exports = router;
