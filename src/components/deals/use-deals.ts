"use client";

import { useCallback, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/query-keys";
import { DEFAULT_SETTINGS, parseSettings } from "@/lib/deals/settings";
import type { DealSettings, DealsWorkspace } from "@/lib/deals/types";

/** قيمة محفوظة على الجهاز. الصفحة تُحمَّل client-only فلا يوجد hydration mismatch. */
function useStored<V>(key: string, parse: (raw: unknown) => V): [V, (v: V) => void] {
  const [value, setValue] = useState<V>(() => {
    try {
      const raw = localStorage.getItem(key);
      return parse(raw ? JSON.parse(raw) : undefined);
    } catch {
      return parse(undefined);
    }
  });
  const set = useCallback((v: V) => {
    setValue(v);
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      // التخزين ممتلئ أو ممنوع — تظل القيمة لهذه الجلسة
    }
  }, [key]);
  return [value, set];
}

export const useDealSettings = () =>
  useStored<DealSettings>("deals-settings-v1", (r) => (r ? parseSettings(r) : DEFAULT_SETTINGS));

export const useDismissedAlerts = () =>
  useStored<string[]>("deals-dismissed-v1", (r) => (Array.isArray(r) ? r.filter((x): x is string => typeof x === "string").slice(-500) : []));

export function useDealsWorkspace(settings: DealSettings, clientId?: string) {
  return useQuery({
    queryKey: [...queryKeys.deals.all, "workspace", clientId ?? "all", settings],
    queryFn: async ({ signal }): Promise<DealsWorkspace> => {
      const res = await fetch("/api/deals/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings, clientId }),
        signal,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw new Error(body?.error ?? `http_${res.status}`);
      return body as DealsWorkspace;
    },
    placeholderData: keepPreviousData,
    staleTime: 2 * 60 * 1000,
    refetchOnMount: true,
  });
}
