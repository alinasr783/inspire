import type { UnconfirmedRecord } from "@/lib/unconfirmed-data-actions";

export interface RecordsQuery {
  q?: string;
  folderId?: string;
  fileId?: string;
  hasFeedback?: boolean;
  limit: number;
  offset: number;
  withCount?: boolean;
}

export async function fetchUnconfirmedRecords(query: RecordsQuery, signal?: AbortSignal): Promise<{ rows: UnconfirmedRecord[]; total: number | null }> {
  const sp = new URLSearchParams();
  if (query.q) sp.set("q", query.q);
  if (query.folderId) sp.set("folder", query.folderId);
  if (query.fileId) sp.set("file", query.fileId);
  if (query.hasFeedback) sp.set("feedback", "1");
  sp.set("limit", String(query.limit));
  sp.set("offset", String(query.offset));
  if (query.withCount) sp.set("count", "1");
  const res = await fetch(`/api/unconfirmed-records?${sp.toString()}`, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`fetch-failed:${res.status}`);
  return res.json();
}

/** يرجع الحقول التي كتبها السيرفر فعلاً (بما فيها الموظف المسؤول وتاريخ التواصل) */
export async function saveUnconfirmedField(id: string, field: string, value: string): Promise<Record<string, unknown>> {
  const res = await fetch("/api/unconfirmed-records/field", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, field, value }),
    keepalive: true,
  });
  if (!res.ok) {
    let msg = `update-failed:${res.status}`;
    try { msg = (await res.json()).error ?? msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  try {
    const data = await res.json();
    return (data?.updates ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const REPAIR_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/** يشغّل إصلاح extra_data في الخلفية مرة واحدة كل 6 ساعات لكل نطاق (عام/فولدر/ملف) لكل متصفح */
export function scheduleBackgroundRepair(scope: { folderId?: string; fileId?: string }) {
  const key = `inspire:unconfirmed-repair:${scope.folderId ?? ""}:${scope.fileId ?? ""}`;
  try {
    const last = Number(localStorage.getItem(key) ?? 0);
    if (Date.now() - last < REPAIR_COOLDOWN_MS) return;
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // التخزين غير متاح — نكمل مرة واحدة فقط لهذه الجلسة
  }
  const run = () => {
    void fetch("/api/unconfirmed-records/repair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(scope),
    }).catch(() => {});
  };
  // بعد أن يهدأ المتصفح حتى لا ينافس التحميل الأول
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 5000 });
  else setTimeout(run, 2000);
}
