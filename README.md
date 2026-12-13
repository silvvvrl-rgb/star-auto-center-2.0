# Star Auto Center (Node + Supabase)

Site + agendamento + painel do proprietario. Banco Postgres e fotos ficam no Supabase, entao nada some quando o Render reinicia.

## Variaveis no Render (Environment)
NODE_VERSION=22
NODE_ENV=production
TZ=America/Sao_Paulo
DATABASE_URL  = Supabase > Connect > Session pooler (troque [YOUR-PASSWORD] pela senha do banco)
SUPABASE_URL  = Supabase > Project Settings > API > Project URL
SUPABASE_SERVICE_KEY = Supabase > Project Settings > API Keys > service_role
ADMIN_USER=star.auto
ADMIN_PASSWORD = sua senha (10+ caracteres)

As tabelas e o bucket de fotos sao criados sozinhos na primeira execucao.
Painel: endereco-do-site/admin/
