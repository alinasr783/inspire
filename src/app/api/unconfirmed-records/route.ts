import { NextResponse, type NextRequest } from "next/server";
import { getAuthUserId } from "@/lib/auth-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchRecordsPage } from "@/lib/unconfirmed-records-query";
import { UNCONFIRMED_PAGE_SIZE } from "@/lib/unconfirmed-constants";

export const dynamic = "force-dynamic";

/**
 * قراءة سجلات البيانات غير المؤكدة عبر Route Handler بدلاً من Server Action:
 * الـ Server Actions تُنفّذ بالتتابع من نفس المتصفح، فكان كل تحميل/فلترة ينتظر خلف
 * أي حفظ أو إصلاح جارٍ (والعكس). هنا الطلبات متوازية، والصفوف + العدد في رحلة واحدة.
 */
export async function GET(req: NextRequest) {
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const num = (v: string | null, d: number) => {
    const n = Number.parseInt(v ?? "", 10);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };

  try {
    const page = await fetchRecordsPage(
      createAdminClient(),
      {
        q: sp.get("q") || undefined,
        folderId: sp.get("folder") || undefined,
        fileId: sp.get("file") || undefined,
        hasFeedback: sp.get("feedback") === "1" || undefined,
        limit: Math.min(num(sp.get("limit"), UNCONFIRMED_PAGE_SIZE), 500),
        offset: num(sp.get("offset"), 0),
      },
      sp.get("count") === "1"
    );
    return NextResponse.json(page, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "fetch-failed" }, { status: 500 });
  }
}
