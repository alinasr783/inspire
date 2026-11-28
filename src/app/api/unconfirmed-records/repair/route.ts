import { NextResponse, type NextRequest } from "next/server";
import { repairUnconfirmedRecordsFromExtraData } from "@/lib/unconfirmed-data-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** إصلاح الأعمدة القياسية من extra_data في الخلفية — خارج طابور الـ Server Actions */
export async function POST(req: NextRequest) {
  let body: { folderId?: string; fileId?: string } = {};
  try {
    body = await req.json();
  } catch {
    // جسم فارغ = فحص عام
  }
  try {
    const res = await repairUnconfirmedRecordsFromExtraData({
      folderId: typeof body.folderId === "string" && body.folderId ? body.folderId : undefined,
      fileId: typeof body.fileId === "string" && body.fileId ? body.fileId : undefined,
    });
    return NextResponse.json(res);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "repair-failed";
    return NextResponse.json({ error: msg }, { status: msg === "unauthorized" ? 401 : 500 });
  }
}
