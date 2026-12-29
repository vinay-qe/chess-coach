-- Vyuham Chess — Phase 4: Per-Gate SM-2 Persistence (g1 / g2 / g3) on public.opening_nodes.
-- Idempotent: safe to re-run in Supabase SQL Editor.

alter table public.opening_nodes
  add column if not exists gate_sm2 jsonb not null default '{}'::jsonb;

alter table public.opening_nodes drop constraint if exists opening_nodes_gate_sm2_object_check;
alter table public.opening_nodes add constraint opening_nodes_gate_sm2_object_check
  check (jsonb_typeof(gate_sm2) = 'object');

-- Backfill legacy base-only SM-2 rows into gate_sm2.g1 so existing players keep their
-- Gate 1 progress and unlocked transitions seamlessly on fresh devices.
update public.opening_nodes
set gate_sm2 = jsonb_build_object(
  'g1',
  jsonb_build_object(
    'easeFactor', greatest(1.30, coalesce(ease_factor, 2.50)),
    'intervalDays', greatest(0, coalesce(interval_days, 0)),
    'repetitions', case
      when coalesce(interval_days, 0) >= 6 then greatest(2, coalesce(correct_count, 0))
      when coalesce(interval_days, 0) >= 1 then 1
      else 0
    end,
    'dueAt', to_char(coalesce(due_at, now()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'drilledCount', greatest(0, coalesce(drill_count, 0)),
    'correctCount', greatest(0, coalesce(correct_count, 0)),
    'bestPct', greatest(0, least(100, round(coalesce(mastery_pct, 0)))),
    'lastAccuracyPct', greatest(0, least(100, round(coalesce(mastery_pct, 0)))),
    'lastResponseMs', null,
    'lastDrilledAt', case
      when coalesce(drill_count, 0) > 0
        then to_char(coalesce(updated_at, now()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      else null
    end,
    'updatedAt', to_char(coalesce(updated_at, now()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
)
where gate_sm2 = '{}'::jsonb
  and (coalesce(drill_count, 0) > 0 or coalesce(mastery_pct, 0) > 0);
