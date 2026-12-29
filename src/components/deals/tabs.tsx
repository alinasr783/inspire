"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Bookmark, Check, Eye, Info, Lightbulb, Loader2, RotateCcw, Siren, StickyNote, Trash2, TrendingUp, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@/i18n/navigation";
import type { AlertItem, ClientProfile, DealSettings, DealsWorkspace, MarketSegment, SavedDeal } from "@/lib/deals/types";
import { cn } from "@/lib/utils";
import { compact, fmt, unitName, type T } from "./helpers";
import { ScoreRing, StatusBadge, UnitFacts } from "./parts";

export function Empty({ text, desc, children }: { text: string; desc?: string; children?: React.ReactNode }) {
  return (
    <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center">
      <p className="text-sm font-medium">{text}</p>
      {desc && <p className="max-w-md text-sm text-muted-foreground">{desc}</p>}
      {children}
    </CardContent></Card>
  );
}

/* ───────── المحفوظة ───────── */

export function SavedTab({ ws, clients, busy, onOpen, onStatus, onReject, onDelete, onNote }: {
  ws: DealsWorkspace; clients: Map<string, ClientProfile>; busy: boolean;
  onOpen: (d: SavedDeal) => void; onStatus: (ids: string[], s: "pending" | "approved") => void;
  onReject: (ids: string[]) => void; onDelete: (ids: string[]) => void; onNote: (id: string, note: string) => Promise<boolean>;
}) {
  const t = useTranslations("Deals");
  const [status, setStatus] = useState<"all" | SavedDeal["status"]>("all");
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const count = (s: typeof status) => (s === "all" ? ws.saved.length : ws.saved.filter((d) => d.status === s).length);
  const list = ws.saved
    .filter((d) => status === "all" || d.status === status)
    .sort((a, b) => (b.live?.score ?? b.score) - (a.live?.score ?? a.score));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(["all", "pending", "approved", "rejected"] as const).map((s) => (
          <Button key={s} size="sm" variant={status === s ? "default" : "outline"} aria-pressed={status === s} onClick={() => setStatus(s)}>
            {s === "all" ? t("saved.all") : t(`status.${s}`)} <span className="tabular-nums">{count(s)}</span>
          </Button>
        ))}
      </div>
      {list.length === 0 ? <Empty text={t("empty.noSaved")} desc={t("empty.noSavedDesc")} /> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((d) => {
            const c = clients.get(d.clientId);
            const u = ws.units[d.unitId];
            const score = d.live?.score ?? d.score;
            return (
              <Card key={d.id} className={cn(d.status === "rejected" && "opacity-70")}>
                <CardContent className="py-5 space-y-3">
                  <div className="flex items-start gap-3">
                    <ScoreRing value={score} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{c?.name ?? "—"}</p>
                      <p className="truncate text-xs text-muted-foreground">{u ? unitName(u) : t("saved.unavailable")}</p>
                    </div>
                    <StatusBadge status={d.status} />
                  </div>
                  {u && <UnitFacts u={u} />}
                  <p className="text-xs text-muted-foreground">
                    {[
                      Math.abs(score - d.score) >= 2 ? t("saved.scoreWas", { score: Math.round(d.score) }) : "",
                      d.createdDays >= 1 ? t("saved.since", { days: Math.floor(d.createdDays) }) : "",
                      d.rejectReason ? t("saved.reason", { reason: d.rejectReason }) : "",
                    ].filter(Boolean).join(" · ")}
                  </p>
                  {!d.factors && d.reasoning && <p className="line-clamp-3 text-xs text-muted-foreground">{d.reasoning}</p>}
                  {editing?.id === d.id ? (
                    <div className="space-y-2">
                      <Textarea value={editing.text} onChange={(e) => setEditing({ id: d.id, text: e.target.value })} placeholder={t("saved.notePlaceholder")} aria-label={t("saved.note")} rows={3} maxLength={2000} />
                      <div className="flex gap-2">
                        <Button size="sm" disabled={busy} onClick={async () => { if (await onNote(d.id, editing.text)) setEditing(null); }}>{t("saved.saveNote")}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>{t("reject.cancel")}</Button>
                      </div>
                    </div>
                  ) : d.note && <p className="whitespace-pre-wrap rounded-lg bg-foreground/5 p-2 text-xs">{d.note}</p>}
                  <div className="flex flex-wrap gap-1 border-t pt-3">
                    {d.status !== "approved" && <Button size="sm" variant="outline" disabled={busy} onClick={() => onStatus([d.id], "approved")}><Check className="h-4 w-4 text-primary" />{t("match.approve")}</Button>}
                    {d.status === "pending"
                      ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onReject([d.id])}><X className="h-4 w-4 text-destructive" />{t("match.reject")}</Button>
                      : <Button size="sm" variant="outline" disabled={busy} onClick={() => onStatus([d.id], "pending")}><RotateCcw className="h-4 w-4" />{t("saved.restore")}</Button>}
                    <span className="flex-1" />
                    {d.live && <Button size="icon-sm" variant="ghost" onClick={() => onOpen(d)} aria-label={t("match.details")} title={t("match.details")}><Eye className="h-4 w-4" /></Button>}
                    <Button size="icon-sm" variant="ghost" onClick={() => setEditing({ id: d.id, text: d.note })} aria-label={t("saved.note")} title={t("saved.note")}><StickyNote className="h-4 w-4" /></Button>
                    <Button size="icon-sm" variant="ghost" disabled={busy} onClick={() => setToDelete(d.id)} aria-label={t("saved.delete")} title={t("saved.delete")}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => { if (!o) setToDelete(null); }}
        title={t("saved.delete")}
        description={t("saved.deleteConfirm", { n: 1 })}
        confirmLabel={t("saved.delete")}
        cancelLabel={t("reject.cancel")}
        onConfirm={() => { if (toDelete) onDelete([toDelete]); setToDelete(null); }}
      />
    </div>
  );
}

