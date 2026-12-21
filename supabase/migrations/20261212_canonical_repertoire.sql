-- Vyuham Chess — Canonical Repertoire Separation & Opening Deviation Tracking
-- Idempotent migration: safe to run on top of 20261209_sprint1_schema.sql.

-- ---------------------------------------------------------------------------
-- 1. Canonical source provenance, study annotations, and clean-game counters on opening_nodes
-- ---------------------------------------------------------------------------
alter table public.opening_nodes
  add column if not exists source_type text not null default 'study',
  add column if not exists study_id text,
  add column if not exists coach_comment text,
  add column if not exists nag text,
  add column if not exists verified_clean_games integer not null default 0;

alter table public.opening_nodes drop constraint if exists opening_nodes_source_type_check;
alter table public.opening_nodes add constraint opening_nodes_source_type_check
  check (source_type in ('study', 'master_mainline', 'warmup', 'legacy_game'));

alter table public.opening_nodes drop constraint if exists opening_nodes_verified_clean_games_check;
alter table public.opening_nodes add constraint opening_nodes_verified_clean_games_check
  check (verified_clean_games >= 0);

create index if not exists idx_opening_nodes_user_source
  on public.opening_nodes (user_id, source_type);

-- ---------------------------------------------------------------------------
-- 2. Opening deviation metadata on mistakes (coach_explanation + cognitive_cause)
-- ---------------------------------------------------------------------------
alter table public.mistakes
  add column if not exists cognitive_cause text,
  add column if not exists coach_explanation text;

create index if not exists idx_mistakes_user_motif
  on public.mistakes (user_id, tactical_motif);

-- ---------------------------------------------------------------------------
-- 3. Purge legacy raw-game-only opening_nodes (not backed by a Study, Master Mainline, or Warm-Up)
-- ---------------------------------------------------------------------------
delete from public.opening_nodes
where source_type = 'legacy_game'
   or (
     source_type not in ('study', 'master_mainline', 'warmup')
     and study_id is null
     and (move_san is null or move_san not like 'warmup-%')
   );
