import { redirect } from "next/navigation";
import { Suspense } from "react";
import { setRequestLocale } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCachedAuthUser } from "@/lib/auth-user";
import { fetchRecordsPage } from "@/lib/unconfirmed-records-query";
import { UNCONFIRMED_PAGE_SIZE } from "@/lib/unconfirmed-constants";
import { UnconfirmedDataClient } from "@/components/unconfirmed-data/unconfirmed-data-client";

export default async function UnconfirmedDataPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const sp = await searchParams;

  // نفس نتيجة getUser التي جلبها الـ layout (React cache) — بدون رحلة إضافية
  const user = await getCachedAuthUser();
  if (!user) redirect(`/${locale}/auth/login`);
  const userId = user.id;

  const admin = createAdminClient();

  const filters = {
    folderId: sp.folder || undefined,
    fileId: sp.file || undefined,
    q: sp.q || undefined,
  };

  // أول دفعة + العدد الإجمالي في استعلام واحد، والموظفين بالتوازي
  const [page, employeesRes] = await Promise.all([
    fetchRecordsPage(admin, { ...filters, limit: UNCONFIRMED_PAGE_SIZE, offset: 0 }, true),
    admin
      .from("profiles")
      .select("id, first_name, second_name")
      .eq("approval_status", "approved")
      .order("first_name", { ascending: true }),
  ]);

  const employeeList = (employeesRes.data ?? []).map((e) => ({
    id: e.id,
    name: [e.first_name, e.second_name].filter(Boolean).join(" ") || e.id,
  }));

  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" /></div>}>
      <UnconfirmedDataClient
        initialRecords={page.rows}
        initialTotalCount={page.total ?? page.rows.length}
        pageSize={UNCONFIRMED_PAGE_SIZE}
        locale={locale}
        userId={userId}
        employees={employeeList}
      />
    </Suspense>
  );
}
