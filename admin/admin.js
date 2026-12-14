'use strict';
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  kids.flat().forEach((c) => c != null && e.append(c.nodeType ? c : document.createTextNode(c)));
  return e;
};

const safeImg = (u) => (typeof u === 'string' && /^(\/(?!\/)|https:\/\/[\w.-]+\.supabase\.co\/storage\/)/.test(u) ? u : '');
const brDate = (s) => s.split('-').reverse().join('/');
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const view = $('#view');

let toastT;
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 3500);
}
async function api(url, opts = {}) {
  const r = await fetch('/api/admin' + url, { headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/login') { showLogin(); throw new Error('Sessão expirada. Entre novamente.'); }
  if (!r.ok) throw new Error(d.error || 'Erro');
  return d;
}
const body = (o) => ({ body: JSON.stringify(o) });
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

/* ---------- login ---------- */
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#l-pass').value = ''; }
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#l-err').textContent = '';
  try { await api('/login', { method: 'POST', ...body({ username: $('#l-user').value, password: $('#l-pass').value }) }); start(); }
  catch (err) { $('#l-err').textContent = err.message; }
});
$('#logout').addEventListener('click', async () => { await fetch('/api/admin/logout', { method: 'POST', headers: { 'X-Requested-With': 'fetch' } }); showLogin(); });

