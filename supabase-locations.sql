-- ============================================================
-- جدول مواقع الأحواض — نفّذ هذا الملف مرة واحدة
-- في Supabase: Dashboard → SQL Editor → New query → لصق → Run
-- جدول مستقل تمامًا عن basin_submissions (المساحات) — لا يلمسه ولا يؤثر عليه
-- ============================================================

create table if not exists public.basin_locations (
  id uuid primary key default gen_random_uuid(),
  assoc_code text not null unique,
  assoc_name text not null,
  president_name text not null,
  locations jsonb not null default '[]'::jsonb,
  filled_count integer not null default 0,
  reopened boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists basin_locations_updated_idx
  on public.basin_locations (updated_at desc);

alter table public.basin_locations enable row level security;

drop policy if exists "basin_loc_read" on public.basin_locations;
create policy "basin_loc_read" on public.basin_locations
  for select using (true);

drop policy if exists "basin_loc_insert" on public.basin_locations;
create policy "basin_loc_insert" on public.basin_locations
  for insert with check (true);

drop policy if exists "basin_loc_update" on public.basin_locations;
create policy "basin_loc_update" on public.basin_locations
  for update using (true) with check (true);

-- لا يوجد policy للحذف
