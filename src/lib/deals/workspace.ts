/** يجمع كل الخطوات: صفوف قاعدة البيانات ← مساحة عمل الصفقات (دالة نقية قابلة للاختبار). */
import { applyMarket, dedupeUnits, matchClient, pair, scorePair, type Ctx } from "./engine";
import { buildAlerts, buildAnalytics, buildPlan } from "./insights";
import { buildMatrix, canonicalType, clientProfile, norm, regionOf, unitProfile } from "./normalize";
import type { ClientDiagnosis, DealSettings, DealsWorkspace, Match, RawClient, RawUnit, SavedDeal, UnitProfile, VisitLink } from "./types";

export type WorkspaceInput = {
  clients: RawClient[];
  units: RawUnit[];
  clientLabels: Map<string, string>;
  unitLabels: Map<string, string>;
  typeRows: { a: string; b: string; similarity: number }[];
  locationRows: { a: string; b: string; similarity: number }[];
  saved: SavedDeal[];
  visits: VisitLink[];
  closed: { clientId: string | null; unitId: string | null }[];
  employees: Record<string, string>;
  isAdmin: boolean;
  settings: DealSettings;
  now: number;
};

export function buildWorkspace(input: WorkspaceInput): DealsWorkspace {
  const { settings, now } = input;
  const closedClients = new Set(input.closed.map((d) => d.clientId).filter(Boolean) as string[]);
  const soldUnits = new Set(input.closed.map((d) => d.unitId).filter(Boolean) as string[]);
  const closedPairs = new Set(input.closed.filter((d) => d.clientId && d.unitId).map((d) => pair(d.clientId!, d.unitId!)));

  const clients = input.clients.map((c) => ({ ...clientProfile(c, input.clientLabels, now), closed: closedClients.has(c.id) }));
  const units = input.units.map((u) => unitProfile(u, input.unitLabels, now));
  applyMarket(units.filter((u) => !soldUnits.has(u.id)), regionOf);
  const listed = dedupeUnits(units);

  const locationMatrix = buildMatrix(input.locationRows, norm);
  const ctx: Ctx = {
    settings,
    typeMatrix: buildMatrix(input.typeRows, canonicalType),
    locationMatrix,
    soldUnits,
    rejectedPairs: new Set(input.saved.filter((d) => d.status === "rejected").map((d) => pair(d.clientId, d.unitId))),
    visitedPairs: new Map(input.visits.map((v) => [pair(v.clientId, v.unitId), v.status])),
  };

  const matches: Match[] = [];
  const diagnoses: ClientDiagnosis[] = [];
  for (const c of clients) {
    const r = matchClient(c, listed, ctx);
    matches.push(...r.matches);
    diagnoses.push(r.diagnosis);
  }

  const clientById = new Map(clients.map((c) => [c.id, c]));
  const unitById = new Map(units.map((u) => [u.id, u]));
  const saved = input.saved.map((d) => {
    const c = clientById.get(d.clientId);
    const u = unitById.get(d.unitId);
    return { ...d, live: c && u ? { ...scorePair(c, u, ctx), rank: 0 } : null };
  });

  const base = { clients, units, matches, diagnoses, saved, visits: input.visits, soldUnits, closedPairs, settings, locationMatrix };
  const plan = buildPlan(base);
  const analytics = buildAnalytics(base, plan);
  const alerts = buildAlerts(base);

  // نرسل للمتصفح الوحدات المستخدمة فقط
  const needed = new Set([
    ...matches.map((m) => m.unitId),
    ...input.saved.map((d) => d.unitId),
    ...alerts.map((a) => a.unitId ?? ""),
    ...analytics.topUnits.map((t) => t.unitId),
  ]);
  const unitMap: Record<string, UnitProfile> = {};
  for (const u of units) if (needed.has(u.id)) unitMap[u.id] = { ...u, text: "" };

  return {
    generatedAt: new Date(now).toISOString(),
    clients, units: unitMap, matches, diagnoses, saved, alerts, analytics, plan,
    employees: input.employees, isAdmin: input.isAdmin,
  };
}