/* ---------- componentes ---------- */
function imageField(value, label) {
  const hidden = el('input', { type: 'hidden', value: value || '' });
  const prev = el('img', { alt: '', src: safeImg(value) || '' });
  if (!safeImg(value)) prev.removeAttribute('src');
  const file = el('input', { type: 'file', accept: 'image/*', 'aria-label': 'Enviar imagem' });
  file.addEventListener('change', guard(async () => {
    const f = file.files[0]; if (!f) return;
    const fd = new FormData(); fd.append('file', f);
    const r = await fetch('/api/admin/upload', { method: 'POST', headers: { 'X-Requested-With': 'fetch' }, body: fd });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Falha no upload');
    hidden.value = d.url; prev.src = d.url; toast('Imagem enviada. Salve para publicar.');
  }));
  const clear = el('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => { hidden.value = ''; prev.removeAttribute('src'); } }, 'Remover');
  const wrap = el('div', { class: 'wide' }, el('label', {}, label), el('div', { class: 'imgf' }, prev, file, clear), hidden);
  wrap.get = () => hidden.value;
  return wrap;
}
function fieldEl(f, v) {
  const val = v ?? f.def ?? '';
  let node, get;
  if (f.t === 'image') { node = imageField(val, f.l); get = node.get; }
  else if (f.t === 'check') {
    const i = el('input', { type: 'checkbox' }); i.checked = !!Number(val);
    node = el('label', { class: 'chk' }, i, f.l); get = () => (i.checked ? 1 : 0);
  } else {
    const i = f.t === 'area' ? el('textarea', { rows: f.rows || 4 }) : el('input', { type: f.t === 'num' ? 'number' : (f.t || 'text') });
    i.value = val; if (f.req) i.required = true;
    node = el('label', { class: f.t === 'area' ? 'wide' : '' }, f.l, i); get = () => i.value;
  }
  return { node, get };
}
function form(fields, item) {
  const parts = fields.map((f) => ({ f, ...fieldEl(f, item ? item[f.k] : undefined) }));
  const node = el('div', { class: 'grid' }, parts.map((p) => p.node));
  node.read = () => Object.fromEntries(parts.map((p) => [p.f.k, p.get()]));
  return node;
}
function crud(title, ep, fields, intro) {
  return guard(async () => {
    const list = await api('/' + ep);
    const reload = () => TABS.find((t) => t.ep === ep).run();
    const nf = form(fields);
    const add = el('form', { class: 'panel panel--new', onsubmit: guard(async (e) => {
      e.preventDefault(); await api('/' + ep, { method: 'POST', ...body(nf.read()) }); toast('Adicionado e publicado.'); reload();
    }) }, el('h3', {}, 'Adicionar novo'), nf, el('div', { class: 'row' }, el('button', { class: 'btn' }, 'Adicionar')));
    const cards = list.map((item) => {
      const f = form(fields, item);
      return el('form', { class: 'panel', onsubmit: guard(async (e) => {
        e.preventDefault(); await api(`/${ep}/${item.id}`, { method: 'PUT', ...body(f.read()) }); toast('Salvo e publicado.');
      }) }, f, el('div', { class: 'row' }, el('button', { class: 'btn' }, 'Salvar'),
        el('button', { type: 'button', class: 'btn btn--ghost', onclick: guard(async () => {
          if (!confirm('Excluir este item? Esta ação não pode ser desfeita.')) return;
          await api(`/${ep}/${item.id}`, { method: 'DELETE' }); toast('Excluído.'); reload();
        }) }, 'Excluir')));
    });
    view.replaceChildren(el('h2', {}, title), intro ? el('p', { class: 'muted' }, intro) : null, add, ...cards);
  });
}

/* ---------- agendamentos ---------- */
async function viewAppointments() {
  const st = el('select', {}, ...[['', 'Todos'], ['pending', 'Pendentes'], ['confirmed', 'Confirmados'], ['cancelled', 'Cancelados']].map(([v, l]) => el('option', { value: v }, l)));
  const from = el('input', { type: 'date', value: iso(new Date()) });
  const listBox = el('div');
  const load = guard(async () => {
    const q = new URLSearchParams(); if (st.value) q.set('status', st.value); if (from.value) q.set('from', from.value);
    const rows = await api('/appointments?' + q);
    const lbl = { pending: 'Pendente', confirmed: 'Confirmado', cancelled: 'Cancelado' };
    const act = (a, status, text, cls) => el('button', { class: 'btn btn--sm ' + cls, onclick: guard(async () => { await api('/appointments/' + a.id, { method: 'PATCH', ...body({ status }) }); toast('Atualizado.'); load(); }) }, text);
    listBox.replaceChildren(...(rows.length ? rows.map((a) => {
      const wa = 'https://wa.me/' + (a.phone.length <= 11 ? '55' : '') + a.phone;
      return el('article', { class: 'panel appt' },
        el('div', { class: 'appt__when' }, `${brDate(a.date)} · ${a.time}`, el('small', {}, a.service_name), el('span', { class: 'badge b-' + a.status }, lbl[a.status])),
        el('dl', {}, el('dt', {}, 'Cliente'), el('dd', {}, a.customer_name), el('dt', {}, 'Contato'), el('dd', {}, el('a', { href: wa, target: '_blank', rel: 'noopener' }, a.phone), a.email ? ' · ' + a.email : ''),
          el('dt', {}, 'Veículo'), el('dd', {}, [a.vehicle_make, a.vehicle_model, a.vehicle_year, a.plate].filter(Boolean).join(' · ')),
          a.notes ? [el('dt', {}, 'Obs.'), el('dd', {}, a.notes)] : null),
        el('div', { class: 'appt__act' },
          a.status !== 'confirmed' ? act(a, 'confirmed', 'Confirmar', 'btn--ok') : null,
          a.status !== 'cancelled' ? act(a, 'cancelled', 'Cancelar horário', 'btn--ghost') : null,
          a.status !== 'pending' ? act(a, 'pending', 'Voltar a pendente', 'btn--ghost') : null,
          el('button', { class: 'btn btn--sm btn--ghost', onclick: guard(async () => { if (!confirm('Excluir definitivamente?')) return; await api('/appointments/' + a.id, { method: 'DELETE' }); load(); }) }, 'Excluir')));
    }) : [el('p', { class: 'muted' }, 'Nenhum agendamento encontrado.')]));
  });
  st.addEventListener('change', load); from.addEventListener('change', load);
  view.replaceChildren(el('h2', {}, 'Agendamentos'), el('div', { class: 'bar' }, el('label', {}, 'Status', st), el('label', {}, 'A partir de', from)), listBox);
  load();
}

/* ---------- conteúdo ---------- */
const GROUPS = [
  ['Empresa e rodapé', [['company_name', 'Nome da empresa'], ['brand_main', 'Logo - palavra principal'], ['brand_sub', 'Logo - subtítulo'], ['footer_text', 'Texto do rodapé']]],
  ['Página inicial', [['hero_image', 'Imagem de fundo', 'image'], ['hero_kicker', 'Chamada pequena'], ['hero_title', 'Título principal'], ['hero_subtitle', 'Subtítulo', 'area'], ['hero_point_1', 'Destaque 1'], ['hero_point_2', 'Destaque 2'], ['hero_point_3', 'Destaque 3']]],
  ['Sobre', [['about_title', 'Título'], ['about_text', 'Texto (separe parágrafos com linha em branco)', 'area'], ['about_image', 'Imagem', 'image']]],
  ['Diferenciais', [1, 2, 3, 4].flatMap((n) => [[`diff_${n}_title`, `Diferencial ${n} - título`], [`diff_${n}_text`, `Diferencial ${n} - texto`, 'area']])],
  ['Contato e localização', [['phone', 'Telefone'], ['whatsapp', 'WhatsApp'], ['email', 'E-mail'], ['address', 'Endereço', 'area'], ['instagram', 'Instagram'], ['map_embed_url', 'Link do mapa (Google Maps → Compartilhar → Incorporar → copie o src do iframe)'], ['hours_note', 'Observação sobre horários']]]
];
async function viewContent() {
  const c = await api('/content');
  const parts = [];
  const sections = GROUPS.map(([title, fs]) => {
    const fields = fs.map(([k, l, t]) => ({ k, l, t: t || 'text', rows: 3 }));
    const f = form(fields, c); parts.push(f);
    return el('section', { class: 'panel' }, el('h3', {}, title), f);
  });
  const save = el('button', { class: 'btn' }, 'Salvar e publicar tudo');
  view.replaceChildren(el('h2', {}, 'Textos e informações'), el('p', { class: 'muted' }, 'Campos vazios usam o texto padrão do site.'),
    el('form', { onsubmit: guard(async (e) => { e.preventDefault(); const all = Object.assign({}, ...parts.map((p) => p.read())); await api('/content', { method: 'PUT', ...body(all) }); toast('Publicado para todos os visitantes.'); }) }, ...sections, save));
}

/* ---------- horários ---------- */
async function viewHours() {
  const [hours, c, blocked] = await Promise.all([api('/hours'), api('/content'), api('/blocked')]);
  const rows = hours.map((h) => {
    const closed = el('input', { type: 'checkbox' }); closed.checked = !!h.closed;
    const open = el('input', { type: 'time', value: h.open, 'aria-label': WD[h.weekday] + ' abre' });
    const close = el('input', { type: 'time', value: h.close, 'aria-label': WD[h.weekday] + ' fecha' });
    return { h, closed, open, close, tr: el('tr', {}, el('td', {}, WD[h.weekday]), el('td', {}, closed), el('td', {}, open), el('td', {}, close)) };
  });
  const S = [['setting.slot_minutes', 'Duração de cada horário (min)', '60'], ['setting.capacity', 'Atendimentos simultâneos por horário', '1'], ['setting.min_advance_hours', 'Antecedência mínima (horas)', '2'], ['setting.max_days_ahead', 'Agendar até (dias à frente)', '60']];
  const sIn = S.map(([k, l, d]) => ({ k, i: el('input', { type: 'number', min: '1', value: c[k] || d }), l }));
  const saveForm = el('form', { class: 'panel', onsubmit: guard(async (e) => {
    e.preventDefault();
    await api('/hours', { method: 'PUT', ...body(rows.map((r) => ({ weekday: r.h.weekday, open: r.open.value, close: r.close.value, closed: r.closed.checked }))) });
    await api('/content', { method: 'PUT', ...body(Object.fromEntries(sIn.map((s) => [s.k, s.i.value]))) });
    toast('Horários publicados.');
  }) },
  el('h3', {}, 'Horário de funcionamento'),
  el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Dia', 'Fechado', 'Abre', 'Fecha'].map((t) => el('th', {}, t)))), el('tbody', {}, rows.map((r) => r.tr))),
  el('h3', {}, 'Regras de agendamento'),
  el('div', { class: 'grid' }, sIn.map((s) => el('label', {}, s.l, s.i))),
  el('div', { class: 'row' }, el('button', { class: 'btn' }, 'Salvar horários')));

  const d = el('input', { type: 'date', required: true, value: iso(new Date()) }), t = el('input', { type: 'time' }), r = el('input', { maxlength: '200', placeholder: 'Ex.: feriado' });
  const bl = el('form', { class: 'panel', onsubmit: guard(async (e) => {
    e.preventDefault(); await api('/blocked', { method: 'POST', ...body({ date: d.value, time: t.value, reason: r.value }) }); toast('Bloqueio criado.'); viewHours();
  }) }, el('h3', {}, 'Bloquear datas ou horários'), el('p', { class: 'muted' }, 'Deixe o horário em branco para bloquear o dia inteiro.'),
  el('div', { class: 'grid' }, el('label', {}, 'Data', d), el('label', {}, 'Horário (opcional)', t), el('label', {}, 'Motivo', r)),
  el('div', { class: 'row' }, el('button', { class: 'btn' }, 'Bloquear')),
  el('table', { class: 'table' }, el('tbody', {}, blocked.map((b) => el('tr', {}, el('td', {}, brDate(b.date)), el('td', {}, b.time || 'Dia inteiro'), el('td', {}, b.reason),
    el('td', {}, el('button', { type: 'button', class: 'btn btn--sm btn--ghost', onclick: guard(async () => { await api('/blocked/' + b.id, { method: 'DELETE' }); viewHours(); }) }, 'Remover')))))));
  view.replaceChildren(el('h2', {}, 'Horários e bloqueios'), saveForm, bl);
}

/* ---------- segurança ---------- */
async function viewSecurity() {
  const cur = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  const nw = el('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: '10' });
  view.replaceChildren(el('h2', {}, 'Segurança'), el('form', { class: 'panel', onsubmit: guard(async (e) => {
    e.preventDefault(); await api('/password', { method: 'POST', ...body({ current: cur.value, next: nw.value }) }); toast('Senha alterada. Entre novamente.'); showLogin();
  }) }, el('h3', {}, 'Alterar senha'), el('div', { class: 'grid' }, el('label', {}, 'Senha atual', cur), el('label', {}, 'Nova senha (mínimo 10 caracteres)', nw)), el('div', { class: 'row' }, el('button', { class: 'btn' }, 'Alterar senha'))));
}

/* ---------- abas ---------- */
const TABS = [
  { ep: 'appointments', label: 'Agendamentos', run: guard(viewAppointments) },
  { ep: 'services', label: 'Serviços', run: crud('Serviços', 'services', [
    { k: 'name', l: 'Nome', req: true }, { k: 'duration_min', l: 'Duração (min)', t: 'num', def: 60 }, { k: 'price_text', l: 'Preço (texto livre, ex.: a partir de R$ 99)' },
    { k: 'position', l: 'Ordem', t: 'num', def: 0 }, { k: 'description', l: 'Descrição', t: 'area', rows: 3 }, { k: 'image', l: 'Imagem (opcional)', t: 'image' }, { k: 'active', l: 'Visível no site', t: 'check', def: 1 }]) },
  { ep: 'content', label: 'Textos', run: guard(viewContent) },
  { ep: 'gallery', label: 'Galeria', run: crud('Galeria', 'gallery', [
    { k: 'image', l: 'Imagem', t: 'image' }, { k: 'title', l: 'Título' }, { k: 'caption', l: 'Legenda' }, { k: 'position', l: 'Ordem', t: 'num', def: 0 }], 'Imagens são otimizadas (WebP) automaticamente ao enviar.') },
  { ep: 'reviews', label: 'Avaliações', run: crud('Avaliações', 'reviews', [
    { k: 'author', l: 'Nome do cliente', req: true }, { k: 'rating', l: 'Nota (1 a 5)', t: 'num', def: 5 }, { k: 'position', l: 'Ordem', t: 'num', def: 0 },
    { k: 'text', l: 'Depoimento', t: 'area', rows: 3, req: true }, { k: 'active', l: 'Visível no site', t: 'check', def: 1 }]) },
  { ep: 'hours', label: 'Horários', run: guard(viewHours) },
  { ep: 'security', label: 'Segurança', run: guard(viewSecurity) }
];
function go(t) {
  [...$('#tabs').children].forEach((b) => b.removeAttribute('aria-current'));
  $('#tabs').children[TABS.indexOf(t)].setAttribute('aria-current', 'page');
  t.run(); view.focus({ preventScroll: true });
}
async function start() {
  try { await api('/me'); } catch { return showLogin(); }
  $('#login').hidden = true; $('#app').hidden = false;
  $('#tabs').replaceChildren(...TABS.map((t) => el('button', { type: 'button', onclick: () => go(t) }, t.label)));
  go(TABS[0]);
}
start();
