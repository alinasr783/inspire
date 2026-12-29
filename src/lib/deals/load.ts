import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildWorkspace } from "./workspace";
import { FACTORS, type DealSettings, type DealsWorkspace, type Factor, type RawClient, type RawUnit, type SavedDeal } from "./types";

type Admin = ReturnType<typeof createAdminClient>;
export type Viewer = { id: string; isAdmin: boolean };

export async function getViewer(admin: Admin, userId: string): Promise<Viewer | null> {
  const { data } = await admin.from("profiles").select("role, approval_status").eq("id", userId).single();
  if (!data || (data.approval_status !== "approved" && data.role !== "admin")) return null;
  return { id: userId, isAdmin: data.role === "admin" };
}

export const clientScope = (userId: string) =>
  `created_by.eq.${userId},assigned_employee.eq.${userId},backup_employee.eq.${userId}`;

const PAGE = 1000;

/** Supabase يرجّع 1000 صف كحد أقصى للطلب — نقرأ كل الصفحات بترتيب ثابت */
async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  label: string,
  optional = false
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) {
      console.error(`[deals] ${label}:`, error.message);
      if (optional) return out;
      throw new Error(`load_failed:${label}`);
    }
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

type DealDbRow = {
  id: string; client_id: string; property_id: string; final_score: number | string; recommendation_status: SavedDeal["status"];
  ai_analysis: Record<string, unknown> | null; created_at: string;
};

export function toSavedDeal(r: DealDbRow, now: number): SavedDeal {
  const a = r.ai_analysis ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  let factors: SavedDeal["factors"] = null;
  if (a.factors && typeof a.factors === "object") {
    const src = a.factors as Record<string, unknown>;
    factors = {};
    for (const f of FACTORS) factors[f as Factor] = typeof src[f] === "number" ? (src[f] as number) : null;
  }
  return {
    id: r.id,
    clientId: r.client_id,
    unitId: r.property_id,
    status: r.recommendation_status,
    score: Number(r.final_score) || 0,
    factors,
    priceAtSave: typeof a.priceAtSave === "number" ? a.priceAtSave : null,
    note: str(a.note),
    rejectReason: str(a.rejectReason),
    reasoning: str(a.reasoning),
    // آخر تغيير حالة أهم من تاريخ الإنشاء (لتنبيه "موافق عليها بدون معاينة")
    createdDays: Math.max(0, (now - new Date(str(a.statusAt) || r.created_at).getTime()) / 86_400_000),
  };
}

const labelsOf = (rows: { key: string; label_ar: string; label_en: string }[]) =>
  new Map(rows.map((c) => [c.key, `${c.label_ar} ${c.label_en}`]));

export async function loadWorkspace(viewer: Viewer, settings: DealSettings, clientId?: string): Promise<DealsWorkspace> {
  const admin = createAdminClient();
  const now = Date.now();

  const clientsQ = fetchAll<RawClient>((from, to) => {
    let q = admin.from("clients").select("*").order("id").range(from, to);
    if (!viewer.isAdmin) q = q.or(clientScope(viewer.id));
    if (clientId) q = q.eq("id", clientId);
    return q;
  }, "clients");
  const similarity = (table: string, a: string, b: string) =>
    fetchAll<Record<string, string | number>>((f, t) => admin.from(table).select(`${a}, ${b}, similarity`).order(a).order(b).range(f, t), table, true)
      .then((rows) => rows.map((r) => ({ a: String(r[a]), b: String(r[b]), similarity: Number(r.similarity) })));

  const [clients, units, clientCols, unitCols, typeRows, locationRows, dealRows, visitRows, closedRows, profiles] = await Promise.all([
    clientsQ,
    fetchAll<RawUnit>((f, t) => admin.from("units").select("*").order("id").range(f, t), "units"),
    fetchAll<{ key: string; label_ar: string; label_en: string }>((f, t) => admin.from("client_column_config").select("key, label_ar, label_en").order("key").range(f, t), "client_columns", true),
    fetchAll<{ key: string; label_ar: string; label_en: string }>((f, t) => admin.from("unit_column_config").select("key, label_ar, label_en").order("key").range(f, t), "unit_columns", true),
    similarity("unit_type_similarity", "type_a", "type_b"),
    similarity("location_similarity", "area_a", "area_b"),
    fetchAll<DealDbRow>((f, t) => {
      const q = admin.from("generated_deals").select("id, client_id, property_id, final_score, recommendation_status, ai_analysis, created_at").order("id").range(f, t);
      return clientId ? q.eq("client_id", clientId) : q;
    }, "generated_deals"),
    fetchAll<{ client_id: string | null; unit_id: string | null; status: string; visit_date: string }>((f, t) => admin.from("visits").select("client_id, unit_id, status, visit_date").order("visit_date").order("id").range(f, t), "visits", true),
    fetchAll<{ buyer_client_id: string | null; seller_unit_id: string | null }>((f, t) => admin.from("deals").select("buyer_client_id, seller_unit_id").order("id").range(f, t), "deals", true),
    fetchAll<{ id: string; first_name: string | null; second_name: string | null }>((f, t) => admin.from("profiles").select("id, first_name, second_name").order("id").range(f, t), "profiles", true),
  ]);

  const visible = new Set(clients.map((c) => c.id));
  return buildWorkspace({
    clients, units, typeRows, locationRows,
    clientLabels: labelsOf(clientCols),
    unitLabels: labelsOf(unitCols),
    // الموظف يشوف صفقات عملائه فقط
    saved: dealRows.filter((d) => visible.has(d.client_id)).map((d) => toSavedDeal(d, now)),
    visits: visitRows
      .filter((v) => v.client_id && v.unit_id && visible.has(v.client_id))
      .map((v) => ({ clientId: v.client_id!, unitId: v.unit_id!, status: v.status, daysAgo: (now - new Date(v.visit_date).getTime()) / 86_400_000 })),
    closed: closedRows.map((d) => ({ clientId: d.buyer_client_id, unitId: d.seller_unit_id })),
    employees: Object.fromEntries(profiles.map((p) => [p.id, [p.first_name, p.second_name].filter(Boolean).join(" ") || "—"])),
    isAdmin: viewer.isAdmin,
    settings,
    now,
  });
}
