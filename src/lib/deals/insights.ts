/** التحليل التلقائي والتنبيهات والتعلم من القرارات. */
import { isBargain, median, optimalAssignment, pair, type Ctx } from "./engine";
import { isWholeRegion, locationSimilarity, regionOf } from "./normalize";
import {
  FACTORS,
  type AlertItem,
  type Analytics,
  type ClientDiagnosis,
  type ClientProfile,
  type DealSettings,
  type Factor,
  type MarketSegment,
  type Match,
  type PlanItem,
  type SavedDeal,
  type UnitProfile,
  type VisitLink,
} from "./types";

export const HOT_SCORE = 85;
const MAX_PLAN_CLIENTS = 250;
const PLAN_EDGES = 6;

export type InsightInput = {
  clients: ClientProfile[];
  units: UnitProfile[];
  matches: Match[];
  diagnoses: ClientDiagnosis[];
  saved: SavedDeal[];
  visits: VisitLink[];
  soldUnits: Set<string>;
  closedPairs: Set<string>;
  settings: DealSettings;
  locationMatrix?: Ctx["locationMatrix"];
};

export function buildPlan(input: Pick<InsightInput, "clients" | "matches" | "saved">): PlanItem[] {
  const closed = new Set(input.clients.filter((c) => c.closed).map((c) => c.id));
  // وحدة موافَق عليها لعميل محجوزة له
  const heldBy = new Map(input.saved.filter((d) => d.status === "approved").map((d) => [d.unitId, d.clientId]));
  const usable = input.matches.filter(
    (m) => !closed.has(m.clientId) && m.rank <= PLAN_EDGES && (!heldBy.has(m.unitId) || heldBy.get(m.unitId) === m.clientId)
  );
  const bestOf = new Map<string, number>();
  for (const m of usable) bestOf.set(m.clientId, Math.max(bestOf.get(m.clientId) ?? 0, m.expected));
  const top = new Set([...bestOf].sort((a, b) => b[1] - a[1]).slice(0, MAX_PLAN_CLIENTS).map(([id]) => id));
  const byPair = new Map(usable.map((m) => [pair(m.clientId, m.unitId), m]));
  return optimalAssignment(
    usable.filter((m) => top.has(m.clientId)).map((m) => ({ row: m.clientId, col: m.unitId, w: m.expected }))
  ).map((e) => ({ clientId: e.row, unitId: e.col, expected: e.w, score: byPair.get(pair(e.row, e.col))!.score }));
}

/* ── التعلم من قرارات الفريق ── */
const MIN_DECISIONS = 12;
const MIN_PER_CLASS = 4;

/**
 * لكل معيار: حجم الأثر (Cohen's d) بين المقبول والمرفوض. المعيار الذي يفرّق بينهم وزنه يزيد،
 * والتعديل منكمش بـ n/(n+20) حتى لا تقلب قرارات قليلة الأوزان.
 */
export function learnWeights(saved: SavedDeal[], weights: Record<Factor, number>): Record<Factor, number> | null {
  const yes = saved.filter((d) => d.status === "approved" && d.factors);
  const no = saved.filter((d) => d.status === "rejected" && d.factors);
  const n = yes.length + no.length;
  if (n < MIN_DECISIONS || yes.length < MIN_PER_CLASS || no.length < MIN_PER_CLASS) return null;
  const shrink = n / (n + 20);
  const raw = {} as Record<Factor, number>;
  for (const f of FACTORS) {
    const a = yes.map((d) => d.factors![f]).filter((v): v is number => typeof v === "number");
    const b = no.map((d) => d.factors![f]).filter((v): v is number => typeof v === "number");
    let d = 0;
    if (a.length >= MIN_PER_CLASS && b.length >= MIN_PER_CLASS) {
      const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
      const ma = mean(a);
      const mb = mean(b);
      const ss = a.reduce((s, v) => s + (v - ma) ** 2, 0) + b.reduce((s, v) => s + (v - mb) ** 2, 0);
      const sd = Math.max(0.05, Math.sqrt(ss / (a.length + b.length - 2)));
      d = Math.min(1.5, Math.max(-1.5, (ma - mb) / sd));
    }
    raw[f] = weights[f] * Math.exp(0.6 * shrink * d);
  }
  const total = FACTORS.reduce((s, f) => s + raw[f], 0) || 1;
  const out = {} as Record<Factor, number>;
  for (const f of FACTORS) out[f] = Math.round((raw[f] / total) * 100);
  return out;
}

