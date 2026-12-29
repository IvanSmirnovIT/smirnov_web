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
    status = 'new'
    and char_length(trim(coalesce(client_contact, ''))) between 3 and 200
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

-- Чтение, обновление статуса и удаление доступны только через service_role (админка / Edge Function)
revoke truncate on table public.project_leads from anon, authenticated;
grant insert on table public.project_leads to anon, authenticated;
grant select, insert, update, delete on table public.project_leads to service_role;

notify pgrst, 'reload schema';
