-- فهارس أداء صفحة البيانات غير المؤكدة
-- شغّل هذا الملف مرة واحدة في Supabase SQL Editor.
-- CONCURRENTLY حتى لا تُقفل الجداول أثناء إنشاء الفهارس (لا تشغّله داخل transaction).

-- ترتيب الصفحات (infinite scroll): ORDER BY created_at, row_number, id + LIMIT/OFFSET
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_records_order
  ON public.unconfirmed_records (created_at, row_number, id);

-- فلتر الملف + نفس الترتيب
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_records_file_order
  ON public.unconfirmed_records (file_id, created_at, row_number, id);

-- جلب ملفات الفولدر عند فلترة الفولدر
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_files_folder
  ON public.unconfirmed_files (folder_id);

-- فهارس المفاتيح الأجنبية (تسرّع الحذف والربط)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_records_assigned_employee
  ON public.unconfirmed_records (assigned_employee);

-- البحث النصي (ILIKE '%...%') على الأعمدة الأكثر استخداماً
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_records_owner_name_trgm
  ON public.unconfirmed_records USING gin (owner_name gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_records_phone_trgm
  ON public.unconfirmed_records USING gin (owner_phone gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_unconfirmed_records_phone_norm_trgm
  ON public.unconfirmed_records USING gin (phone_normalized gin_trgm_ops);

ANALYZE public.unconfirmed_records;
ANALYZE public.unconfirmed_files;
