-- Everyone signs in with a password nine other people also know.
--
-- Tara, 1 December 2026: "On next login can you ask each crew member to reset
-- their password so everything is tracked properly? They are using it daily
-- so proper tracking is essential."
--
-- Verified on 30 November by signing in to three different crew accounts
-- (jdares, bwagner, telim) with the same `waterproof_it`. The three admin
-- accounts share `waterproof_admin` the same way. So every record the apps
-- keep - who filed a daily log, who earned the 5 points, who edited their own
-- entry, who deleted something - names an ACCOUNT, not a person. "Crew edit
-- their own logs", shipped 27 November, is not really a control while the
-- password is common property.
--
-- This flags each account so the app asks for a new password at the next sign
-- in, before it shows anything else.

alter table public.profiles
  add column if not exists must_change_password boolean not null default false;

-- Everyone who signs in with one of the two shared passwords. The two cfo
-- accounts are left alone: they are outside finance and their credentials did
-- not come from the shared sheet, so forcing them through a reset they were
-- not warned about would just lock them out of a month end.
update public.profiles
   set must_change_password = true
 where role in ('admin', 'manager', 'crew');

-- Who may clear the flag.
--
-- The obvious tightening here would be to insist that auth.users.updated_at
-- moved in the last few minutes, proving a password really was changed before
-- the prompt is ticked off. It is deliberately NOT done that way.
--
-- If that assumption about updated_at is wrong in any way - and it cannot be
-- tested from here without changing a real person's password - every single
-- account is stuck in a sign-in loop with no way out, on a tool fifteen people
-- use to do their jobs. A prompt somebody could skip through the REST API is a
-- far smaller problem than a company-wide lockout, and the people this is
-- aimed at are not attacking it; they are being asked to pick a password.
--
-- So: you may clear your own, and only your own. Admins may set it either way,
-- which is how a new starter gets flagged and how someone stuck gets released.

create or replace function public.guard_password_reset_flag()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.must_change_password is not distinct from old.must_change_password then
    return new;
  end if;

  -- The service role (seed scripts, admin tooling) and admins may set it.
  if auth.uid() is null or is_admin() then
    return new;
  end if;

  -- Anyone else may only clear their own.
  if new.must_change_password = false and new.id = auth.uid() then
    return new;
  end if;

  new.must_change_password := old.must_change_password;
  return new;
end;
$$;

drop trigger if exists guard_password_reset_flag on public.profiles;

create trigger guard_password_reset_flag
  before update on public.profiles
  for each row
  execute function public.guard_password_reset_flag();
