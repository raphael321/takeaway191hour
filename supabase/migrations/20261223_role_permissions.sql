-- Take Away 191: only 'owner' and 'manager' may change the schedule.
-- 'staff' accounts can still read it. No data is changed or deleted.
-- To undo: run supabase/migrations/20261223_role_permissions_undo.sql
begin;

alter policy "tahour_settings_insert" on tahour.roster_settings
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_settings_update" on tahour.roster_settings
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_settings_delete" on tahour.roster_settings
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

alter policy "tahour_staff_insert" on tahour.staff_members
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_staff_update" on tahour.staff_members
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_staff_delete" on tahour.staff_members
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

alter policy "tahour_presets_insert" on tahour.shift_presets
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_presets_update" on tahour.shift_presets
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_presets_delete" on tahour.shift_presets
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

alter policy "tahour_entries_insert" on tahour.schedule_entries
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_entries_update" on tahour.schedule_entries
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
alter policy "tahour_entries_delete" on tahour.schedule_entries
  using (exists (select 1 from tahour.authorized_users au
    where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

commit;