/* ───────── أفضل توزيع ───────── */

export function PlanTab({ ws, clients, busy, savedPairs, onOpen, onSaveAll }: {
  ws: DealsWorkspace; clients: Map<string, ClientProfile>; busy: boolean; savedPairs: Map<string, SavedDeal>;
  onOpen: (clientId: string, unitId: string) => void; onSaveAll: () => void;
}) {
  const t = useTranslations("Deals");
  if (!ws.plan.length) return <Empty text={t("empty.noPlan")} />;
  const unsaved = ws.plan.some((p) => !savedPairs.has(`${p.clientId}|${p.unitId}`));
  return (
    <Card><CardContent className="py-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-base font-semibold">{t("plan.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("plan.desc")}</p>
        </div>
        <Button onClick={onSaveAll} disabled={busy || !unsaved}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bookmark className="h-4 w-4" />}{t("plan.saveAll")}</Button>
      </div>
      <p className="text-sm">{t("plan.total")}: <strong className="tabular-nums">{fmt(ws.analytics.planValue)} {t("match.egp")}</strong> · {t("plan.count", { n: ws.plan.length })}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground">
            {[t("plan.client"), t("plan.unit"), t("match.price"), t("match.score"), t("match.expected"), ""].map((h, i) => <th key={i} className="px-2 py-2 text-start font-medium">{h}</th>)}
          </tr></thead>
          <tbody>
            {ws.plan.map((p) => {
              const u = ws.units[p.unitId];
              const saved = savedPairs.get(`${p.clientId}|${p.unitId}`);
              return (
                <tr key={p.clientId} className="border-b last:border-0">
                  <td className="px-2 py-2 font-medium">{clients.get(p.clientId)?.name}</td>
                  <td className="px-2 py-2">{unitName(u)}</td>
                  <td className="px-2 py-2 tabular-nums">{u?.price ? compact(u.price) : "—"}</td>
                  <td className="px-2 py-2 font-semibold tabular-nums">{Math.round(p.score)}%</td>
                  <td className="px-2 py-2 tabular-nums">{fmt(p.expected)}</td>
                  <td className="px-2 py-2"><div className="flex items-center justify-end gap-2">{saved && <StatusBadge status={saved.status} />}<Button size="icon-sm" variant="ghost" aria-label={t("match.details")} title={t("match.details")} onClick={() => onOpen(p.clientId, p.unitId)}><Eye className="h-4 w-4" /></Button></div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </CardContent></Card>
  );
}

/* ───────── التنبيهات ───────── */

const SEVERITY = {
  critical: { icon: Siren, cls: "text-destructive" },
  warning: { icon: AlertTriangle, cls: "text-amber-600 dark:text-amber-400" },
  opportunity: { icon: TrendingUp, cls: "text-primary" },
  info: { icon: Info, cls: "text-muted-foreground" },
} as const;

function alertText(t: T, a: AlertItem): string {
  const key = a.kind === "price_changed" ? (a.vars.dir === "down" ? "price_changed_down" : "price_changed_up") : a.kind;
  // كل نوع تنبيه له متغيراته؛ الأنواع لا تستطيع ربط المفتاح الديناميكي بها
  return t(`alert.${key}` as "alert.dismiss", a.vars as never);
}

export function AlertsTab({ alerts, dismissed, setDismissed, canOpen, onOpen }: {
  alerts: AlertItem[]; dismissed: string[]; setDismissed: (v: string[]) => void;
  canOpen: (a: AlertItem) => boolean; onOpen: (a: AlertItem) => void;
}) {
  const t = useTranslations("Deals");
  const hidden = new Set(dismissed);
  const visible = alerts.filter((a) => !hidden.has(a.id));
  const hiddenCount = alerts.length - visible.length;
  return (
    <div className="space-y-6">
      {visible.length === 0 && <Empty text={t("empty.noAlerts")} />}
      {(["critical", "warning", "opportunity", "info"] as const).map((sev) => {
        const list = visible.filter((a) => a.severity === sev);
        if (!list.length) return null;
        const { icon: Icon, cls } = SEVERITY[sev];
        return (
          <section key={sev} className="space-y-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Icon className={cn("h-4 w-4", cls)} />{t(`alert.${sev}`)} <span className="tabular-nums text-muted-foreground">{list.length}</span></h2>
            <ul className="divide-y rounded-xl border bg-card">
              {list.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <p className="min-w-0 flex-1 basis-64 text-sm">{alertText(t, a)}</p>
                  <div className="flex gap-1">
                    {canOpen(a)
                      ? <Button size="sm" variant="outline" onClick={() => onOpen(a)}>{t("alert.open")}</Button>
                      : (a.unitId || a.clientId) && <Button size="sm" variant="outline" render={<Link href={a.kind !== "sold_saved" && a.unitId ? `/properties/${a.unitId}` : a.clientId ? `/clients/${a.clientId}` : `/properties/${a.unitId}`} />}>{t("alert.open")}</Button>}
                    <Button size="icon-sm" variant="ghost" aria-label={t("alert.dismiss")} title={t("alert.dismiss")} onClick={() => setDismissed([...dismissed, a.id].slice(-500))}><X className="h-4 w-4" /></Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {hiddenCount > 0 && <Button variant="ghost" size="sm" onClick={() => setDismissed([])}>{t("alert.restore", { n: hiddenCount })}</Button>}
    </div>
  );
}

/* ───────── التحليلات ───────── */

const DEMAND = "bg-[#276ef1]";
const SUPPLY = "bg-[#06a058]";

function Segments({ title, data }: { title: string; data: MarketSegment[] }) {
  const t = useTranslations("Deals");
  const max = Math.max(1, ...data.flatMap((d) => [d.demand, d.supply]));
  return (
    <Card><CardContent className="py-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <div className="flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><i className={cn("h-2.5 w-2.5 rounded-sm", DEMAND)} />{t("insights.demand")}</span>
          <span className="flex items-center gap-1.5"><i className={cn("h-2.5 w-2.5 rounded-sm", SUPPLY)} />{t("insights.supply")}</span>
        </div>
      </div>
      {data.length === 0 && <p className="text-sm text-muted-foreground">{t("insights.noData")}</p>}
      <ul className="space-y-3">
        {data.map((d) => (
          <li key={d.key} title={`${d.label}: ${t("insights.demand")} ${d.demand} · ${t("insights.supply")} ${d.supply}`} className="grid grid-cols-[7rem_1fr] items-center gap-3 rounded-md hover:bg-foreground/5">
            <span className="truncate text-sm">{d.label}</span>
            <div className="space-y-0.5">
              {([[d.demand, DEMAND], [d.supply, SUPPLY]] as const).map(([v, color], i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className={cn("h-2.5 rounded-e", color)} style={{ width: v ? `max(2px, ${(v / max) * 82}%)` : 0 }} />
                  <span className="text-xs tabular-nums text-muted-foreground">{v}</span>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </CardContent></Card>
  );
}

function findings(t: T, ws: DealsWorkspace): string[] {
  const a = ws.analytics;
  const out: string[] = [];
  const segs = [...a.byLocation, ...a.byType];
  const short = segs.filter((s) => s.demand >= 2 && s.demand > s.supply).sort((x, y) => y.demand - y.supply - (x.demand - x.supply)).slice(0, 2);
  for (const s of short) out.push(t("insights.shortage", { label: s.label, demand: s.demand, supply: s.supply }));
  const star = a.topUnits[0];
  if (star && star.clients >= 2) out.push(t("insights.star", { unit: unitName(ws.units[star.unitId]), n: star.clients }));
  const uncovered = a.clients - a.covered;
  if (uncovered) out.push(t("insights.uncovered", { n: uncovered }));
  const unlockable = ws.diagnoses.filter((d) => d.passed === 0 && d.unlock && d.unlock.pct <= 10).length;
  if (unlockable) out.push(t("insights.unlockable", { n: unlockable }));
  const over = segs.filter((s) => s.supply >= 5 && s.demand > 0 && s.supply >= s.demand * 5).sort((x, y) => y.supply - x.supply)[0];
  if (over) out.push(t("insights.surplus", { label: over.label, demand: over.demand, supply: over.supply }));
  const gaps = ws.clients.filter((c) => !c.closed && c.missing.some((m) => m !== "payment")).length;
  if (gaps) out.push(t("insights.gaps", { n: gaps }));
  return out;
}

export function InsightsTab({ ws, settings, onApplyWeights }: { ws: DealsWorkspace; settings: DealSettings; onApplyWeights: (w: DealSettings["weights"]) => void }) {
  const t = useTranslations("Deals");
  const a = ws.analytics;
  const notes = useMemo(() => findings(t, ws), [t, ws]);
  const maxH = Math.max(1, ...a.histogram.map((h) => h.count));
  const maxP = Math.max(1, ...a.prices.map((p) => p.median));
  const funnel = [["funnelSaved", a.funnel.saved], ["funnelApproved", a.funnel.approved], ["funnelVisited", a.funnel.visited], ["funnelClosed", a.funnel.closed]] as const;
  const { learning } = a;
  return (
    <div className="space-y-4">
      {notes.length > 0 && (
        <Card><CardContent className="py-5 space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Lightbulb className="h-4 w-4 text-primary" />{t("insights.auto")}</h2>
          <ul className="list-disc space-y-1.5 ps-5 text-sm">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </CardContent></Card>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Segments title={t("insights.demandLocation")} data={a.byLocation} />
        <Segments title={t("insights.demandType")} data={a.byType} />

        <Card><CardContent className="py-5 space-y-4">
          <div><h2 className="text-sm font-semibold">{t("insights.distribution")}</h2><p className="text-xs text-muted-foreground">{t("insights.distributionHint")}</p></div>
          <div className="flex h-40 items-end gap-0.5" dir="ltr">
            {a.histogram.map((h) => (
              <div key={h.from} title={`${h.from}-${h.to}%: ${h.count}`} className="flex h-full flex-1 flex-col items-center justify-end gap-1 rounded hover:bg-foreground/5">
                <span className="text-xs tabular-nums">{h.count || ""}</span>
                <div className={cn("w-full max-w-10 rounded-t", DEMAND)} style={{ height: h.count ? `max(2px, ${(h.count / maxH) * 70}%)` : 0 }} />
                <span className="border-t pt-1 text-[11px] tabular-nums text-muted-foreground">{h.from}</span>
              </div>
            ))}
          </div>
        </CardContent></Card>

        <Card><CardContent className="py-5 space-y-4">
          <div><h2 className="text-sm font-semibold">{t("insights.prices")}</h2><p className="text-xs text-muted-foreground">{t("insights.pricesHint")}</p></div>
          {a.prices.length === 0 && <p className="text-sm text-muted-foreground">{t("insights.noData")}</p>}
          <ul className="space-y-2">
            {a.prices.map((p) => (
              <li key={p.label} title={`${p.label}: ${fmt(p.median)} · ${t("insights.units", { n: p.n })}`} className="grid grid-cols-[7rem_1fr] items-center gap-3 rounded-md hover:bg-foreground/5">
                <span className="truncate text-sm">{p.label}</span>
                <div className="flex items-center gap-2"><div className={cn("h-3 rounded-e", DEMAND)} style={{ width: `${(p.median / maxP) * 55}%` }} /><span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{fmt(p.median)} · {t("insights.units", { n: p.n })}</span></div>
              </li>
            ))}
          </ul>
        </CardContent></Card>

        <Card><CardContent className="py-5 space-y-3">
          <h2 className="text-sm font-semibold">{t("insights.topUnits")}</h2>
          {a.topUnits.length === 0 && <p className="text-sm text-muted-foreground">{t("insights.noData")}</p>}
          <ul className="divide-y">
            {a.topUnits.map((x) => (
              <li key={x.unitId} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link href={`/properties/${x.unitId}`} className="truncate hover:underline">{unitName(ws.units[x.unitId])}</Link>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t("client.demand", { n: x.clients })} · {x.avg}%</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>

        <div className="space-y-4">
          <Card><CardContent className="py-5 space-y-3">
            <h2 className="text-sm font-semibold">{t("insights.funnel")}</h2>
            <ul className="space-y-2">
              {funnel.map(([k, v]) => (
                <li key={k} className="grid grid-cols-[7rem_1fr] items-center gap-3 text-sm">
                  <span>{t(`insights.${k}`)}</span>
                  <div className="flex items-center gap-2"><div className={cn("h-3 rounded-e", DEMAND)} style={{ width: v ? `max(2px, ${(v / Math.max(1, a.funnel.saved)) * 82}%)` : 0 }} /><span className="text-xs tabular-nums text-muted-foreground">{v}</span></div>
                </li>
              ))}
            </ul>
          </CardContent></Card>
          <Card><CardContent className="py-5 space-y-3">
            <h2 className="text-sm font-semibold">{t("insights.learning")}</h2>
            {learning.suggested ? (
              <>
                <p className="text-sm text-muted-foreground">{t("insights.learningReady", { n: learning.decided, rate: learning.approvalRate ?? 0 })}</p>
                <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                  {(Object.keys(learning.suggested) as (keyof typeof settings.weights)[]).map((f) => (
                    <li key={f} className="flex justify-between gap-2"><span>{t(`factor.${f}`)}</span><span className="tabular-nums" dir="ltr">{settings.weights[f]} → <strong>{learning.suggested![f]}</strong></span></li>
                  ))}
                </ul>
                <Button size="sm" onClick={() => { onApplyWeights(learning.suggested!); toast.success(t("insights.applied")); }}>{t("insights.apply")}</Button>
              </>
            ) : <p className="text-sm text-muted-foreground">{t("insights.learningNeed", { n: learning.decided, needed: learning.needed })}</p>}
          </CardContent></Card>
        </div>
      </div>
    </div>
  );
}
