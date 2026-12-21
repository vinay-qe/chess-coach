-- Vyuham Chess — Task 0.2 & Task 0.3 migration.
-- Idempotent: safe to re-run in Supabase SQL Editor.

-- ---------------------------------------------------------------------------
-- 1. Task 0.2: Configured 2-4 focus openings, progressive gates & impact flags
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists configured_openings text[] not null default '{}';

alter table public.profiles drop constraint if exists profiles_configured_openings_max_check;
alter table public.profiles add constraint profiles_configured_openings_max_check
  check (cardinality(configured_openings) <= 4);

alter table public.opening_nodes
  add column if not exists gate_level smallint not null default 1;

alter table public.opening_nodes drop constraint if exists opening_nodes_gate_level_check;
alter table public.opening_nodes add constraint opening_nodes_gate_level_check
  check (gate_level between 1 and 3);

alter table public.mistakes
  add column if not exists cp_loss_verified boolean not null default false,
  add column if not exists is_tactical_refutation boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2. Task 0.3: Private scoresheet Storage buckets & strict owner-folder RLS
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values
  ('scoresheets-raw', 'scoresheets-raw', false),
  ('scoresheets-processed', 'scoresheets-processed', false)
on conflict (id) do update set public = false;

drop policy if exists scoresheets_select_own on storage.objects;
drop policy if exists scoresheets_insert_own on storage.objects;
drop policy if exists scoresheets_update_own on storage.objects;
drop policy if exists scoresheets_delete_own on storage.objects;

create policy scoresheets_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id in ('scoresheets-raw', 'scoresheets-processed')
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy scoresheets_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('scoresheets-raw', 'scoresheets-processed')
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy scoresheets_update_own on storage.objects
  for update to authenticated
  using (
    bucket_id in ('scoresheets-raw', 'scoresheets-processed')
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id in ('scoresheets-raw', 'scoresheets-processed')
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy scoresheets_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('scoresheets-raw', 'scoresheets-processed')
    and auth.uid()::text = (storage.foldername(name))[1]
  );
