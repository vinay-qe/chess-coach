-- Vyuham Chess — Task 1.5 (Blunder Taxonomy & Decision Calibration)
--                & Task 1.3 (Country-Aware Sign-Up & Federation Profiles).
-- Idempotent: safe to run repeatedly on existing Supabase projects.

-- ---------------------------------------------------------------------------
-- public.mistakes: 9-family root-cause taxonomy, Hope Chess sub-types,
-- 4-tier severity ladder, and forcing vs. quiet decision calibration.
-- ---------------------------------------------------------------------------
alter table public.mistakes
  add column if not exists mistake_family text,
  add column if not exists hope_chess_subtype text,
  add column if not exists severity_tier text,
  add column if not exists decision_calibration text,
  add column if not exists position_volatility numeric(5, 2),
  add column if not exists clock_delta_sec integer;

alter table public.mistakes drop constraint if exists mistakes_mistake_family_check;
alter table public.mistakes add constraint mistakes_mistake_family_check
  check (
    mistake_family is null
    or mistake_family in (
      'hanging_material',
      'one_move_tactical',
      'calculation_collapse',
      'missed_opponent_threat',
      'king_safety',
      'opening_time_loss',
      'endgame_technique',
      'time_trouble',
      'psychological'
    )
  );

alter table public.mistakes drop constraint if exists mistakes_hope_chess_subtype_check;
alter table public.mistakes add constraint mistakes_hope_chess_subtype_check
  check (
    hope_chess_subtype is null
    or hope_chess_subtype in (
      'hope_chess_trap_based',
      'hope_chess_overpressing'
    )
  );

alter table public.mistakes drop constraint if exists mistakes_severity_tier_check;
alter table public.mistakes add constraint mistakes_severity_tier_check
  check (
    severity_tier is null
    or severity_tier in (
      'small_slip',
      'strategic_mistake',
      'clear_blunder',
      'decisive_collapse'
    )
  );

alter table public.mistakes drop constraint if exists mistakes_decision_calibration_check;
alter table public.mistakes add constraint mistakes_decision_calibration_check
  check (
    decision_calibration is null
    or decision_calibration in (
      'over_trusted_intuition',
      'over_calculating',
      'calibrated'
    )
  );

alter table public.mistakes drop constraint if exists mistakes_position_volatility_check;
alter table public.mistakes add constraint mistakes_position_volatility_check
  check (
    position_volatility is null
    or (position_volatility >= 0 and position_volatility <= 100)
  );

create index if not exists idx_mistakes_user_family
  on public.mistakes (user_id, mistake_family);

-- ---------------------------------------------------------------------------
-- public.profiles: ISO-2 country code & dynamic national/FIDE federations.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists country_code text,
  add column if not exists primary_federation text,
  add column if not exists uscf_id text,
  add column if not exists ecf_id text,
  add column if not exists federation_membership_active boolean not null default false;

alter table public.profiles drop constraint if exists profiles_country_code_check;
alter table public.profiles add constraint profiles_country_code_check
  check (country_code is null or country_code ~ '^[A-Z]{2}$');

alter table public.profiles drop constraint if exists profiles_primary_federation_check;
alter table public.profiles add constraint profiles_primary_federation_check
  check (
    primary_federation is null
    or primary_federation in ('CFC', 'USCF', 'ECF', 'FIDE')
  );

-- Keep signup trigger synced with country/federation metadata.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  raw_country text := upper(nullif(trim(new.raw_user_meta_data ->> 'country_code'), ''));
  raw_fed text := upper(nullif(trim(new.raw_user_meta_data ->> 'primary_federation'), ''));
begin
  insert into public.profiles (
    user_id,
    display_name,
    country_code,
    primary_federation,
    cfc_id,
    uscf_id,
    ecf_id,
    fide_id
  )
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1)),
    case when raw_country ~ '^[A-Z]{2}$' then raw_country else null end,
    case when raw_fed in ('CFC', 'USCF', 'ECF', 'FIDE') then raw_fed else null end,
    nullif(trim(new.raw_user_meta_data ->> 'cfc_id'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'uscf_id'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'ecf_id'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'fide_id'), '')
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

-- Ensure Row Level Security remains strictly enforced.
alter table public.mistakes enable row level security;
alter table public.profiles enable row level security;
