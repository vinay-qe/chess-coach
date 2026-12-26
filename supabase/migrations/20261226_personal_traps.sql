-- Vyuham Chess — Task 2.6 (Personal Opening "Trap Vault" & Weekly SM-2 Review)
-- Idempotent: safe to run repeatedly on existing Supabase projects.

create table if not exists public.personal_traps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trap_key text not null,
  archetype text not null check (
    archetype in (
      'early_queen_attack',
      'poisoned_pawn',
      'pin_defender_removal',
      'central_f2_f7_fork'
    )
  ),
  fen text not null,
  eco text not null default '',
  opening_name text not null default '',
  move_number integer not null check (move_number between 1 and 12),
  side_to_move text not null check (side_to_move in ('white', 'black')),
  played_san text not null,
  danger_signal_missed text not null,
  safe_canonical_response text not null,
  safe_response_uci text not null default '',
  cp_loss integer,
  frequency integer not null default 1 check (frequency >= 1),
  sm2_ease_factor numeric(4, 2) not null default 2.50,
  sm2_interval_days integer not null default 7,
  sm2_repetitions integer not null default 0,
  next_review_at timestamptz not null default now(),
  last_drilled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, trap_key)
);

create index if not exists idx_personal_traps_user_freq
  on public.personal_traps (user_id, frequency desc, next_review_at asc);

alter table public.personal_traps enable row level security;

drop policy if exists "Users can view own personal traps" on public.personal_traps;
create policy "Users can view own personal traps"
  on public.personal_traps
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own personal traps" on public.personal_traps;
create policy "Users can insert own personal traps"
  on public.personal_traps
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own personal traps" on public.personal_traps;
create policy "Users can update own personal traps"
  on public.personal_traps
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own personal traps" on public.personal_traps;
create policy "Users can delete own personal traps"
  on public.personal_traps
  for delete
  using (auth.uid() = user_id);
