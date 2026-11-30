-- ============================================================
-- إعادة فتح إدخال جمعية + حذف إدخال — نفّذ هذا الملف مرة واحدة
-- في Supabase: Dashboard → SQL Editor → New query → لصق → Run
-- المشروع: zvwfxkniyfvzwpomhcow (مشروع Right Advisor الحالي)
-- لا يحتاج مفتاح خدمة (service_role) في Vercel إطلاقًا.
-- ============================================================

-- 1) علم "أُعيد فتحها": الجمعية المفتوحة يظهر إدخالها القديم في
--    الفورم للتعديل، والحفظ بعدها يقفلها من جديد.
alter table public.basin_submissions
  add column if not exists reopened boolean not null default false;

-- 2) دالة إعادة الفتح: ترفع العلم فقط، لا تحذف أي بيانات.
--    تُستدعى من دالة Vercel (api/admin-reopen.js) بعد التحقق من
--    كلمة سر الأدمن. الدالة لا تلمس أي جدول غير basin_submissions.
create or replace function public.reopen_association(p_assoc_code text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer := 0;
begin
  if p_assoc_code is null or p_assoc_code !~ '^[0-9A-Za-z_-]{1,32}$' then
    return 0;
  end if;
  update public.basin_submissions
     set reopened = true
   where assoc_code = p_assoc_code;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 3) دالة حذف إدخال: لتنظيف بيانات تجريبية أو إدخال خاطئ تمامًا.
--    لا توجد واجهة لها في التطبيق؛ تُستدعى فقط عند الحاجة من
--    دالة سيرفر محمية بكلمة السر، أو يدويًا من SQL Editor.
--    الدالة لا تلمس أي جدول غير basin_submissions.
create or replace function public.delete_submission(p_assoc_code text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer := 0;
begin
  if p_assoc_code is null or p_assoc_code !~ '^[0-9A-Za-z_-]{1,32}$' then
    return 0;
  end if;
  delete from public.basin_submissions
   where assoc_code = p_assoc_code;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- الصلاحيات: المفتاح العام يستطيع استدعاء الدالتين.
-- التحقق من كلمة السر يتم في دالة Vercel قبل الاستدعاء.
-- ملاحظة أمنية: الدالتان مقيدتان بجدول basin_submissions فقط،
-- ولا تستطيعان الوصول لجداول NFSA Guide أو أي جدول آخر في المشروع.
grant execute on function public.reopen_association(text) to anon, authenticated;
grant execute on function public.delete_submission(text) to anon, authenticated;
