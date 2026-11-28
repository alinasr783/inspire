import { NextResponse, type NextRequest } from "next/server";
import { getCachedAuthUser } from "@/lib/auth-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyRecordFieldUpdate } from "@/lib/unconfirmed-records-query";

export const dynamic = "force-dynamic";

/** حفظ خلية واحدة — Route Handler حتى تُحفظ التعديلات المتتالية بالتوازي بدلاً من طابور الـ Server Actions */
export async function POST(req: NextRequest) {
  // getUser: تحقق كامل من خادم Auth (نفس السلوك الأصلي) — هوية الموظف هنا تُكتب في الموظف المسؤول
  const user = await getCachedAuthUser();
  const userId = user?.id;
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { id?: unknown; field?: unknown; value?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid-body" }, { status: 400 });
  }
  const { id, field, value } = body;
  if (typeof id !== "string" || typeof field !== "string" || typeof value !== "string") {
    return NextResponse.json({ error: "invalid-body" }, { status: 400 });
  }

  try {
    const updates = await applyRecordFieldUpdate(createAdminClient(), userId, id, field, value);
    return NextResponse.json({ ok: true, updates });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "update-failed";
    return NextResponse.json({ error: msg }, { status: msg === "invalid-field" ? 400 : 500 });
  }
}
