const db = require('./db');
const pad = (n) => String(n).padStart(2, '0');
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fromMin = (m) => pad(Math.floor(m / 60)) + ':' + pad(m % 60);

async function slotsFor(date, q = db) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const d = new Date(date + 'T12:00:00');
  if (isNaN(d)) return [];
  const cfg = {};
  (await q.all("SELECT key,value FROM content WHERE key LIKE 'setting.%'")).forEach((r) => { cfg[r.key] = r.value; });
  const setting = (k, def) => (cfg[k] !== undefined && cfg[k] !== '' ? Number(cfg[k]) : def);
  const now = new Date();
  if (d - now > setting('setting.max_days_ahead', 60) * 864e5) return [];
  const h = await q.get('SELECT * FROM business_hours WHERE weekday=$1', [d.getDay()]);
  if (!h || h.closed) return [];
  if (await q.get('SELECT 1 x FROM blocked_slots WHERE date=$1 AND time IS NULL', [date])) return [];
  const step = Math.max(15, setting('setting.slot_minutes', 60));
  const cap = Math.max(1, setting('setting.capacity', 1));
  const minAdv = setting('setting.min_advance_hours', 2) * 36e5;
  const blocked = new Set((await q.all('SELECT time FROM blocked_slots WHERE date=$1 AND time IS NOT NULL', [date])).map((r) => r.time));
  const taken = {};
  (await q.all("SELECT time, COUNT(*)::int n FROM appointments WHERE date=$1 AND status!='cancelled' GROUP BY time", [date])).forEach((r) => { taken[r.time] = r.n; });
  const out = [];
  for (let m = toMin(h.open); m + step <= toMin(h.close); m += step) {
    const t = fromMin(m);
    const future = new Date(`${date}T${t}:00`) - now >= minAdv;
    out.push({ time: t, available: future && !blocked.has(t) && (taken[t] || 0) < cap });
  }
  return out;
}
module.exports = { slotsFor };
