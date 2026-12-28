-- ============================================================
-- Área de clientes Eltchongas — schema do Supabase
-- Como usar: Supabase > SQL Editor > cole tudo > Run.
-- Depois crie o bucket de Storage chamado "galerias" (público).
-- Passo a passo completo no README-CLIENTES.md.
--
-- ⚠️ HONESTIDADE SOBRE SEGURANÇA (leia):
-- O site é estático e fala com o Supabase direto do navegador
-- usando a chave PÚBLICA "anon". Qualquer pessoa que abrir o
-- código da página enxerga essa chave e pode chamar a API.
-- As policies abaixo são permissivas de propósito para o fluxo
-- funcionar sem login (cliente entra só com código de 6 letras):
--   * quem souber/adivinhar um código vê a galeria dele;
--   * qualquer um com a anon key pode, em tese, listar galerias,
--     criar pedidos falsos ou marcar pedidos como pagos.
-- Para um fotógrafo começando, com códigos aleatórios de 6
-- caracteres, o risco prático é baixo — mas NÃO é um cofre.
-- Nunca guarde aqui dados sensíveis (documentos, senhas, cartão).
-- Evolução futura recomendada: Supabase Auth para o admin +
-- policies restritas a "authenticated" nas escritas do admin,
-- e Edge Function para validar código/pagamento no servidor.
-- ============================================================

create extension if not exists pgcrypto;

-- Galerias (um ensaio/cliente por linha)
create table if not exists public.galleries (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,               -- código de 6 caracteres do cliente
  client_name text not null,               -- nome do cliente / ensaio
  package_qty int not null default 0,      -- fotos incluídas no pacote
  extra_price numeric(10,2) not null default 0, -- preço por foto extra (R$)
  created_at timestamptz not null default now()
);

-- Fotos de cada galeria (o arquivo fica no bucket "galerias")
create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  name text,
  storage_path text not null,              -- caminho no bucket, ex.: <gallery_id>/foto.jpg
  created_at timestamptz not null default now()
);

-- Pedidos/seleções do cliente (checkout sem cobrança automática:
-- o cliente paga por fora — Pix/cartão/boleto — e o fotógrafo
-- marca como "pago" no painel, liberando o download em alta)
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  customer_name text not null,
  payment_method text not null check (payment_method in ('pix','cartao','boleto')),
  photo_ids jsonb not null default '[]',   -- ids das fotos selecionadas
  extras_qty int not null default 0,
  total numeric(10,2) not null default 0,
  status text not null default 'aguardando_pagamento'
    check (status in ('aguardando_pagamento','pago')),
  created_at timestamptz not null default now()
);

-- Configurações do estúdio (linha única, id = 1)
create table if not exists public.studio_settings (
  id int primary key check (id = 1),
  studio_name text,
  pix_key text,
  whatsapp text
);

-- ---------- Row Level Security ----------
alter table public.galleries enable row level security;
alter table public.photos enable row level security;
alter table public.orders enable row level security;
alter table public.studio_settings enable row level security;

-- Leitura pública (cliente precisa ver a galeria pelo código;
-- admin lista tudo pela mesma chave anon — ver aviso no topo).
drop policy if exists "leitura publica" on public.galleries;
create policy "leitura publica" on public.galleries for select using (true);
drop policy if exists "leitura publica" on public.photos;
create policy "leitura publica" on public.photos for select using (true);
drop policy if exists "leitura publica" on public.orders;
create policy "leitura publica" on public.orders for select using (true);
drop policy if exists "leitura publica" on public.studio_settings;
create policy "leitura publica" on public.studio_settings for select using (true);

-- Escrita via anon (admin cria galeria/fotos/config e marca pago;
-- cliente cria o pedido). Permissivo — ver aviso de segurança acima.
drop policy if exists "escrita anon" on public.galleries;
create policy "escrita anon" on public.galleries for insert with check (true);
drop policy if exists "escrita anon" on public.photos;
create policy "escrita anon" on public.photos for insert with check (true);
drop policy if exists "escrita anon" on public.orders;
create policy "escrita anon" on public.orders for insert with check (true);
drop policy if exists "atualiza pedido" on public.orders;
create policy "atualiza pedido" on public.orders for update using (true) with check (true);
drop policy if exists "salva config" on public.studio_settings;
create policy "salva config" on public.studio_settings for insert with check (true);
drop policy if exists "atualiza config" on public.studio_settings;
create policy "atualiza config" on public.studio_settings for update using (true) with check (true);

-- ---------- Storage: bucket "galerias" ----------
-- Cria o bucket já público (previews e download em alta são
-- servidos pela URL pública; a marca d'água é visual, na página).
insert into storage.buckets (id, name, public)
values ('galerias', 'galerias', true)
on conflict (id) do update set public = true;

-- Leitura pública dos arquivos do bucket.
drop policy if exists "galerias leitura publica" on storage.objects;
create policy "galerias leitura publica" on storage.objects
  for select using (bucket_id = 'galerias');

-- Upload via anon (admin enviando fotos pelo navegador).
-- Permissivo — qualquer um com a anon key pode enviar arquivo
-- para este bucket. Fique de olho no uso do plano gratuito.
drop policy if exists "galerias upload anon" on storage.objects;
create policy "galerias upload anon" on storage.objects
  for insert with check (bucket_id = 'galerias');
