const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.error('Falta a variavel DATABASE_URL (string de conexao do Supabase).');
  process.exit(1);
}
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
  keepAlive: true,
  idleTimeoutMillis: 20000,
  connectionTimeoutMillis: 15000
});
pool.on('error', (e) => console.error('Erro no banco:', e.message));

const TRANSIENT = new Set(['57P01', '57P02', '57P03', '08006', '08003', '08001', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE']);
const q = async (text, params) => {
  try { return await pool.query(text, params); }
  catch (e) {
    if (TRANSIENT.has(e.code) || /terminat|shut down|Connection terminated/i.test(e.message)) return pool.query(text, params);
    throw e;
  }
};

const db = {
  query: q,
  all: async (text, params) => (await q(text, params)).rows,
  get: async (text, params) => (await q(text, params)).rows[0],
  run: async (text, params) => q(text, params),
  tx: async (fn) => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn({
        all: async (t, p) => (await c.query(t, p)).rows,
        get: async (t, p) => (await c.query(t, p)).rows[0],
        run: (t, p) => c.query(t, p)
      });
      await c.query('COMMIT');
      return r;
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { c.release(); }
  }
};

async function init() {
  await pool.query(`
  CREATE TABLE IF NOT EXISTS admin_users (id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS services (id SERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '', duration_min INTEGER DEFAULT 60, price_text TEXT DEFAULT '', icon TEXT DEFAULT '', image TEXT DEFAULT '', position INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
  CREATE TABLE IF NOT EXISTS content (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS gallery (id SERIAL PRIMARY KEY, title TEXT DEFAULT '', caption TEXT DEFAULT '', image TEXT NOT NULL, position INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS reviews (id SERIAL PRIMARY KEY, author TEXT NOT NULL, rating INTEGER DEFAULT 5, text TEXT NOT NULL, position INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
  CREATE TABLE IF NOT EXISTS business_hours (weekday INTEGER PRIMARY KEY, open TEXT NOT NULL, close TEXT NOT NULL, closed INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS blocked_slots (id SERIAL PRIMARY KEY, date TEXT NOT NULL, time TEXT, reason TEXT DEFAULT '');
  CREATE TABLE IF NOT EXISTS appointments (
    id SERIAL PRIMARY KEY, service_id INTEGER REFERENCES services(id) ON DELETE SET NULL, service_name TEXT NOT NULL,
    customer_name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT DEFAULT '',
    vehicle_make TEXT NOT NULL, vehicle_model TEXT NOT NULL, vehicle_year INTEGER, plate TEXT DEFAULT '',
    notes TEXT DEFAULT '', date TEXT NOT NULL, time TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','cancelled')),
    created_at TIMESTAMPTZ DEFAULT now());
  CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date, time);
  ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE services ENABLE ROW LEVEL SECURITY;
  ALTER TABLE content ENABLE ROW LEVEL SECURITY;
  ALTER TABLE gallery ENABLE ROW LEVEL SECURITY;
  ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
  ALTER TABLE business_hours ENABLE ROW LEVEL SECURITY;
  ALTER TABLE blocked_slots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
  `);
  // O site acessa o banco só pelo servidor. Fecha o acesso pela API pública do Supabase (anon/authenticated).
  try {
    await pool.query(`
      REVOKE ALL ON TABLE admin_users, sessions, services, content, gallery, reviews, business_hours, blocked_slots, appointments FROM anon, authenticated;
      REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;`);
  } catch (e) { console.warn('Aviso: não foi possível ajustar permissões anon/authenticated:', e.message); }
  if (!(await db.get('SELECT 1 x FROM content LIMIT 1'))) {
    const seed = {
      company_name: 'Star Auto Center', hero_title: 'Cuidado de especialista para o seu carro',
      hero_subtitle: 'Diagnóstico preciso, peças de qualidade e transparência em cada etapa.',
      about_title: 'Sobre a Star Auto Center', about_text: 'Edite este texto no painel do proprietário.',
      phone: '', whatsapp: '', email: '', address: '', map_embed_url: '', instagram: '',
      'setting.slot_minutes': '60', 'setting.capacity': '1', 'setting.min_advance_hours': '2', 'setting.max_days_ahead': '60'
    };
    for (const [k, v] of Object.entries(seed)) await db.run('INSERT INTO content(key,value) VALUES($1,$2) ON CONFLICT DO NOTHING', [k, v]);
  }
  if (!(await db.get('SELECT 1 x FROM business_hours LIMIT 1')))
    for (let d = 0; d < 7; d++) await db.run('INSERT INTO business_hours VALUES($1,$2,$3,$4)', [d, '08:00', d === 6 ? '12:00' : '18:00', d === 0 ? 1 : 0]);
  if (!(await db.get('SELECT 1 x FROM services LIMIT 1'))) {
    const s = [['Revisão completa', 'Inspeção de itens de segurança e desempenho.', 120], ['Troca de óleo e filtros', 'Óleo adequado ao seu motor.', 60],
      ['Freios e suspensão', 'Diagnóstico e reparo.', 120], ['Diagnóstico eletrônico', 'Leitura de falhas com scanner.', 60]];
    for (let i = 0; i < s.length; i++) await db.run('INSERT INTO services(name,description,duration_min,position) VALUES($1,$2,$3,$4)', [...s[i], i]);
  }
}
db.init = init;
module.exports = db;
