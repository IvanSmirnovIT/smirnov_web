-- Таблица заявок из конструктора ТЗ (smirnovbim.ru/contact.html)
-- Выполните этот SQL один раз в Supabase Dashboard -> SQL Editor -> New query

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

create index if not exists idx_project_leads_created_at on public.project_leads (created_at desc);
create index if not exists idx_project_leads_status on public.project_leads (status);

alter table public.project_leads enable row level security;

-- Публичная форма на сайте может только добавлять новые заявки (INSERT), но не читать чужие
drop policy if exists "Allow public insert project_leads" on public.project_leads;
create policy "Allow public insert project_leads"
  on public.project_leads
  for insert
  to anon, authenticated
  with check (
    char_length(trim(coalesce(client_contact, ''))) >= 3
    and char_length(coalesce(message, '')) <= 8000
  );

-- Чтение, обновление статуса и удаление доступны только через service_role (админка / Edge Function)
