-- Vyuham Chess — Coach Tier, player-owned consent records, and strict RLS gating.
-- Idempotent migration: safe to re-run on top of existing Sprint 1+ schema.

-- ---------------------------------------------------------------------------
-- 1. Extend public.profiles with role and coach metadata
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists account_role text not null default 'player',
  add column if not exists coach_academy text,
  add column if not exists coach_title text,
  add column if not exists coach_max_students integer not null default 30;

alter table public.profiles drop constraint if exists profiles_account_role_check;
alter table public.profiles add constraint profiles_account_role_check
  check (account_role in ('player', 'coach'));

alter table public.profiles drop constraint if exists profiles_coach_max_students_check;
alter table public.profiles add constraint profiles_coach_max_students_check
  check (coach_max_students between 1 and 500);

-- Store role & coach profile metadata on initial signup
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
begin
  v_role := case
    when lower(coalesce(new.raw_user_meta_data ->> 'account_role', 'player')) = 'coach'
      then 'coach'
    else 'player'
  end;

  insert into public.profiles (
    user_id,
    display_name,
    account_role,
    coach_academy,
    coach_title
  )
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1)),
    v_role,
    nullif(trim(new.raw_user_meta_data ->> 'coach_academy'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'coach_title'), '')
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Player-owned coach consent records
-- ---------------------------------------------------------------------------
create table if not exists public.coach_student_consents (
  id uuid primary key default gen_random_uuid(),
  student_user_id uuid not null references auth.users (id) on delete cascade,
  coach_user_id uuid references auth.users (id) on delete set null,
  coach_email text not null,
  coach_name text not null,
  student_display_name text,
  scope text not null default 'full' check (scope in ('full', 'games_only')),
  status text not null default 'pending' check (status in ('active', 'pending', 'revoked')),
  invite_token text unique,
  consented_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_user_id, coach_email)
);

create index if not exists idx_coach_student_consents_student
  on public.coach_student_consents (student_user_id);
create index if not exists idx_coach_student_consents_coach
  on public.coach_student_consents (coach_user_id, status);
create index if not exists idx_coach_student_consents_email
  on public.coach_student_consents (lower(coach_email), status);

drop trigger if exists coach_student_consents_set_updated_at on public.coach_student_consents;
create trigger coach_student_consents_set_updated_at
  before update on public.coach_student_consents
  for each row execute function public.set_updated_at();

alter table public.coach_student_consents enable row level security;

drop policy if exists coach_consents_student_select on public.coach_student_consents;
drop policy if exists coach_consents_student_insert on public.coach_student_consents;
drop policy if exists coach_consents_student_update on public.coach_student_consents;
drop policy if exists coach_consents_student_delete on public.coach_student_consents;
drop policy if exists coach_consents_coach_select on public.coach_student_consents;
drop policy if exists coach_consents_coach_invite on public.coach_student_consents;

-- Students own the full consent lifecycle
create policy coach_consents_student_select
  on public.coach_student_consents for select to authenticated
  using (auth.uid() = student_user_id);

create policy coach_consents_student_insert
  on public.coach_student_consents for insert to authenticated
  with check (auth.uid() = student_user_id);

create policy coach_consents_student_update
  on public.coach_student_consents for update to authenticated
  using (auth.uid() = student_user_id)
  with check (auth.uid() = student_user_id);

create policy coach_consents_student_delete
  on public.coach_student_consents for delete to authenticated
  using (auth.uid() = student_user_id);

-- Coaches can see roster entries linked to their user id or email
create policy coach_consents_coach_select
  on public.coach_student_consents for select to authenticated
  using (
    auth.uid() = coach_user_id
    or lower(coalesce(auth.jwt() ->> 'email', '')) = lower(coach_email)
  );

-- Coaches may only insert pending invitations — never self-grant active consent
create policy coach_consents_coach_invite
  on public.coach_student_consents for insert to authenticated
  with check (
    auth.uid() = coach_user_id
    and status = 'pending'
  );

-- ---------------------------------------------------------------------------
-- 3. Strict consent-check helper for cross-account RLS
-- ---------------------------------------------------------------------------
create or replace function public.has_active_coach_consent(
  p_coach_id uuid,
  p_student_id uuid,
  p_require_full boolean default false
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.coach_student_consents c
    where c.coach_user_id = p_coach_id
      and c.student_user_id = p_student_id
      and c.status = 'active'
      and (not p_require_full or c.scope = 'full')
  );
$$;

-- Consent-gated coach SELECT policies on games, mistakes, and opening_nodes.
-- Revoking consent immediately blocks access at the database/RLS layer.
drop policy if exists games_coach_select_consented on public.games;
create policy games_coach_select_consented
  on public.games for select to authenticated
  using (public.has_active_coach_consent(auth.uid(), user_id, false));

drop policy if exists mistakes_coach_select_consented on public.mistakes;
create policy mistakes_coach_select_consented
  on public.mistakes for select to authenticated
  using (public.has_active_coach_consent(auth.uid(), user_id, true));

drop policy if exists opening_nodes_coach_select_consented on public.opening_nodes;
create policy opening_nodes_coach_select_consented
  on public.opening_nodes for select to authenticated
  using (public.has_active_coach_consent(auth.uid(), user_id, true));

-- ---------------------------------------------------------------------------
-- 4. Coach custom drill assignments (gated by active consent)
-- ---------------------------------------------------------------------------
create table if not exists public.coach_drill_assignments (
  id uuid primary key default gen_random_uuid(),
  coach_user_id uuid not null references auth.users (id) on delete cascade,
  student_user_id uuid not null references auth.users (id) on delete cascade,
  target_motif text not null,
  focus_scope text not null check (focus_scope in ('gate1_remediation', 'adaptive_motif_ramp', 'endgame_drill')),
  volume integer not null check (volume between 1 and 50),
  due_by_tag text not null check (due_by_tag in ('before_next_lesson', 'tournament_week', 'custom_date')),
  due_date date,
  notify_student boolean not null default true,
  status text not null default 'assigned' check (status in ('assigned', 'in_progress', 'completed')),
  created_at timestamptz not null default now(),
  constraint coach_drill_assignments_custom_date_check
    check (due_by_tag <> 'custom_date' or due_date is not null)
);

create index if not exists idx_coach_drill_assignments_coach
  on public.coach_drill_assignments (coach_user_id, created_at desc);
create index if not exists idx_coach_drill_assignments_student
  on public.coach_drill_assignments (student_user_id, status);

alter table public.coach_drill_assignments enable row level security;

drop policy if exists coach_assignments_coach_select on public.coach_drill_assignments;
drop policy if exists coach_assignments_coach_insert on public.coach_drill_assignments;
drop policy if exists coach_assignments_student_select on public.coach_drill_assignments;
drop policy if exists coach_assignments_student_update on public.coach_drill_assignments;

create policy coach_assignments_coach_select
  on public.coach_drill_assignments for select to authenticated
  using (
    auth.uid() = coach_user_id
    and public.has_active_coach_consent(auth.uid(), student_user_id, false)
  );

create policy coach_assignments_coach_insert
  on public.coach_drill_assignments for insert to authenticated
  with check (
    auth.uid() = coach_user_id
    and public.has_active_coach_consent(auth.uid(), student_user_id, false)
  );

create policy coach_assignments_student_select
  on public.coach_drill_assignments for select to authenticated
  using (auth.uid() = student_user_id);

create policy coach_assignments_student_update
  on public.coach_drill_assignments for update to authenticated
  using (auth.uid() = student_user_id)
  with check (auth.uid() = student_user_id);
