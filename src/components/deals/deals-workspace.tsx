"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, Bookmark, Check, Download, Loader2, RefreshCw, Scale, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CardsSkeleton } from "@/components/ui/loading-skeletons";
import { queryKeys } from "@/hooks/queries/query-keys";
import { deleteDeals, saveDeals, setDealNote, setDealsStatus } from "@/lib/deal-actions";
import type { AlertItem, Match, SavedDeal } from "@/lib/deals/types";
import { cn } from "@/lib/utils";
import { CompareDialog } from "./compare-dialog";
import { compact, exportMatches, toSaveInput } from "./helpers";
import { MatchDetail } from "./match-detail";
import { MatchesTab } from "./matches-tab";
import { RejectDialog } from "./parts";
import { SettingsDialog } from "./settings-dialog";
import { AlertsTab, InsightsTab, PlanTab, SavedTab } from "./tabs";
import { useDealSettings, useDealsWorkspace, useDismissedAlerts } from "./use-deals";

type Tab = "matches" | "saved" | "plan" | "insights" | "alerts";
type Rejecting = { matches: Match[] } | { ids: string[] };
const keyOf = (m: { clientId: string; unitId: string }) => `${m.clientId}|${m.unitId}`;

export function DealsWorkspaceView({ clientId }: { clientId?: string }) {
  const t = useTranslations("Deals");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [settings, setSettings] = useDealSettings();
  const [dismissed, setDismissed] = useDismissedAlerts();
  const { data: ws, error, isFetching, refetch } = useDealsWorkspace(settings, clientId);

  const [tab, setTab] = useState<Tab>("matches");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<Match | null>(null);
  const [comparing, setComparing] = useState<Match[] | null>(null);
  const [rejecting, setRejecting] = useState<Rejecting | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const visible = useRef<Match[]>([]);
  const trackVisible = useCallback((list: Match[]) => { visible.current = list; }, []);

  const clients = useMemo(() => new Map((ws?.clients ?? []).map((c) => [c.id, c])), [ws]);
  const matchByKey = useMemo(() => new Map((ws?.matches ?? []).map((m) => [keyOf(m), m])), [ws]);
  const savedPairs = useMemo(() => new Map((ws?.saved ?? []).map((d) => [keyOf(d), d])), [ws]);

  if (!ws) {
    if (error)
      return (
        <Card><CardContent className="flex flex-col items-center gap-3 py-16 text-center">
          <h1 className="text-base font-semibold">{t("loadError")}</h1>
          <p className="text-sm text-muted-foreground">{t("loadErrorDesc", { code: error.message })}</p>
          <Button onClick={() => refetch()} disabled={isFetching}>{isFetching && <Loader2 className="h-4 w-4 animate-spin" />}{t("retry")}</Button>
        </CardContent></Card>
      );
    return <div className="space-y-6" role="status"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("calculating")}</p><CardsSkeleton count={6} /></div>;
  }

  /** ينفذ الإجراء ثم يعيد الحساب؛ الأخطاء تظهر دائماً */
  const run = async (action: () => Promise<{ success: boolean; error?: string }>, ok: string): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await action();
      if (!r.success) {
        toast.error(t(r.error === "unauthorized" ? "toast.unauthorized" : "toast.failed"));
        return false;
      }
      toast.success(ok);
      setSelected(new Set());
      await queryClient.invalidateQueries({ queryKey: queryKeys.deals.all });
      return true;
    } catch {
      toast.error(t("toast.failed"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const inputs = (list: Match[]) => list.map((m) => toSaveInput(t, m, ws.units[m.unitId], settings.weights));
  const save = (list: Match[]) => run(() => saveDeals(inputs(list)), t("toast.saved", { n: list.length }));
  const approve = (list: Match[]) => run(() => saveDeals(inputs(list), "approved"), t("toast.approved", { n: list.length }));
  const reject = (reason: string) => {
    if (!rejecting) return;
    const target = rejecting;
    void run(() => ("ids" in target ? setDealsStatus(target.ids, "rejected", reason) : saveDeals(inputs(target.matches), "rejected", reason)), t("toast.rejected"));
  };

  const findMatch = (cId?: string, uId?: string): Match | null => {
    if (!cId || !uId || !clients.has(cId) || !ws.units[uId]) return null;
    const k = `${cId}|${uId}`;
    return matchByKey.get(k) ?? savedPairs.get(k)?.live ?? null;
  };
  const openPair = (cId?: string, uId?: string) => setDetail(findMatch(cId, uId));
  const alertPair = (a: AlertItem) => (a.kind === "sold_saved" ? null : findMatch(a.clientId, a.unitId));

  const chosen = [...selected].map((k) => matchByKey.get(k)).filter((m): m is Match => !!m);
  const alertCount = ws.alerts.filter((a) => !dismissed.includes(a.id)).length;
  const a = ws.analytics;
  const tabs: { key: Tab; count?: number }[] = clientId
    ? [{ key: "matches", count: a.matches }, { key: "saved", count: ws.saved.length }]
    : [{ key: "matches", count: a.matches }, { key: "alerts", count: alertCount }, { key: "saved", count: ws.saved.length }, { key: "plan", count: ws.plan.length }, { key: "insights" }];
  const kpis = [
    { label: t("kpi.covered"), value: a.covered, sub: t("kpi.coveredSub", { total: a.clients }) },
    { label: t("kpi.hot"), value: a.hot, sub: t("kpi.hotSub") },
    { label: t("kpi.avg"), value: `${a.avgScore}%`, sub: t("kpi.avgSub") },
    { label: t("kpi.pipeline"), value: compact(a.pipeline), sub: t("kpi.pipelineSub") },
    { label: t("kpi.plan"), value: compact(a.planValue), sub: t("kpi.planSub") },
  ];
  const detailClient = detail && clients.get(detail.clientId);
  const detailUnit = detail && ws.units[detail.unitId];

  return (
    <div className="space-y-6 pb-24">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}{clientId && ws.clients[0] ? `: ${ws.clients[0].name}` : ""}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          <p className="text-xs text-muted-foreground" role="status">{isFetching ? t("calculating") : t("updatedAt", { time: new Date(ws.generatedAt).toLocaleTimeString(locale === "ar" ? "ar-EG" : "en-US", { hour: "numeric", minute: "2-digit" }) })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => refetch()} disabled={isFetching}><RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />{t("refresh")}</Button>
          {tab === "matches" && a.matches > 0 && <Button variant="outline" onClick={() => exportMatches(t, visible.current, clients, ws.units).catch(() => toast.error(t("toast.failed")))}><Download className="h-4 w-4" />{t("export")}</Button>}
          <Button onClick={() => setShowSettings(true)}><SlidersHorizontal className="h-4 w-4" />{t("settings")}</Button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl border border-destructive/40 px-4 py-3 text-sm text-destructive">{t("loadErrorDesc", { code: error.message })}</p>}

      {!clientId && a.clients > 0 && (
        <dl className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-3 md:px-0 xl:grid-cols-5">
          {kpis.map((k) => (
            <div key={k.label} className="w-40 shrink-0 rounded-xl border bg-card p-4 md:w-auto">
              <dt className="text-xs text-muted-foreground">{k.label}</dt>
              <dd className="mt-1 text-2xl font-bold">{k.value}</dd>
              <dd className="mt-1 text-xs text-muted-foreground">{k.sub}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="flex gap-1 overflow-x-auto border-b" role="tablist">
        {tabs.map(({ key, count }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={cn("-mb-px flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", tab === key && "border-primary text-foreground")}>
            {key === "alerts" && <Bell className={cn("h-4 w-4", ws.alerts.some((x) => x.severity === "critical" && !dismissed.includes(x.id)) && "text-destructive")} />}
            {t(`tab.${key}`)}{count != null && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {/* تظل مركّبة حتى لا تضيع الفلاتر عند التنقل بين التبويبات */}
        <div hidden={tab !== "matches"}>
          <MatchesTab
            ws={ws} clients={clients} savedPairs={savedPairs} single={!!clientId} onVisible={trackVisible}
            actions={{
              busy, selected,
              onSelect: (k) => setSelected((p) => { const n = new Set(p); if (!n.delete(k)) n.add(k); return n; }),
              onOpen: setDetail, onSave: (m) => save([m]), onApprove: (m) => approve([m]), onReject: (m) => setRejecting({ matches: [m] }),
            }}
          />
        </div>
        {tab === "saved" && (
          <SavedTab
            ws={ws} clients={clients} busy={busy}
            onOpen={(d: SavedDeal) => openPair(d.clientId, d.unitId)}
            onStatus={(ids, s) => run(() => setDealsStatus(ids, s), s === "approved" ? t("toast.approved", { n: ids.length }) : t("toast.restored"))}
            onReject={(ids) => setRejecting({ ids })}
            onDelete={(ids) => run(() => deleteDeals(ids), t("toast.deleted", { n: ids.length }))}
            onNote={(id, note) => run(() => setDealNote(id, note), t("toast.note"))}
          />
        )}
        {tab === "plan" && (
          <PlanTab ws={ws} clients={clients} busy={busy} savedPairs={savedPairs} onOpen={openPair}
            onSaveAll={() => save(ws.plan.filter((p) => !savedPairs.has(keyOf(p))).map((p) => matchByKey.get(keyOf(p))).filter((m): m is Match => !!m))} />
        )}
        {tab === "insights" && <InsightsTab ws={ws} settings={settings} onApplyWeights={(weights) => setSettings({ ...settings, weights })} />}
        {tab === "alerts" && (
          <AlertsTab alerts={ws.alerts} dismissed={dismissed} setDismissed={setDismissed} canOpen={(x) => !!alertPair(x)} onOpen={(x) => setDetail(alertPair(x))} />
        )}
      </div>

      {tab === "matches" && chosen.length > 0 && (
        <div className="fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-2xl flex-wrap items-center gap-2 rounded-2xl border bg-popover p-3 shadow-lg md:bottom-6">
          <span className="flex-1 whitespace-nowrap text-sm font-medium">{t("bulk.selected", { n: chosen.length })}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => save(chosen)}><Bookmark className="h-4 w-4" />{t("bulk.save")}</Button>
          <Button size="sm" disabled={busy} onClick={() => approve(chosen)}><Check className="h-4 w-4" />{t("bulk.approve")}</Button>
          {chosen.length >= 2 && chosen.length <= 4 && <Button size="sm" variant="outline" onClick={() => setComparing(chosen)}><Scale className="h-4 w-4" />{t("bulk.compare")}</Button>}
          <Button size="icon-sm" variant="ghost" aria-label={t("bulk.clear")} title={t("bulk.clear")} onClick={() => setSelected(new Set())}><X className="h-4 w-4" /></Button>
        </div>
      )}

      {detail && detailClient && detailUnit && <MatchDetail key={keyOf(detail)} m={detail} c={detailClient} u={detailUnit} settings={settings} isAdmin={ws.isAdmin} onClose={() => setDetail(null)} />}
      {comparing && <CompareDialog matches={comparing} clients={clients} units={ws.units} onClose={() => setComparing(null)} />}
      {showSettings && <SettingsDialog settings={settings} onApply={setSettings} onClose={() => setShowSettings(false)} />}
      <RejectDialog open={!!rejecting} onClose={() => setRejecting(null)} onConfirm={reject} />
    </div>
  );
}
