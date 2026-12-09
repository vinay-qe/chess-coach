-- Vyuham Chess — Sprint 1 schema + RLS.
-- Idempotent: safe to run on a fresh project or on top of 20261201/20261207 profiles migrations.

create extension if not exists pgcrypto;

-- Shared updated_at trigger function (also defined in 20261201; redefined here for fresh installs).
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Earlier migrations keyed profiles on "id"; rename to user_id.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'id')
     and not exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'user_id') then
    alter table public.profiles rename column id to user_id;
  end if;
end $$;

alter table public.profiles
  add column if not exists display_name text,
  add column if not exists lichess_handles text[] not null default '{}',
  add column if not exists chesscom_handles text[] not null default '{}',
  add column if not exists cfc_id text,
  add column if not exists fide_id text,
  add column if not exists target_rating integer,
  add column if not exists theme_preference text not null default 'system';

-- Backfill lichess_handles from the legacy single-handle column if present.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'lichess_username') then
    update public.profiles
       set lichess_handles = array[lichess_username]
     where lichess_username is not null and lichess_username <> ''
       and cardinality(lichess_handles) = 0;
  end if;
end $$;

alter table public.profiles drop constraint if exists profiles_target_rating_check;
alter table public.profiles add constraint profiles_target_rating_check
  check (target_rating is null or target_rating between 100 and 3500);
alter table public.profiles drop constraint if exists profiles_theme_preference_check;
alter table public.profiles add constraint profiles_theme_preference_check
  check (theme_preference in ('system', 'light', 'dark'));

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Auto-create a profile on signup (display name from signup metadata, else email local part).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1))
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- linked_accounts
-- ---------------------------------------------------------------------------
create table if not exists public.linked_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('lichess', 'chesscom')),
  handle text not null,
  access_token text,
  scopes text[] not null default '{}',
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider, handle)
);

create index if not exists idx_linked_accounts_user on public.linked_accounts (user_id);

drop trigger if exists linked_accounts_set_updated_at on public.linked_accounts;
create trigger linked_accounts_set_updated_at
  before update on public.linked_accounts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- games
-- ---------------------------------------------------------------------------
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('lichess', 'chesscom', 'otb_ocr', 'pgn_import')),
  external_id text,
  canonical_hash text not null,
  white_player text,
  black_player text,
  player_color text check (player_color in ('white', 'black')),
  result text check (result in ('1-0', '0-1', '1/2-1/2', '*')),
  time_control text,
  eco_code text,
  opening_name text,
  pgn_text text not null,
  accuracy_overall numeric(5, 2) check (accuracy_overall between 0 and 100),
  accuracy_opening numeric(5, 2) check (accuracy_opening between 0 and 100),
  accuracy_middlegame numeric(5, 2) check (accuracy_middlegame between 0 and 100),
  accuracy_endgame numeric(5, 2) check (accuracy_endgame between 0 and 100),
  played_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, canonical_hash)
);

create index if not exists idx_games_user_played on public.games (user_id, played_at desc);
create index if not exists idx_games_user_eco on public.games (user_id, eco_code);

-- ---------------------------------------------------------------------------
-- mistakes
-- ---------------------------------------------------------------------------
create table if not exists public.mistakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  game_id uuid not null references public.games (id) on delete cascade,
  ply integer not null check (ply > 0),
  fen_before text not null,
  played_san text not null,
  played_uci text,
  best_san text,
  best_uci text,
  eval_before_cp integer,
  eval_after_cp integer,
  cp_loss integer,
  severity text not null check (severity in ('inaccuracy', 'mistake', 'blunder')),
  phase text check (phase in ('opening', 'middlegame', 'endgame')),
  tactical_motif text,
  cognitive_mode text,
  solved boolean not null default false,
  solve_attempts integer not null default 0,
  ease_factor numeric(4, 2) not null default 2.50,
  interval_days integer not null default 0,
  next_review_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (game_id, ply)
);

create index if not exists idx_mistakes_user_due on public.mistakes (user_id, solved, next_review_at);
create index if not exists idx_mistakes_game on public.mistakes (game_id);

-- ---------------------------------------------------------------------------
-- opening_nodes (per-user repertoire tree with SM-2 drill state)
-- ---------------------------------------------------------------------------
create table if not exists public.opening_nodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  parent_id uuid references public.opening_nodes (id) on delete cascade,
  color text not null check (color in ('white', 'black')),
  ply integer not null default 0 check (ply >= 0),
  move_san text,
  move_uci text,
  fen text not null,
  eco_code text,
  opening_name text,
  pgn_line text,
  locked boolean not null default true,
  mastery_pct numeric(5, 2) not null default 0 check (mastery_pct between 0 and 100),
  drill_count integer not null default 0,
  correct_count integer not null default 0,
  ease_factor numeric(4, 2) not null default 2.50,
  interval_days integer not null default 0,
  due_at timestamptz not null default now(),
  verified_game_id uuid references public.games (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (user_id, color, parent_id, move_san)
);

create index if not exists idx_opening_nodes_user_parent on public.opening_nodes (user_id, parent_id);
create index if not exists idx_opening_nodes_user_due on public.opening_nodes (user_id, due_at);
create index if not exists idx_opening_nodes_user_fen on public.opening_nodes (user_id, fen);

drop trigger if exists opening_nodes_set_updated_at on public.opening_nodes;
create trigger opening_nodes_set_updated_at
  before update on public.opening_nodes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: every table scoped to auth.uid() = user_id
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'linked_accounts', 'games', 'mistakes', 'opening_nodes'] loop
    execute format('alter table public.%I enable row level security', t);
    -- Drop legacy policy names from 20261201 and any previous run of this migration.
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format('create policy %I on public.%I for select to authenticated using (auth.uid() = user_id)',
                   t || '_select_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (auth.uid() = user_id)',
                   t || '_insert_own', t);
    execute format('create policy %I on public.%I for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
                   t || '_update_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using (auth.uid() = user_id)',
                   t || '_delete_own', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Hide linked_accounts.access_token from client roles.
-- Column privileges only apply once the table-level grant is removed.
-- The token is read/written server-side with the service_role key.
-- ---------------------------------------------------------------------------
revoke all on public.linked_accounts from anon, authenticated;
grant select (id, user_id, provider, handle, scopes, last_synced_at, created_at, updated_at)
  on public.linked_accounts to authenticated;
grant insert (user_id, provider, handle, scopes)
  on public.linked_accounts to authenticated;
grant update (handle, scopes, last_synced_at)
  on public.linked_accounts to authenticated;
grant delete on public.linked_accounts to authenticated;

create or replace view public.linked_accounts_public
with (security_invoker = true) as
  select id, user_id, provider, handle, scopes, last_synced_at, created_at, updated_at
  from public.linked_accounts;

revoke all on public.linked_accounts_public from anon;
grant select on public.linked_accounts_public to authenticated;
