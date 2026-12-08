-- Phase 1b / 2.5: Lichess & PGN Studies, Chapters, and Training Progress with RLS.

create table if not exists public.studies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('lichess', 'pgn')),
  lichess_study_id text,
  name text not null,
  author_username text,
  relation text not null default 'own' check (relation in ('own', 'coach', 'other')),
  source_url text,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (owner_id, lichess_study_id)
);

alter table public.studies enable row level security;

create policy "studies_select_own" on public.studies
  for select using (auth.uid() = owner_id);
create policy "studies_insert_own" on public.studies
  for insert with check (auth.uid() = owner_id);
create policy "studies_update_own" on public.studies
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "studies_delete_own" on public.studies
  for delete using (auth.uid() = owner_id);

create table if not exists public.study_chapters (
  id uuid primary key default gen_random_uuid(),
  study_id uuid not null references public.studies (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  lichess_chapter_id text,
  position integer not null default 0,
  name text not null,
  orientation text not null default 'white' check (orientation in ('white', 'black')),
  initial_fen text not null,
  eco text,
  opening text,
  pgn text not null,
  tree_json jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_study_chapters_study_pos
  on public.study_chapters (study_id, position);

alter table public.study_chapters enable row level security;

create policy "study_chapters_select_own" on public.study_chapters
  for select using (auth.uid() = owner_id);
create policy "study_chapters_insert_own" on public.study_chapters
  for insert with check (auth.uid() = owner_id);
create policy "study_chapters_update_own" on public.study_chapters
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "study_chapters_delete_own" on public.study_chapters
  for delete using (auth.uid() = owner_id);

create table if not exists public.study_line_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  chapter_key text not null,
  attempts integer not null default 0,
  completed integer not null default 0,
  streak integer not null default 0,
  best_accuracy numeric(5, 2),
  due_at timestamptz not null default now(),
  last_drilled_at timestamptz not null default now(),
  primary key (user_id, chapter_key)
);

alter table public.study_line_progress enable row level security;

create policy "study_line_progress_own" on public.study_line_progress
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
