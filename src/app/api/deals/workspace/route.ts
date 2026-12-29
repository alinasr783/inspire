import { NextResponse, type NextRequest } from "next/server";
import { getAuthUserId } from "@/lib/auth-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { getViewer, loadWorkspace } from "@/lib/deals/load";
import { parseSettings } from "@/lib/deals/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f-]{36}$/i;

/** Route Handler وليس Server Action حتى لا يوقف التنقل أو الحفظ أثناء الحساب. */
export async function POST(req: NextRequest) {
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const viewer = await getViewer(createAdminClient(), userId);
  if (!viewer) return NextResponse.json({ error: "unauthorized" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { settings?: unknown; clientId?: unknown };
  const clientId = typeof body.clientId === "string" && UUID.test(body.clientId) ? body.clientId : undefined;
  try {
    const ws = await loadWorkspace(viewer, parseSettings(body.settings), clientId);
    return NextResponse.json(ws, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[deals/workspace]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
