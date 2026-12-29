"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Phone, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Link } from "@/i18n/navigation";
import { isBargain } from "@/lib/deals/engine";
import { norm } from "@/lib/deals/normalize";
import type { ClientDiagnosis, ClientProfile, DealsWorkspace, Match, SavedDeal } from "@/lib/deals/types";
import { budgetLabel, fmt, unitName } from "./helpers";
import { MatchRow, selectClass, UnitFacts } from "./parts";
import { Empty } from "./tabs";

const PAGE = 15;
type Sort = "score" | "expected" | "likelihood" | "new";

export type RowActions = {
  busy: boolean;
  selected: Set<string>;
  onSelect: (key: string) => void;
  onOpen: (m: Match) => void;
  onSave: (m: Match) => void;
  onApprove: (m: Match) => void;
  onReject: (m: Match) => void;
};

function Diagnosis({ d, client }: { d: ClientDiagnosis; client: ClientProfile }) {
  const t = useTranslations("Deals");
  const noData = !client.budgetMax && !client.budgetMin && !client.types.length && !client.locations.length;
  const reasons = (Object.entries(d.rejected) as [keyof typeof d.rejected, number][]).sort((a, b) => b[1] - a[1]);
  return (
    <div className="space-y-2 px-4 py-4 text-sm">
      <p>{noData ? t("why.noData") : t("why.none", { n: d.considered })}</p>
      {!noData && reasons.length > 0 && <p className="text-xs text-muted-foreground">{reasons.map(([k, n]) => t(`why.${k}`, { n })).join(" · ")}</p>}
      {noData && <Button size="sm" variant="outline" render={<Link href={`/clients/${client.id}/edit`} />}>{t("client.complete")}</Button>}
    </div>
  );
}

