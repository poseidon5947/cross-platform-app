-- Crew correct their own daily log.
--
-- Tara's decision, 27 November 2026: "let crew edit their own logs, leave
-- delete with Managers". Delete is untouched by this migration - it stays on
-- "manager deletes daily logs" (is_manager()) exactly as it was.
--
-- Until now "manager updates daily logs" was the only UPDATE policy, so an
-- edit from anyone below manager was refused by the database. The app hid the
-- button, which is why the crew reported "I can't edit logs" rather than
-- seeing an error.
--
-- Permissive policies are OR-ed, so adding this one leaves the manager policy
-- doing its job and simply widens who else may update.

drop policy if exists "crew updates own daily logs" on public.daily_logs;
create policy "crew updates own daily logs" on public.daily_logs
  for update to authenticated
  using (submitted_by_user_id = auth.uid())
  with check (submitted_by_user_id = auth.uid());

-- The edit form shows date, job and service as read-only, because
-- transactions carry no foreign key back to daily_logs - materialsUsedOnLog
-- matches them on job + service + calendar day. Moving any of the three
-- silently detaches a log from the materials booked against it, and the CFO
-- reconciles from those. A policy cannot compare the old row with the new
-- one, so the columns are pinned here instead, the same way
-- guard_profile_privileges pins role and pay.
--
-- This makes the database enforce what the form already shows, so the rule
-- holds against the REST API too, not just against our own screen.

create or replace function public.guard_daily_log_edits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- auth.uid() is null for the service role, which is how the award-points
  -- edge function and the backfill scripts reach this table.
  if auth.uid() is null then
    return new;
  end if;

  if is_manager() then
    return new;
  end if;

  new.date                 := old.date;
  new.site_id              := old.site_id;
  new.service_id           := old.service_id;
  new.submitted_by_user_id := old.submitted_by_user_id;
  new.created_at           := old.created_at;

  return new;
end;
$$;

drop trigger if exists guard_daily_log_edits on public.daily_logs;

create trigger guard_daily_log_edits
  before update on public.daily_logs
  for each row
  execute function public.guard_daily_log_edits();
