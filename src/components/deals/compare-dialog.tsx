"use client";

import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FACTORS, type ClientProfile, type Match, type UnitProfile } from "@/lib/deals/types";
import { cn } from "@/lib/utils";
import { fmt, unitName } from "./helpers";

type Row = { label: string; values: (number | null)[]; best?: "max" | "min"; suffix?: string };

export function CompareDialog({ matches, clients, units, onClose }: {
  matches: Match[]; clients: Map<string, ClientProfile>; units: Record<string, UnitProfile>; onClose: () => void;
}) {
  const t = useTranslations("Deals");
  const us = matches.map((m) => units[m.unitId]);
  const rows: Row[] = [
    { label: t("match.score"), values: matches.map((m) => m.score), best: "max", suffix: "%" },
    { label: t("match.likelihood"), values: matches.map((m) => m.likelihood), best: "max", suffix: "%" },
    { label: t("match.expected"), values: matches.map((m) => m.expected), best: "max" },
    { label: t("match.price"), values: us.map((u) => u?.price ?? null), best: "min" },
    { label: t("match.cash"), values: us.map((u) => u?.cash || null), best: "min" },
    { label: t("match.remaining"), values: us.map((u) => u?.remaining ?? null) },
    { label: t("match.area"), values: us.map((u) => u?.sqm ?? null), best: "max" },
    { label: t("match.meterPrice"), values: us.map((u) => u?.ppm ?? null), best: "min" },
    { label: t("match.rooms"), values: us.map((u) => u?.beds ?? null) },
    ...FACTORS.map((f): Row => ({ label: t(`factor.${f}`), values: matches.map((m) => (m.factors[f] == null ? null : m.factors[f]! * 100)), best: "max", suffix: "%" })),
  ];
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader><DialogTitle>{t("compare.title")}</DialogTitle><DialogDescription>{t("compare.hint")}</DialogDescription></DialogHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead>
              <tr className="border-b align-bottom">
                <th className="py-2 text-start font-medium text-muted-foreground">{t("compare.client")}</th>
                {matches.map((m) => <th key={`${m.clientId}${m.unitId}`} scope="col" className="px-3 py-2 text-start font-semibold">{unitName(units[m.unitId])}<span className="block text-xs font-normal text-muted-foreground">{clients.get(m.clientId)?.name}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.filter((r) => r.values.some((v) => v != null)).map((r) => {
                const nums = r.values.filter((v): v is number => v != null).map(Math.round);
                const target = r.best && new Set(nums).size > 1 ? (r.best === "max" ? Math.max(...nums) : Math.min(...nums)) : null;
                return (
                  <tr key={r.label} className="border-b last:border-0">
                    <th scope="row" className="py-2 text-start font-normal text-muted-foreground">{r.label}</th>
                    {r.values.map((v, i) => <td key={i} className={cn("px-3 py-2 tabular-nums", v != null && Math.round(v) === target && "font-bold text-primary")}>{v == null ? "—" : `${fmt(v)}${r.suffix ?? ""}`}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
