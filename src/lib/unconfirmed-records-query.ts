import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { UNCONFIRMED_PAGE_SIZE } from "@/lib/unconfirmed-constants";
import { hydrateRecordFromExtraData } from "@/lib/excel-parse";
import type { UnconfirmedRecord, GetRecordsOptions } from "@/lib/unconfirmed-data-actions";

type Admin = ReturnType<typeof createAdminClient>;

export const UNCONFIRMED_EDITABLE_FIELDS = [
  "owner_name", "unit_area", "building_number", "unit_number",
  "owner_phone", "owner_phone_alt", "affiliated_company",
  "last_feedback", "last_contact_date", "whatsapp_state",
  "assigned_employee", "backup_employee", "backup_feedback",
] as const;

export async function resolveFolderFileIds(admin: Admin, folderId: string): Promise<string[]> {
  const PAGE_FILES = 1000;
  const collected: string[] = [];
  for (let page = 0; page < 100; page++) {
    const { data: files, error } = await admin
      .from("unconfirmed_files")
      .select("id")
      .eq("folder_id", folderId)
      .range(page * PAGE_FILES, page * PAGE_FILES + PAGE_FILES - 1);
    if (error) throw new Error("fetch-failed");
    if (!files || files.length === 0) break;
    collected.push(...(files as { id: string }[]).map((f) => f.id));
    if (files.length < PAGE_FILES) break;
  }
  return collected;
}

function escapeLike(term: string): string {
  // محارف لها معنى في صيغة or() الخاصة بـ PostgREST أو في LIKE
  return term.replace(/[%_\\]/g, (c) => `\\${c}`).replace(/[,()]/g, " ");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyRecordFilters(query: any, options: GetRecordsOptions | undefined, fileIds: string[] | undefined, includeBackupFeedback = true): any {
  if (options?.uploadId) query = query.eq("upload_id", options.uploadId);
  if (options?.status) query = query.eq("status", options.status);
  if (options?.fileId) query = query.eq("file_id", options.fileId);
  if (fileIds) query = query.in("file_id", fileIds);
  if (options?.hasFeedback) {
    if (includeBackupFeedback) {
      query = query.or("last_feedback.ilike._%,backup_feedback.ilike._%");
    } else {
      query = query.neq("last_feedback", "").not("last_feedback", "is", null);
    }
  }
  const q = options?.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    const clauses = [
      `owner_name.ilike.${like}`,
      `owner_phone.ilike.${like}`,
      `owner_phone_alt.ilike.${like}`,
      `building_number.ilike.${like}`,
      `unit_number.ilike.${like}`,
      `unit_area.ilike.${like}`,
      `affiliated_company.ilike.${like}`,
      `last_feedback.ilike.${like}`,
      ...(includeBackupFeedback ? [`backup_feedback.ilike.${like}`] : []),
      `phone_normalized.ilike.${like}`,
      `phone_alt_normalized.ilike.${like}`,
    ];
    query = query.or(clauses.join(","));
  }
  return query;
}

/** يُبقي فقط الحقول التي تختلف فعلاً عن القيمة المخزنة — يمنع كتابات فارغة تولّد أحداث realtime بلا داعٍ */
export function effectiveUpdates(raw: UnconfirmedRecord, updates: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(updates)) {
    const cur = (raw as Record<string, unknown>)[k];
    if (k === "extra_data") {
      if (typeof cur === "string") out[k] = v;
      continue;
    }
    if (String(cur ?? "") !== String(v ?? "")) out[k] = v;
  }
  return out;
}

export type RepairItem = { id: string; updates: Record<string, unknown>; snapshot: UnconfirmedRecord };

/**
 * كتابة إصلاح مشروطة: لا تُطبَّق إلا لو ما زالت الأعمدة المُصلَحة بنفس القيم التي قرأناها.
 * الإصلاح يقرأ دفعة صفوف ثم يكتبها لاحقاً؛ لو كتب موظف فيدباك أو عدّل خلية في هذه الأثناء
 * كانت الكتابة القديمة تمسح تعديله (فيضيع الفيدباك/الموظف المسؤول).
 */
export function guardedRepairUpdate(admin: Admin, item: RepairItem) {
  let q = admin.from("unconfirmed_records").update(item.updates).eq("id", item.id);
  for (const key of Object.keys(item.updates)) {
    if (key === "extra_data") continue;
    const cur = (item.snapshot as Record<string, unknown>)[key];
    q = cur == null ? q.is(key, null) : q.eq(key, cur as string);
  }
  if (item.snapshot.updated_by == null) q = q.is("updated_by", null);
  else q = q.eq("updated_by", item.snapshot.updated_by);
  return q;
}

async function persistRepairs(admin: Admin, repairs: RepairItem[]) {
  const CONCURRENCY = 10;
  for (let i = 0; i < repairs.length; i += CONCURRENCY) {
    await Promise.allSettled(repairs.slice(i, i + CONCURRENCY).map((item) => guardedRepairUpdate(admin, item)));
  }
}

