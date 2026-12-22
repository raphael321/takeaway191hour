-- ============================================================================
-- Take Away 191 — Staff Schedule Schema (Supabase / PostgreSQL)
-- Run this script once in Supabase Dashboard -> SQL Editor
-- ============================================================================

-- 1. Roster Settings (single row 'default')
create table if not exists public.roster_settings (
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

-- 2. Staff Members
create table if not exists public.staff_members (
  id text primary key,
  name text not null,
  role text not null default '',
  target_hours numeric not null default 0,
  color text not null default '#1F4E3D',
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 3. Quick Shift Presets
create table if not exists public.shift_presets (
  id text primary key,
  label text not null,
  blocks jsonb not null default '[]'::jsonb,
  category text not null default 'morning' check (category in ('morning', 'midday', 'evening', 'split')),
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 4. Schedule Entries (one row per employee per day)
create table if not exists public.schedule_entries (
  id bigserial primary key,
  month_key text not null, -- e.g. '2026-12'
  day integer not null check (day >= 1 and day <= 31),
  staff_id text not null references public.staff_members(id) on delete cascade,
  entry_type text not null check (entry_type in ('shift', 'off', 'vacation', 'sick')),
  blocks jsonb not null default '[]'::jsonb,
  category text,
  note text not null default '',
  manual_hours numeric,
  updated_at timestamptz not null default now(),
  unique (month_key, day, staff_id)
);

create index if not exists idx_schedule_entries_month
  on public.schedule_entries (month_key);

create index if not exists idx_schedule_entries_staff
  on public.schedule_entries (staff_id);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) — Enabled by default on all public tables
-- ============================================================================
alter table public.roster_settings enable row level security;
alter table public.staff_members enable row level security;
alter table public.shift_presets enable row level security;
alter table public.schedule_entries enable row level security;

-- OPTION A (RECOMMENDED): Authenticated team accounts only
-- Create 1 or more users in Supabase -> Authentication -> Users, then sign in
-- inside the app's Cloud / Supabase panel.
drop policy if exists "auth_select_roster_settings" on public.roster_settings;
drop policy if exists "auth_insert_roster_settings" on public.roster_settings;
drop policy if exists "auth_update_roster_settings" on public.roster_settings;
drop policy if exists "auth_delete_roster_settings" on public.roster_settings;

create policy "auth_select_roster_settings" on public.roster_settings for select to authenticated using (true);
create policy "auth_insert_roster_settings" on public.roster_settings for insert to authenticated with check (true);
create policy "auth_update_roster_settings" on public.roster_settings for update to authenticated using (true) with check (true);
create policy "auth_delete_roster_settings" on public.roster_settings for delete to authenticated using (true);

drop policy if exists "auth_select_staff_members" on public.staff_members;
drop policy if exists "auth_insert_staff_members" on public.staff_members;
drop policy if exists "auth_update_staff_members" on public.staff_members;
drop policy if exists "auth_delete_staff_members" on public.staff_members;

create policy "auth_select_staff_members" on public.staff_members for select to authenticated using (true);
create policy "auth_insert_staff_members" on public.staff_members for insert to authenticated with check (true);
create policy "auth_update_staff_members" on public.staff_members for update to authenticated using (true) with check (true);
create policy "auth_delete_staff_members" on public.staff_members for delete to authenticated using (true);

drop policy if exists "auth_select_shift_presets" on public.shift_presets;
drop policy if exists "auth_insert_shift_presets" on public.shift_presets;
drop policy if exists "auth_update_shift_presets" on public.shift_presets;
drop policy if exists "auth_delete_shift_presets" on public.shift_presets;

create policy "auth_select_shift_presets" on public.shift_presets for select to authenticated using (true);
create policy "auth_insert_shift_presets" on public.shift_presets for insert to authenticated with check (true);
create policy "auth_update_shift_presets" on public.shift_presets for update to authenticated using (true) with check (true);
create policy "auth_delete_shift_presets" on public.shift_presets for delete to authenticated using (true);

drop policy if exists "auth_select_schedule_entries" on public.schedule_entries;
drop policy if exists "auth_insert_schedule_entries" on public.schedule_entries;
drop policy if exists "auth_update_schedule_entries" on public.schedule_entries;
drop policy if exists "auth_delete_schedule_entries" on public.schedule_entries;

create policy "auth_select_schedule_entries" on public.schedule_entries for select to authenticated using (true);
create policy "auth_insert_schedule_entries" on public.schedule_entries for insert to authenticated with check (true);
create policy "auth_update_schedule_entries" on public.schedule_entries for update to authenticated using (true) with check (true);
create policy "auth_delete_schedule_entries" on public.schedule_entries for delete to authenticated using (true);

-- ============================================================================
-- INITIAL SEED DATA — Take Away 191 Settings, 7 Staff Members & 7 Shift Presets
-- Safe to re-run: uses ON CONFLICT DO NOTHING so existing edits are preserved.
-- ============================================================================
insert into public.roster_settings (
  id, shop_name, shop_subtitle, lang, hours_mode,
  break_threshold_hours, break_deduction_minutes,
  show_coverage, show_summary_row, show_print_totals
) values (
  'default', 'Take Away 191', 'Dorfstrasse 191 · 3818 Grindelwald', 'de', 'direct',
  6, 30, true, true, true
) on conflict (id) do nothing;

insert into public.staff_members (id, name, role, target_hours, color, sort_order) values
  ('emp_alessandro', 'Alessandro', 'Pizza / Closing',  0, '#B8332A', 0),
  ('emp_vincenzo',   'Vincenzo',   'Pizza / Kitchen',  0, '#1F4E3D', 1),
  ('emp_patryk',     'Patryk',     'Kitchen / Prep',   0, '#2D4073', 2),
  ('emp_anna',       'Anna',       'Morning / Prep',   0, '#9A5B13', 3),
  ('emp_raphael',    'Raphael',    'All-rounder',      0, '#1E5B6B', 4),
  ('emp_vito',       'Vito',       'Midday / Service', 0, '#6E3B6E', 5),
  ('emp_estephania', 'Estephania', 'Day / Counter',    0, '#3E6B48', 6)
on conflict (id) do nothing;

insert into public.shift_presets (id, label, blocks, category, sort_order) values
  ('p_8_14',  '8-14',         '[["08:00","14:00"]]'::jsonb,                     'morning', 0),
  ('p_8_17',  '8-17',         '[["08:00","17:00"]]'::jsonb,                     'morning', 1),
  ('p_8_13',  '8-13',         '[["08:00","13:00"]]'::jsonb,                     'morning', 2),
  ('p_11_20', '11-20',        '[["11:00","20:00"]]'::jsonb,                     'midday',  3),
  ('p_13_22', '13-22',        '[["13:00","22:00"]]'::jsonb,                     'evening', 4),
  ('p_17_22', '17-22',        '[["17:00","22:00"]]'::jsonb,                     'evening', 5),
  ('p_split', '8-13 / 17-22', '[["08:00","13:00"],["17:00","22:00"]]'::jsonb,   'split',   6)
on conflict (id) do nothing;

-- ============================================================================
-- OPTION B (ONLY if you do NOT want login for an internal local-only tablet):
-- Uncomment the lines below ONLY if you understand anyone with the link and
-- publishable key can read/write the schedule.
-- ============================================================================
-- create policy "anon_all_roster_settings"  on public.roster_settings  for all to anon using (true) with check (true);
-- create policy "anon_all_staff_members"    on public.staff_members    for all to anon using (true) with check (true);
-- create policy "anon_all_shift_presets"    on public.shift_presets    for all to anon using (true) with check (true);
-- create policy "anon_all_schedule_entries" on public.schedule_entries for all to anon using (true) with check (true);
