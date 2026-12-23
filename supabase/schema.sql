-- ============================================================================
-- Take Away 191 — Staff Schedule Schema (`tahour`) for Supabase / PostgreSQL
-- Applied to project: uxhqrfvzkugdyeeahlnb
-- Note: Expose `tahour` in Supabase Dashboard -> Project Settings -> Data API
--       -> Exposed schemas so the web app can query/update it via Supabase JS.
-- ============================================================================

create schema if not exists tahour;

-- 1. Authorized Take Away 191 users (isolates access from other apps sharing this Supabase project)
create table if not exists tahour.authorized_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  role text not null default 'manager' check (role in ('owner', 'manager', 'staff')),
  created_at timestamptz not null default now()
);

-- 2. Roster Settings
create table if not exists tahour.roster_settings (
  id text primary key default 'default',
  shop_name text not null default 'Take Away 191',
  shop_subtitle text not null default 'Dorfstrasse 191 · 3818 Grindelwald',
  lang text not null default 'de' check (lang in ('en', 'it', 'de')),
  hours_mode text not null default 'direct' check (hours_mode in ('direct', 'deduct')),
  break_threshold_hours numeric not null default 6,
  break_deduction_minutes integer not null default 30,
  show_coverage boolean not null default true,
  show_summary_row boolean not null default true,
  show_print_totals boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 3. Staff Members
create table if not exists tahour.staff_members (
  id text primary key,
  name text not null,
  role text not null default '',
  target_hours numeric not null default 0,
  color text not null default '#1F4E3D',
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 4. Shift Presets
create table if not exists tahour.shift_presets (
  id text primary key,
  label text not null,
  blocks jsonb not null default '[]'::jsonb,
  category text not null default 'morning' check (category in ('morning', 'midday', 'evening', 'split')),
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 5. Schedule Entries
create table if not exists tahour.schedule_entries (
  id bigserial primary key,
  month_key text not null,
  day integer not null check (day >= 1 and day <= 31),
  staff_id text not null references tahour.staff_members(id) on delete cascade,
  entry_type text not null check (entry_type in ('shift', 'off', 'vacation', 'sick')),
  blocks jsonb not null default '[]'::jsonb,
  category text,
  note text not null default '',
  manual_hours numeric,
  updated_at timestamptz not null default now(),
  unique (month_key, day, staff_id)
);

create index if not exists idx_tahour_schedule_entries_month
  on tahour.schedule_entries (month_key);

create index if not exists idx_tahour_schedule_entries_staff
  on tahour.schedule_entries (staff_id);

-- Schema & table grants (authenticated + service_role only; no anon access)
grant usage on schema tahour to authenticated, service_role;
grant select, insert, update, delete on all tables in schema tahour to authenticated, service_role;
grant usage, select on all sequences in schema tahour to authenticated, service_role;

alter default privileges for role postgres in schema tahour
  grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges for role postgres in schema tahour
  grant usage, select on sequences to authenticated, service_role;

-- Row Level Security: everyone in authorized_users can read,
-- only 'owner' and 'manager' can write.
alter table tahour.authorized_users enable row level security;
alter table tahour.roster_settings enable row level security;
alter table tahour.staff_members enable row level security;
alter table tahour.shift_presets enable row level security;
alter table tahour.schedule_entries enable row level security;

create policy "tahour_auth_users_select_own"
  on tahour.authorized_users for select to authenticated
  using (user_id = (select auth.uid()));

create policy "tahour_settings_select" on tahour.roster_settings for select to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid())));
create policy "tahour_settings_insert" on tahour.roster_settings for insert to authenticated
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_settings_update" on tahour.roster_settings for update to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_settings_delete" on tahour.roster_settings for delete to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

create policy "tahour_staff_select" on tahour.staff_members for select to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid())));
create policy "tahour_staff_insert" on tahour.staff_members for insert to authenticated
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_staff_update" on tahour.staff_members for update to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_staff_delete" on tahour.staff_members for delete to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

create policy "tahour_presets_select" on tahour.shift_presets for select to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid())));
create policy "tahour_presets_insert" on tahour.shift_presets for insert to authenticated
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_presets_update" on tahour.shift_presets for update to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_presets_delete" on tahour.shift_presets for delete to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

create policy "tahour_entries_select" on tahour.schedule_entries for select to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid())));
create policy "tahour_entries_insert" on tahour.schedule_entries for insert to authenticated
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_entries_update" on tahour.schedule_entries for update to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')))
  with check (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));
create policy "tahour_entries_delete" on tahour.schedule_entries for delete to authenticated
  using (exists (select 1 from tahour.authorized_users au where au.user_id = (select auth.uid()) and au.role in ('owner', 'manager')));

-- Expose `tahour` alongside `public` and `graphql_public` in PostgREST
alter role authenticator set pgrst.db_schemas = 'public, graphql_public, tahour';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
