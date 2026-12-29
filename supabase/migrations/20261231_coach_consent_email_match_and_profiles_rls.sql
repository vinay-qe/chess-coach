-- Vyuham Chess — Coach Consent Email Matching & Consented Profile Select RLS
-- Idempotent migration: safe to re-run in Supabase SQL Editor.

-- ---------------------------------------------------------------------------
-- 1. Backfill coach_user_id on existing consents matched by email
-- ---------------------------------------------------------------------------
update public.coach_student_consents c
set coach_user_id = u.id
from auth.users u
where c.coach_user_id is null
  and lower(c.coach_email) = lower(u.email);

-- ---------------------------------------------------------------------------
-- 2. Allow has_active_coach_consent() to match either coach_user_id OR
--    (when coach_user_id is null) lower(coach_email) = lower(coach auth email)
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
    left join auth.users u on u.id = p_coach_id
    where c.student_user_id = p_student_id
      and c.status = 'active'
      and (not p_require_full or c.scope = 'full')
      and (
        c.coach_user_id = p_coach_id
        or (
          c.coach_user_id is null
          and u.email is not null
          and lower(c.coach_email) = lower(u.email)
        )
      )
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Allow Coaches to read basic profile metadata ONLY for active consented students
-- ---------------------------------------------------------------------------
drop policy if exists profiles_coach_select_consented on public.profiles;
create policy profiles_coach_select_consented
  on public.profiles for select to authenticated
  using (public.has_active_coach_consent(auth.uid(), user_id, false));