export function MatchesTab({ ws, clients, savedPairs, actions, single, onVisible }: {
  ws: DealsWorkspace; clients: Map<string, ClientProfile>; savedPairs: Map<string, SavedDeal>; actions: RowActions; single: boolean;
  /** آخر قائمة ظاهرة — للتصدير */
  onVisible: (list: Match[]) => void;
}) {
  const t = useTranslations("Deals");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"client" | "unit">("client");
  const [sort, setSort] = useState<Sort>("score");
  const [txn, setTxn] = useState("");
  const [employee, setEmployee] = useState("");
  const [min, setMin] = useState(0);
  const [coverage, setCoverage] = useState<"all" | "with" | "without">("all");
  const [flags, setFlags] = useState({ onlyNew: false, onlyBargain: false, onlyUnsaved: false });
  const [limit, setLimit] = useState(PAGE);

  const filtering = !!(txn || min || flags.onlyNew || flags.onlyBargain || flags.onlyUnsaved);
  const dirty = filtering || !!q || !!employee || coverage !== "all";

  const groups = useMemo(() => {
    const needle = norm(q);
    const hit = (...v: (string | undefined)[]) => !needle || v.some((x) => x && norm(x).includes(needle));
    const clientHit = (c: ClientProfile) => hit(c.name, c.phone, c.locationLabel, c.typeLabel);
    const value = (m: Match) => (sort === "new" ? -(ws.units[m.unitId]?.createdDays ?? 1e9) : m[sort]);

    const rows = ws.matches.filter((m) => {
      const c = clients.get(m.clientId);
      const u = ws.units[m.unitId];
      if (!c || !u) return false;
      if (txn && u.txn !== txn) return false;
      if (employee && c.employee !== employee) return false;
      if (m.score < min) return false;
      if (flags.onlyNew && u.createdDays > 7) return false;
      if (flags.onlyBargain && !isBargain(u)) return false;
      if (flags.onlyUnsaved && savedPairs.has(`${m.clientId}|${m.unitId}`)) return false;
      return clientHit(c) || hit(u.compound, u.owner, u.phone, u.typeLabel);
    }).sort((a, b) => value(b) - value(a));

    const map = new Map<string, Match[]>();
    for (const m of rows) {
      const k = view === "client" ? m.clientId : m.unitId;
      const g = map.get(k);
      if (g) g.push(m);
      else map.set(k, [m]);
    }
    let list = [...map].map(([id, matches]) => ({ id, matches }));
    if (view === "unit") list.sort((a, b) => b.matches.length - a.matches.length);
    if (view === "client" && !filtering && coverage !== "with") {
      const covered = new Set(ws.matches.map((m) => m.clientId));
      const empty = ws.clients
        .filter((c) => !covered.has(c.id) && clientHit(c) && (!employee || c.employee === employee))
        .map((c) => ({ id: c.id, matches: [] as Match[] }));
      list = coverage === "without" ? empty : [...list, ...empty];
    }
    return list;
  }, [ws, clients, savedPairs, q, view, sort, txn, employee, min, coverage, flags, filtering]);

  const visible = useMemo(() => groups.flatMap((g) => g.matches), [groups]);
  useEffect(() => { onVisible(visible); }, [visible, onVisible]);

  const diag = useMemo(() => new Map(ws.diagnoses.map((d) => [d.clientId, d])), [ws]);
  const employees = useMemo(
    () => [...new Set(ws.clients.map((c) => c.employee).filter((e): e is string => !!e))].map((id) => [id, ws.employees[id] ?? "—"] as const),
    [ws]
  );
  const change = <V,>(set: (v: V) => void) => (v: V) => { set(v); setLimit(PAGE); };
  const clear = () => { setQ(""); setTxn(""); setEmployee(""); setMin(0); setCoverage("all"); setFlags({ onlyNew: false, onlyBargain: false, onlyUnsaved: false }); setLimit(PAGE); };

  if (!ws.clients.length)
    return <Empty text={t("empty.noClients")} desc={t("empty.noClientsDesc")}><Button render={<Link href="/clients/new" />}>{t("empty.addClient")}</Button></Empty>;

  const row = (m: Match) => {
    const key = `${m.clientId}|${m.unitId}`;
    const u = ws.units[m.unitId];
    const c = clients.get(m.clientId)!;
    return (
      <MatchRow
        key={key} m={m} unit={u} saved={savedPairs.get(key)} busy={actions.busy} selected={actions.selected.has(key)}
        title={view === "client" ? unitName(u) : c.name}
        sub={view === "client" ? `${t("match.owner")}: ${u.owner}` : `${t("client.budget")}: ${budgetLabel(c)}`}
        onSelect={() => actions.onSelect(key)} onOpen={() => actions.onOpen(m)} onSave={() => actions.onSave(m)}
        onApprove={() => actions.onApprove(m)} onReject={() => actions.onReject(m)}
      />
    );
  };

  return (
    <div className="space-y-4">
      {!single && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap">
            <div className="relative col-span-2 lg:min-w-64 lg:flex-1">
              <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => change(setQ)(e.target.value)} placeholder={t("filters.search")} aria-label={t("filters.search")} className="h-9 ps-9" />
            </div>
            <select className={selectClass} value={view} onChange={(e) => change(setView)(e.target.value as typeof view)} aria-label={t("filters.byClient")}>
              <option value="client">{t("filters.byClient")}</option><option value="unit">{t("filters.byUnit")}</option>
            </select>
            <select className={selectClass} value={sort} onChange={(e) => change(setSort)(e.target.value as Sort)} aria-label={t("filters.sortScore")}>
              <option value="score">{t("filters.sortScore")}</option><option value="expected">{t("filters.sortExpected")}</option><option value="likelihood">{t("filters.sortLikelihood")}</option><option value="new">{t("filters.sortNew")}</option>
            </select>
            <select className={selectClass} value={txn} onChange={(e) => change(setTxn)(e.target.value)} aria-label={t("filters.allTxn")}>
              <option value="">{t("filters.allTxn")}</option><option value="sale">{t("filters.sale")}</option><option value="rent">{t("filters.rent")}</option>
            </select>
            <select className={selectClass} value={min} onChange={(e) => change(setMin)(Number(e.target.value))} aria-label={t("filters.anyScore")}>
              <option value={0}>{t("filters.anyScore")}</option>{[60, 70, 80, 90].map((s) => <option key={s} value={s}>{t("filters.minScore", { score: s })}</option>)}
            </select>
            {view === "client" && (
              <select className={selectClass} value={coverage} onChange={(e) => change(setCoverage)(e.target.value as typeof coverage)} aria-label={t("filters.coverageAll")}>
                <option value="all">{t("filters.coverageAll")}</option><option value="with">{t("filters.coverageWith")}</option><option value="without">{t("filters.coverageWithout")}</option>
              </select>
            )}
            {ws.isAdmin && employees.length > 1 && (
              <select className={selectClass} value={employee} onChange={(e) => change(setEmployee)(e.target.value)} aria-label={t("filters.allEmployees")}>
                <option value="">{t("filters.allEmployees")}</option>{employees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(["onlyNew", "onlyBargain", "onlyUnsaved"] as const).map((f) => (
              <Button key={f} size="sm" variant={flags[f] ? "default" : "outline"} aria-pressed={flags[f]} onClick={() => change(setFlags)({ ...flags, [f]: !flags[f] })}>{t(`filters.${f}`)}</Button>
            ))}
            {dirty && <Button size="sm" variant="ghost" onClick={clear}>{t("filters.clear")}</Button>}
          </div>
        </div>
      )}

      {groups.length === 0 && <Empty text={t("empty.noMatches")}>{dirty && <Button variant="outline" size="sm" onClick={clear}>{t("filters.clear")}</Button>}</Empty>}

      {groups.slice(0, limit).map((g) => {
        if (view === "unit") {
          const u = ws.units[g.id];
          return (
            <Card key={g.id} className="gap-0 overflow-hidden py-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <div className="min-w-0 space-y-1"><Link href={`/properties/${u.id}`} className="text-sm font-semibold hover:underline">{unitName(u)}</Link><UnitFacts u={u} /></div>
                <Badge variant="outline">{t("client.demand", { n: g.matches.length })}</Badge>
              </div>
              <ul className="divide-y">{g.matches.map(row)}</ul>
            </Card>
          );
        }
        const c = clients.get(g.id)!;
        const d = diag.get(g.id);
        const wants = [c.txn && t(`filters.${c.txn}`), c.typeLabel, c.locationLabel, c.bedsMin && t("match.beds", { n: c.bedsMin === c.bedsMax ? c.bedsMin : `${c.bedsMin}-${c.bedsMax}` })].filter(Boolean).join(" · ");
        const missing = c.missing.filter((f) => f !== "payment");
        return (
          <Card key={g.id} className="gap-0 overflow-hidden py-0">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/clients/${c.id}`} className="font-semibold hover:underline">{c.name}</Link>
                  {c.seriousness != null && <Badge variant="outline">{t("client.seriousness", { n: c.seriousness })}</Badge>}
                  {c.closed && <Badge variant="outline">{t("client.closed")}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">{t("client.wants")}: {wants || "—"} · {t("client.budget")}: <span dir="ltr">{budgetLabel(c)}</span></p>
                <p className="text-xs text-muted-foreground">
                  {[c.daysSinceContact == null ? t("client.noContact") : t("client.contact", { days: Math.floor(c.daysSinceContact) }), c.employee ? ws.employees[c.employee] : "", missing.length ? t("client.missing", { fields: missing.map((f) => t(`field.${f}` as "field.budget")).join("، ") }) : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
              {c.phone && <Button size="sm" variant="ghost" render={<a href={`tel:${c.phone}`} />}><Phone className="h-4 w-4" /><span dir="ltr">{c.phone}</span></Button>}
            </div>
            {g.matches.length ? <ul className="divide-y">{g.matches.map(row)}</ul> : d && <Diagnosis d={d} client={c} />}
            {d?.unlock && d.passed < 3 && (
              <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">{t("why.unlock", { pct: d.unlock.pct, budget: fmt(d.unlock.budget), units: d.unlock.units })}</p>
            )}
          </Card>
        );
      })}
      {groups.length > limit && <div className="text-center"><Button variant="outline" onClick={() => setLimit(limit + PAGE)}>{t("client.showMore", { n: groups.length - limit })}</Button></div>}
    </div>
  );
}