const topLabel = (labels: string[]) => {
  const count = new Map<string, number>();
  for (const l of labels) if (l.trim()) count.set(l.trim(), (count.get(l.trim()) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
};

const bySizeOfGap = (a: MarketSegment, b: MarketSegment) => b.demand - a.demand || a.supply - b.supply;

export function buildAnalytics(input: InsightInput, plan: PlanItem[]): Analytics {
  const { clients, matches, saved, soldUnits } = input;
  const units = input.units.filter((u) => !soldUnits.has(u.id));
  const best = matches.filter((m) => m.rank === 1);

  const typeKeys = new Set(clients.flatMap((c) => c.types));
  const byType = [...typeKeys].map((key) => {
    const demanders = clients.filter((c) => c.types.includes(key));
    const suppliers = units.filter((u) => u.type === key);
    return segment(
      key,
      topLabel([...suppliers.map((u) => u.typeLabel), ...demanders.filter((c) => c.types.length === 1).map((c) => c.typeLabel)]) || key,
      demanders.length,
      suppliers.length
    );
  }).sort(bySizeOfGap).slice(0, 10);

  // نجمع مسميات المنطقة الواحدة (زايد / الشيخ زايد / Sheikh Zayed)
  const locGroups = new Map<string, { names: Set<string>; labels: string[]; clients: Set<string> }>();
  for (const c of clients) {
    for (const l of c.locations) {
      const key = (isWholeRegion(l) && regionOf(l)) || l;
      const g = locGroups.get(key) ?? { names: new Set(), labels: [], clients: new Set() };
      g.names.add(l);
      g.labels.push(c.locations.length === 1 ? c.locationLabel : l);
      g.clients.add(c.id);
      locGroups.set(key, g);
    }
  }
  const supplyByLocation = new Map<string, number>();
  for (const u of units) if (u.location) supplyByLocation.set(u.location, (supplyByLocation.get(u.location) ?? 0) + 1);
  const byLocation = [...locGroups]
    .sort((a, b) => b[1].clients.size - a[1].clients.size)
    .slice(0, 10)
    .map(([key, g]) => {
      let supply = 0;
      for (const [loc, n] of supplyByLocation) {
        if ([...g.names].some((name) => locationSimilarity(name, loc, input.locationMatrix) >= 0.9)) supply += n;
      }
      return segment(key, topLabel(g.labels) || key, g.clients.size, supply);
    });

  const priceGroups = new Map<string, { label: string; v: number[] }>();
  for (const u of units) {
    if (u.txn !== "sale" || !u.ppm || !u.compound) continue;
    const g = priceGroups.get(u.location) ?? { label: u.compound, v: [] };
    g.v.push(u.ppm);
    priceGroups.set(u.location, g);
  }
  const prices = [...priceGroups.values()]
    .filter((g) => g.v.length >= 3)
    .sort((a, b) => b.v.length - a.v.length)
    .slice(0, 10)
    .map((g) => ({ label: g.label, median: Math.round(median(g.v)), n: g.v.length }));

  const pull = new Map<string, { n: number; sum: number }>();
  for (const m of matches) {
    const p = pull.get(m.unitId) ?? { n: 0, sum: 0 };
    p.n++;
    p.sum += m.score;
    pull.set(m.unitId, p);
  }

  const visited = new Set(input.visits.filter((v) => v.status !== "cancelled").map((v) => pair(v.clientId, v.unitId)));
  const approved = saved.filter((d) => d.status === "approved");
  const decided = saved.filter((d) => d.status !== "pending").length;

  return {
    clients: clients.length,
    units: units.length,
    covered: best.length,
    matches: matches.length,
    hot: matches.filter((m) => m.score >= HOT_SCORE).length,
    avgScore: best.length ? Math.round(best.reduce((s, m) => s + m.score, 0) / best.length) : 0,
    pipeline: Math.round(
      saved.reduce((s, d) => {
        const open = d.status !== "rejected" && !soldUnits.has(d.unitId);
        return s + (open ? d.live?.expected ?? 0 : 0);
      }, 0)
    ),
    planValue: plan.reduce((s, p) => s + p.expected, 0),
    histogram: Array.from({ length: 10 }, (_, i) => ({
      from: i * 10,
      to: i * 10 + 10,
      count: best.filter((m) => Math.min(9, Math.floor(m.score / 10)) === i).length,
    })),
    byType,
    byLocation,
    prices,
    topUnits: [...pull]
      .map(([unitId, p]) => ({ unitId, clients: p.n, avg: Math.round(p.sum / p.n) }))
      .sort((a, b) => b.clients - a.clients || b.avg - a.avg)
      .slice(0, 8),
    funnel: {
      saved: saved.length,
      approved: approved.length,
      visited: saved.filter((d) => visited.has(pair(d.clientId, d.unitId))).length,
      closed: saved.filter((d) => input.closedPairs.has(pair(d.clientId, d.unitId))).length,
    },
    learning: {
      decided,
      approvalRate: decided ? Math.round((approved.length / decided) * 100) : null,
      suggested: learnWeights(saved, input.settings.weights),
      needed: MIN_DECISIONS,
    },
  };
}

function segment(key: string, label: string, demand: number, supply: number): MarketSegment {
  return { key, label, demand, supply, ratio: supply ? Math.round((demand / supply) * 10) / 10 : null };
}

/* ── التنبيهات ── */
const ORDER = { critical: 0, warning: 1, opportunity: 2, info: 3 } as const;
const CAP_PER_KIND = 15;

export function buildAlerts(input: InsightInput): AlertItem[] {
  const { matches, saved, visits, soldUnits, closedPairs, diagnoses } = input;
  const clients = new Map(input.clients.map((c) => [c.id, c]));
  const units = new Map(input.units.map((u) => [u.id, u]));
  const out: AlertItem[] = [];
  const count = new Map<string, number>();
  const push = (a: AlertItem) => {
    const n = (count.get(a.kind) ?? 0) + 1;
    count.set(a.kind, n);
    if (n <= CAP_PER_KIND) out.push(a);
  };
  const nameOf = (id: string) => clients.get(id)?.name ?? "—";
  const unitOf = (id: string) => {
    const u = units.get(id);
    return u ? [u.typeLabel, u.compound].filter(Boolean).join(" · ") || u.owner : "—";
  };

  const savedPairs = new Set(saved.map((d) => pair(d.clientId, d.unitId)));
  const activeVisits = new Set(visits.filter((v) => v.status !== "cancelled").map((v) => pair(v.clientId, v.unitId)));

  const approvedByUnit = new Map<string, SavedDeal[]>();
  for (const d of saved) {
    if (d.status === "rejected") continue;
    const key = pair(d.clientId, d.unitId);
    const isClosed = closedPairs.has(key);
    const vars = { client: nameOf(d.clientId), unit: unitOf(d.unitId) };
    const ids = { clientId: d.clientId, unitId: d.unitId, dealId: d.id };
    if (soldUnits.has(d.unitId)) {
      if (!isClosed) push({ id: `sold:${d.id}`, kind: "sold_saved", severity: "critical", ...ids, vars });
      continue;
    }
    if (d.status === "approved") {
      const list = approvedByUnit.get(d.unitId) ?? [];
      list.push(d);
      approvedByUnit.set(d.unitId, list);
      if (d.createdDays >= 3 && !activeVisits.has(key))
        push({ id: `novisit:${d.id}`, kind: "approved_no_visit", severity: "warning", ...ids, vars: { ...vars, days: Math.floor(d.createdDays) } });
    } else if (d.createdDays >= 7) {
      push({ id: `stale:${d.id}`, kind: "stale_pending", severity: "warning", ...ids, vars: { ...vars, days: Math.floor(d.createdDays) } });
    }
    const price = units.get(d.unitId)?.price;
    if (price && d.priceAtSave) {
      const pct = Math.round((price / d.priceAtSave - 1) * 1000) / 10;
      if (Math.abs(pct) >= 1)
        push({
          id: `price:${d.id}:${price}`, kind: "price_changed", severity: pct < 0 ? "opportunity" : "warning", ...ids,
          vars: { ...vars, pct: Math.abs(pct), dir: pct < 0 ? "down" : "up" },
        });
    }
  }
  for (const [unitId, list] of approvedByUnit) {
    if (new Set(list.map((d) => d.clientId)).size > 1)
      push({
        id: `double:${unitId}:${list.length}`, kind: "double_booked", severity: "critical", unitId,
        vars: { unit: unitOf(unitId), count: list.length, clients: list.map((d) => nameOf(d.clientId)).join("، ") },
      });
  }

  const byScore = [...matches].sort((a, b) => b.score - a.score);
  const announced = new Set<string>();
  for (const m of byScore) {
    const c = clients.get(m.clientId);
    const u = units.get(m.unitId);
    const key = pair(m.clientId, m.unitId);
    if (!c || !u || c.closed || savedPairs.has(key)) continue;
    const vars = { client: c.name, unit: unitOf(u.id), score: Math.round(m.score) };
    // تنبيه واحد لكل عميل (أفضل وحدة له) حتى لا تتحول التنبيهات لضوضاء
    if (u.createdDays <= 7 && m.score >= 75 && !announced.has(c.id)) {
      announced.add(c.id);
      push({ id: `new:${key}`, kind: "new_unit", severity: "opportunity", clientId: c.id, unitId: u.id, vars });
    } else if (m.score >= HOT_SCORE && !announced.has(c.id)) {
      announced.add(c.id);
      push({ id: `hot:${key}`, kind: "hot_match", severity: "opportunity", clientId: c.id, unitId: u.id, vars });
    }
    if (m.rank === 1 && m.score >= 75 && (c.daysSinceContact ?? c.createdDays) >= 14)
      push({
        id: `contact:${c.id}`, kind: "stale_client", severity: "warning", clientId: c.id, unitId: u.id,
        vars: { ...vars, days: Math.floor(c.daysSinceContact ?? c.createdDays) },
      });
  }

  const direct = new Set(diagnoses.filter((d) => d.passed > 0).map((d) => d.clientId));
  for (const c of [...clients.values()].sort((a, b) => (b.seriousness ?? 0) - (a.seriousness ?? 0))) {
    if ((c.seriousness ?? 0) >= 8 && !direct.has(c.id) && !c.closed)
      push({
        id: `unserved:${c.id}`, kind: "serious_unserved", severity: "warning", clientId: c.id,
        vars: { client: c.name, rating: c.seriousness!, want: [c.typeLabel, c.locationLabel].filter(Boolean).join(" · ") || "—" },
      });
  }

  const pulls = new Map<string, number>();
  for (const m of matches) pulls.set(m.unitId, (pulls.get(m.unitId) ?? 0) + 1);
  for (const u of [...units.values()].filter((x) => isBargain(x) && !soldUnits.has(x.id)).sort((a, b) => a.market!.z - b.market!.z))
    push({
      id: `bargain:${u.id}:${u.price}`, kind: "bargain", severity: "opportunity", unitId: u.id,
      vars: { unit: unitOf(u.id), pct: Math.abs(u.market!.diffPct), n: u.market!.n, clients: pulls.get(u.id) ?? 0 },
    });

  const gaps = input.clients.filter((c) => !c.closed && (c.missing.includes("budget") || c.missing.includes("location") || c.missing.includes("type")));
  if (gaps.length)
    push({ id: `missing:${gaps.length}`, kind: "missing_data", severity: "info", vars: { count: gaps.length, total: input.clients.length } });

  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