/** تنفيذ مهمة بعد إرسال الاستجابة (لا تؤخر المستخدم)، مع تنفيذ مباشر خارج سياق الطلب (اختبارات/سكربتات) */
export async function runAfterResponse(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    await task();
  }
}

export interface RecordsPage {
  rows: UnconfirmedRecord[];
  total: number | null;
}

/**
 * جلب صفحة سجلات + (اختيارياً) العدد الإجمالي في طلب واحد لقاعدة البيانات.
 * لا يكتب أي شيء قبل الرد: أي إصلاح لبيانات extra_data يُجدول بعد الاستجابة
 * ويقتصر على الحقول التي تغيّرت فعلاً.
 */
export async function fetchRecordsPage(
  admin: Admin,
  options: GetRecordsOptions | undefined,
  withCount: boolean
): Promise<RecordsPage> {
  let fileIds: string[] | undefined;
  if (options?.folderId) {
    fileIds = await resolveFolderFileIds(admin, options.folderId);
    if (fileIds.length === 0) return { rows: [], total: 0 };
  }

  const limit = Math.max(1, Math.min(options?.limit ?? UNCONFIRMED_PAGE_SIZE, 5000));
  const offset = Math.max(0, options?.offset ?? 0);

  const FETCH_CHUNK = 1000;
  const allRecords: UnconfirmedRecord[] = [];
  let total: number | null = null;
  let cursor = offset;
  const end = offset + limit;
  let useBackupFeedback = true;
  let first = true;

  while (cursor < end) {
    const chunkEnd = Math.min(cursor + FETCH_CHUNK - 1, end - 1);
    const countOpt = withCount && first ? { count: "exact" as const } : undefined;
    const build = (includeBackup: boolean) =>
      applyRecordFilters(admin.from("unconfirmed_records").select("*", countOpt), options, fileIds, includeBackup)
        .order("created_at", { ascending: true })
        .order("row_number", { ascending: true })
        .order("id", { ascending: true })
        .range(cursor, chunkEnd);

    let res = await build(useBackupFeedback);
    if (res.error && useBackupFeedback && (options?.hasFeedback || options?.q)) {
      useBackupFeedback = false;
      res = await build(false);
    }
    if (res.error) throw new Error("fetch-failed");
    if (first && withCount) total = typeof res.count === "number" ? res.count : null;
    first = false;

    const batch = (res.data ?? []) as UnconfirmedRecord[];
    allRecords.push(...batch);
    if (batch.length < chunkEnd - cursor + 1) break;
    cursor = chunkEnd + 1;
  }

  const repairs: RepairItem[] = [];
  const rows = allRecords.map((raw) => {
    const { record, dbUpdates } = hydrateRecordFromExtraData(raw);
    if (raw.id) {
      const eff = effectiveUpdates(raw, dbUpdates);
      if (Object.keys(eff).length > 0) repairs.push({ id: raw.id, updates: eff, snapshot: raw });
    }
    return record;
  });

  if (repairs.length > 0) {
    await runAfterResponse(() => persistRepairs(admin, repairs));
  }

  if (withCount && total === null) {
    total = await countRecords(admin, options, fileIds);
  }

  return { rows, total };
}

export async function countRecords(admin: Admin, options: GetRecordsOptions | undefined, fileIds?: string[]): Promise<number> {
  if (options?.folderId && !fileIds) {
    fileIds = await resolveFolderFileIds(admin, options.folderId);
    if (fileIds.length === 0) return 0;
  }
  const build = (includeBackup: boolean) =>
    applyRecordFilters(admin.from("unconfirmed_records").select("id", { count: "exact", head: true }), options, fileIds, includeBackup);
  let res = await build(true);
  if (res.error && (options?.hasFeedback || options?.q)) res = await build(false);
  if (res.error) throw new Error("fetch-failed");
  return res.count ?? 0;
}

/** تطبيق تعديل حقل واحد مع قواعد التعيين التلقائي — مشترك بين الـ server action ومسار الـ API */
export async function applyRecordFieldUpdate(admin: Admin, userId: string, recordId: string, field: string, value: string) {
  if (!(UNCONFIRMED_EDITABLE_FIELDS as readonly string[]).includes(field)) throw new Error("invalid-field");

  const updateValue = (field === "assigned_employee" || field === "backup_employee") && value === "" ? null : value;
  const updates: Record<string, unknown> = { [field]: updateValue, updated_by: userId };

  if ((field === "whatsapp_state" && value !== "") || (field === "last_feedback" && value.trim() !== "")) {
    updates.assigned_employee = userId;
  }
  if (field === "backup_feedback" && value.trim() !== "") {
    updates.backup_employee = userId;
  }
  if ((field === "last_feedback" || field === "backup_feedback") && value.trim() !== "") {
    updates.last_contact_date = new Date().toISOString().split("T")[0];
  }

  const { error } = await admin.from("unconfirmed_records").update(updates).eq("id", recordId);
  if (error) {
    console.error("updateRecordField error:", error);
    throw new Error(`update-failed: ${error.code} - ${error.message} - hint: ${error.hint || "none"}`);
  }
  return updates;
}
