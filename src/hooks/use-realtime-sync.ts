"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import { createRealtimeClient } from "@/lib/supabase/realtime";
import type { RealtimePostgresChangesPayload, RealtimeChannel } from "@supabase/supabase-js";

/** مدة تجميع أحداث الـ realtime قبل تطبيقها دفعة واحدة (بدلاً من re-render لكل حدث) */
const FLUSH_MS = 120;

let channelSeq = 0;

export function useRealtimeSync<T extends Record<string, unknown>>(
  table: string,
  options?: {
    filter?: string;
    event?: "INSERT" | "UPDATE" | "DELETE" | "*";
    schema?: string;
    /**
     * عند true لا تُضاف الصفوف الجديدة (INSERT) للقائمة المحمّلة — مفيد للقوائم المقسّمة صفحات
     * حيث الإدراج الجماعي (رفع ملف بآلاف الصفوف) كان يغرق الواجهة بآلاف الأحداث.
     * يتم إبلاغ onInsert بعدد الصفوف الجديدة بدلاً من ذلك.
     */
    ignoreInserts?: boolean;
    onInsert?: (count: number) => void;
  }
) {
  const [data, setData] = useState<T[]>([]);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const dataRef = useRef<T[]>([]);
  const ignoreInsertsRef = useRef(!!options?.ignoreInserts);
  const onInsertRef = useRef(options?.onInsert);
  useEffect(() => {
    ignoreInsertsRef.current = !!options?.ignoreInserts;
    onInsertRef.current = options?.onInsert;
  });

  useEffect(() => {
    const supabase = createRealtimeClient();
    const schema = options?.schema ?? "public";
    const event = options?.event ?? "*";

    // اسم فريد لكل استخدام: supabase-js يعيد نفس القناة لنفس الاسم، فكان حذف قناة
    // من مكوّن يقطع التحديثات عن مكوّن آخر يستخدم نفس الجدول
    const channel = supabase.channel(`realtime:${schema}:${table}:${++channelSeq}`);
    channelRef.current = channel;

    let queue: RealtimePostgresChangesPayload<T>[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      const events = queue;
      queue = [];
      if (events.length === 0) return;

      let list = dataRef.current;
      let changed = false;
      let inserted = 0;
      // فهرس للبحث السريع بدلاً من map على القائمة كاملة لكل حدث
      let index: Map<string, number> | null = null;
      const getIndex = () => {
        if (!index) {
          index = new Map();
          list.forEach((item, i) => index!.set(String((item as Record<string, unknown>).id), i));
        }
        return index;
      };

      for (const payload of events) {
        const eventType = payload.eventType;
        if (eventType === "INSERT" && payload.new && "id" in payload.new) {
          if (ignoreInsertsRef.current) { inserted++; continue; }
          const id = String(payload.new.id);
          if (getIndex().has(id)) continue;
          list = [{ ...payload.new } as T, ...list];
          index = null;
          changed = true;
        } else if (eventType === "UPDATE" && payload.new && "id" in payload.new) {
          const id = String(payload.new.id);
          const i = getIndex().get(id);
          if (i === undefined) continue; // صف غير محمّل — تجاهل بدون re-render
          if (list === dataRef.current) list = list.slice();
          list[i] = { ...list[i], ...payload.new } as T;
          changed = true;
        } else if (eventType === "DELETE" && payload.old && "id" in payload.old) {
          const id = String(payload.old.id);
          if (!getIndex().has(id)) continue;
          list = list.filter((item) => String((item as Record<string, unknown>).id) !== id);
          index = null;
          changed = true;
        }
      }

      if (inserted > 0) onInsertRef.current?.(inserted);
      if (!changed) return;
      dataRef.current = list;
      setData(list);
    };

    channel.on(
      "postgres_changes" as never,
      {
        event,
        schema,
        table,
        ...(options?.filter ? { filter: options.filter } : {}),
      },
      (payload: RealtimePostgresChangesPayload<T>) => {
        queue.push(payload);
        if (!timer) timer = setTimeout(flush, FLUSH_MS);
      }
    );

    channel.subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      queue = [];
      supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [table, options?.filter, options?.event, options?.schema]);

  const setInitialData = useCallback((initial: T[]) => {
    dataRef.current = initial;
    setData(initial);
  }, []);

  /** تطبيق تعديل محلي مؤكد على صف (مثلاً بعد نجاح الحفظ) حتى لا يرتد العرض للقيمة القديمة */
  const patchItem = useCallback((id: string, updates: Partial<T>) => {
    const list = dataRef.current;
    const i = list.findIndex((item) => String((item as Record<string, unknown>).id) === id);
    if (i < 0) return;
    const next = list.slice();
    next[i] = { ...next[i], ...updates };
    dataRef.current = next;
    setData(next);
  }, []);

  /** حذف صفوف محلياً (بعد حذف ناجح) */
  const removeItems = useCallback((ids: string[]) => {
    const set = new Set(ids);
    const next = dataRef.current.filter((item) => !set.has(String((item as Record<string, unknown>).id)));
    if (next.length === dataRef.current.length) return;
    dataRef.current = next;
    setData(next);
  }, []);

  return { data, setInitialData, patchItem, removeItems };
}
