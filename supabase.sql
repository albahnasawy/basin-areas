-- ============================================================
-- جدول تجميع مساحات الأحواض — نفّذ هذا الملف مرة واحدة
-- في Supabase: Dashboard → SQL Editor → New query → لصق → Run
-- المشروع: zvwfxkniyfvzwpomhcow (مشروع Right Advisor الحالي)
-- ============================================================

create table if not exists public.basin_submissions (
  id uuid primary key default gen_random_uuid(),
  assoc_code text not null unique,
  assoc_name text not null,
  president_name text not null,
  basins jsonb not null default '[]'::jsonb,
  filled_count integer not null default 0,
  -- مفتوحة للتعديل؟ (true بعد إعادة الفتح من الأدمن، false بعد الحفظ من جديد)
  reopened boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- كل جمعية لها سجل واحد فقط؛ أحدث إدخال يحل محل الأقدم (upsert على assoc_code)
create index if not exists basin_submissions_updated_idx
  on public.basin_submissions (updated_at desc);

alter table public.basin_submissions enable row level security;

-- قراءة مفتوحة (صفحة الأدمن والتصدير) — بدون تسجيل دخول، كما طلب صاحب المشروع
drop policy if exists "basin_read" on public.basin_submissions;
create policy "basin_read" on public.basin_submissions
  for select using (true);

-- إدخال بيانات جمعية جديدة
drop policy if exists "basin_insert" on public.basin_submissions;
create policy "basin_insert" on public.basin_submissions
  for insert with check (true);

-- تحديث بيانات جمعية (إعادة الإدخال تستبدل القديم)
drop policy if exists "basin_update" on public.basin_submissions;
create policy "basin_update" on public.basin_submissions
  for update using (true) with check (true);

-- لا يوجد policy للحذف: لا أحد يستطيع حذف سجل من المتصفح
