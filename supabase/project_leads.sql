-- Таблица заявок и технических заданий заказчиков (smirnovbim.ru / contact.html)
-- Идемпотентный скрипт: безопасно запускать повторно в Supabase Dashboard -> SQL Editor

create extension if not exists pgcrypto;

create table if not exists public.project_leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'in_progress', 'done', 'archived')),
  client_name text not null default '',
  client_contact text not null default '',
  obj_type text not null default '',
  sections text[] not null default '{}',
  cad text not null default '',
  area text not null default '',
  power text not null default '',
  stage text not null default '',
  note text not null default '',
  summary text not null default '',
  message text not null default '',
  source_url text not null default ''
);

create index if not exists idx_project_leads_created_at
  on public.project_leads (created_at desc);

create index if not exists idx_project_leads_status
  on public.project_leads (status);

create index if not exists idx_project_leads_status_created_at
  on public.project_leads (status, created_at desc);

alter table public.project_leads enable row level security;

-- Удаляем любые случайные политики чтения/изменения для публичных ролей
drop policy if exists "Allow public select project_leads" on public.project_leads;
drop policy if exists "Allow public update project_leads" on public.project_leads;
drop policy if exists "Allow public delete project_leads" on public.project_leads;
drop policy if exists "Allow public insert project_leads" on public.project_leads;

-- Анонимный и авторизованный клиент с сайта может ТОЛЬКО добавить новую валидную заявку (status = 'new'),
-- но никогда не может выполнять SELECT / UPDATE / DELETE чужих заявок.
create policy "Allow public insert project_leads"
  on public.project_leads
  for insert
  to anon, authenticated
  with check (
    status = 'new'
    and char_length(btrim(coalesce(client_contact, ''))) between 3 and 200
    and coalesce(client_contact, '') !~* '(<script|javascript:)'
    and char_length(coalesce(client_name, '')) <= 200
    and char_length(coalesce(obj_type, '')) <= 200
    and char_length(coalesce(cad, '')) <= 200
    and char_length(coalesce(area, '')) <= 100
    and char_length(coalesce(power, '')) <= 100
    and char_length(coalesce(stage, '')) <= 160
    and char_length(coalesce(note, '')) <= 2500
    and char_length(coalesce(summary, '')) <= 500
    and char_length(coalesce(message, '')) <= 8000
    and char_length(coalesce(source_url, '')) <= 500
    and coalesce(cardinality(sections), 0) <= 12
  );

-- Строгая матрица привилегий уровня таблицы (Defense-in-Depth):
-- у anon и authenticated отзываются SELECT, UPDATE, DELETE, TRUNCATE; остаётся только INSERT.
-- Полный доступ (чтение/смена статуса/удаление) предоставлен исключительно серверной роли service_role (Edge Function admin-proxy).
revoke all on table public.project_leads from public, anon, authenticated;
grant insert on table public.project_leads to anon, authenticated;
grant select, insert, update, delete on table public.project_leads to service_role;

notify pgrst, 'reload schema';
