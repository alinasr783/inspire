import { describe, expect, test } from "vitest";
import {
  aggregate, applyMarket, budgetScore, installmentMath, matchClient, optimalAssignment, scoreAtPrice, scorePair, unlockBudget,
} from "@/lib/deals/engine";
import { buildMatrix, canonicalType, clientProfile, isWholeRegion, locationSimilarity, money, norm, parseBedsField, parseTxn, regionOf, unitProfile } from "@/lib/deals/normalize";
import { learnWeights } from "@/lib/deals/insights";
import { DEFAULT_SETTINGS, parseSettings, PRESETS } from "@/lib/deals/settings";
import { buildWorkspace, type WorkspaceInput } from "@/lib/deals/workspace";
import type { RawClient, RawUnit, SavedDeal } from "@/lib/deals/types";

const NOW = new Date("2026-06-01T00:00:00Z").getTime();
const NONE = new Map<string, string>();

const rawClient = (o: Partial<RawClient> = {}): RawClient => ({
  id: "c1", customer_name: "عميل", phone: "0100", budget_from: 4_000_000, budget_to: 5_000_000,
  payment_method: "كاش", preferred_area: "التجمع الخامس", unit_type: "شقة", bedrooms: "3", preferred_developer: null,
  additional_notes: null, last_contact_date: "2026-05-30", seriousness_rating: 8, assigned_employee: null,
  custom_fields: {}, created_at: "2026-05-01", ...o,
});
const rawUnit = (o: Partial<RawUnit> = {}): RawUnit => ({
  id: "u1", customer_name: "مالك", phone: "0111", compound_name: "The Brooks", area: "150", building_number: "12",
  finishing_status: "تشطيب كامل", rent_sale: "بيع", unit_type: "شقة", cash_required: 4_500_000, remaining: 0,
  last_contact_date: "2026-05-30", additional_notes: null, feedback: null, assigned_employee: null,
  custom_fields: {}, created_at: "2026-05-01", ...o,
});
const C = (o: Partial<RawClient> = {}) => clientProfile(rawClient(o), NONE, NOW);
const U = (o: Partial<RawUnit> = {}) => unitProfile(rawUnit(o), NONE, NOW);
const ctx = { settings: DEFAULT_SETTINGS };
const input = (o: Partial<WorkspaceInput> = {}): WorkspaceInput => ({
  clients: [rawClient()], units: [rawUnit()], clientLabels: NONE, unitLabels: NONE, typeRows: [], locationRows: [],
  saved: [], visits: [], closed: [], employees: {}, isAdmin: true, settings: DEFAULT_SETTINGS, now: NOW, ...o,
});
const savedDeal = (o: Partial<SavedDeal> = {}): SavedDeal => ({
  id: "d1", clientId: "c1", unitId: "u1", status: "pending", score: 80, factors: null, priceAtSave: null,
  note: "", rejectReason: "", reasoning: "", createdDays: 0, ...o,
});

describe("normalize", () => {
  test("Arabic digits, millions shorthand and separators", () => {
    expect(money("٣٫٥")).toBe(3_500_000);
    expect(money("4,500,000")).toBe(4_500_000);
    expect(money(25_000)).toBe(25_000);
    expect(money(null)).toBe(0);
  });
  test("types are unified across languages", () => {
    expect(canonicalType("شقه")).toBe(canonicalType("Apartment"));
    expect(canonicalType("تاون هاوس")).toBe("townhouse");
  });
  test("locations: aliases, regions, conflicts and overrides", () => {
    expect(locationSimilarity(norm("الشيخ زايد"), norm("Sheikh Zayed"))).toBeGreaterThan(0.9);
    expect(locationSimilarity(norm("التجمع"), norm("The Brooks"))).toBeGreaterThan(0.9);
    expect(locationSimilarity(norm("الشيخ زايد"), norm("The Brooks"))).toBeLessThan(0.2);
    expect(locationSimilarity(norm("The Brooks"), norm("Stone Residence"))).toBe(0.75);
    const m = buildMatrix([{ a: "The Brooks", b: "Stone Residence", similarity: 45 }], norm);
    expect(locationSimilarity(norm("stone residence"), norm("the brooks"), m)).toBe(0.45);
  });
  test("whole regions vs compounds inside them", () => {
    for (const x of ["التجمع الخامس", "الشيخ زايد", "Sheikh Zayed", "6 أكتوبر", "6th of October", "العاصمة الإدارية", "مدينة نصر", "New Cairo"]) expect([x, isWholeRegion(x)]).toEqual([x, true]);
    for (const x of ["The Brooks", "Mountain View October", "ميفيدا"]) expect([x, isWholeRegion(x)]).toEqual([x, false]);
    expect(locationSimilarity(norm("التجمع الخامس"), norm("The Brooks"))).toBe(0.95);
  });
  test("transaction type and bedrooms", () => {
    expect(parseTxn("إيجار")).toBe("rent");
    expect(parseTxn("إيجار / بيع")).toBeNull();
    expect(parseBedsField("2-3")).toEqual([2, 3]);
    expect(C({ budget_from: null, budget_to: 20_000 }).txn).toBe("rent");
    expect(C().txn).toBe("sale");
  });
  test("building number is never read as bedrooms", () => {
    expect(U({ building_number: "3" }).beds).toBeNull();
    expect(U({ additional_notes: "الشقة ٣ غرف و 2 حمام" }).beds).toBe(3);
    expect(unitProfile(rawUnit({ custom_fields: { col_x: "4" } }), new Map([["col_x", "عدد الغرف"]]), NOW).beds).toBe(4);
  });
});

describe("scoring math", () => {
  test("budget curve: 1 inside, 0.5 at tolerance, monotonic", () => {
    expect(budgetScore(4.5e6, 4e6, 5e6, 15)).toBe(1);
    expect(budgetScore(5.75e6, 4e6, 5e6, 15)).toBeCloseTo(0.5, 6);
    expect(budgetScore(5.2e6, 4e6, 5e6, 15)).toBeGreaterThan(budgetScore(5.5e6, 4e6, 5e6, 15));
    expect(budgetScore(20_000, 4e6, 5e6, 15)).toBeLessThan(0.1);
  });
  test("aggregate is non-compensatory and shrinks on missing data", () => {
    const w = PRESETS.balanced;
    const perfect = { budget: 1, location: 1, type: 1, size: 1, payment: 1 };
    expect(aggregate(perfect, w)).toEqual({ score: 1, confidence: 1 });
    expect(aggregate({ ...perfect, location: 0.1 }, w).score).toBeLessThan(0.5);
    const gap = aggregate({ ...perfect, budget: null }, w);
    expect(gap.confidence).toBeCloseTo(56 / 86, 6);
    expect(gap.score).toBeLessThan(0.85);
  });
  test("a good pair scores high; the wrong city scores low", () => {
    expect(scorePair(C(), U(), ctx).score).toBeGreaterThan(88);
    expect(scorePair(C({ preferred_area: "الشيخ زايد" }), U(), ctx).score).toBeLessThan(50);
  });
  test("installment buyer whose budget covers only the down payment is flagged", () => {
    const m = scorePair(C({ payment_method: "تقسيط", budget_from: null, budget_to: 2e6 }), U({ cash_required: 1.8e6, remaining: 2.7e6 }), ctx);
    expect(m.warnings).toContainEqual({ k: "cash_only", gap: 2.5e6 });
  });
  test("commission: percent of sale, months of rent", () => {
    expect(scorePair(C(), U(), ctx).commission).toBe(112_500);
    expect(scorePair(C({ budget_from: null, budget_to: 30_000 }), U({ rent_sale: "إيجار", cash_required: 25_000 }), ctx).commission).toBe(25_000);
  });
  test("what-if: a discount never lowers the score, 0% reproduces it", () => {
    const c = C();
    const u = U();
    const m = { ...scorePair(c, u, ctx), rank: 1 };
    expect(scoreAtPrice(m, c, u, DEFAULT_SETTINGS, 0)!.score).toBe(m.score);
    let prev = 101;
    for (const d of [-30, -20, -10, 0, 10, 20]) {
      const s = scoreAtPrice(m, c, u, DEFAULT_SETTINGS, d)!.score;
      expect(s).toBeLessThanOrEqual(prev);
      prev = s;
    }
  });
  test("installments: present value matches the closed form", () => {
    const zero = installmentMath({ cash: 1e6, remaining: 1.2e6, years: 5, annualRatePct: 0 });
    expect(zero.monthly).toBe(20_000);
    expect(zero.cashEquivalent).toBe(2.2e6);
    const r = 1.2 ** (1 / 12) - 1;
    let pv = 0;
    for (let k = 1; k <= 60; k++) pv += 20_000 / (1 + r) ** k;
    expect(installmentMath({ cash: 1e6, remaining: 1.2e6, years: 5, annualRatePct: 20 }).presentValue).toBeCloseTo(pv, 3);
  });
  test("market: underpriced unit is detected and outliers do not distort it", () => {
    const us = [100, 101, 99, 102, 98, 5000, 60].map((k, i) => U({ id: `m${i}`, cash_required: k * 1000 * 150 }));
    applyMarket(us, regionOf);
    expect(us[0].market!.median).toBeCloseTo(100_000, -1);
    expect(us[6].market!.z).toBeLessThan(-1);
    expect(us[6].market!.diffPct).toBe(-40);
  });
});

describe("matching", () => {
  test("explains why there is no result and how much budget unlocks", () => {
    const { matches, diagnosis } = matchClient(C(), [U({ cash_required: 7e6 }), U({ id: "u2", rent_sale: "إيجار", cash_required: 20_000 })], ctx);
    expect(matches).toHaveLength(0);
    expect(diagnosis.rejected).toEqual({ budget: 1, transaction: 1 });
    expect(diagnosis.unlock).toEqual({ budget: 6_086_957, pct: 21.7, units: 1 });
    expect(unlockBudget([20e6], 5e6, 15)).toBeNull();
  });
  test("falls back to labelled alternatives", () => {
    const { matches, diagnosis } = matchClient(C(), [U({ cash_required: 6.2e6 })], ctx);
    expect(diagnosis.passed).toBe(0);
    expect(diagnosis.relaxed).toEqual(["budget"]);
    expect(matches[0].warnings).toContainEqual({ k: "relaxed", by: ["budget"] });
    expect(matchClient(C(), [U({ cash_required: 6.2e6 })], { settings: { ...DEFAULT_SETTINGS, allowRelaxed: false } }).matches).toHaveLength(0);
  });
  test("a client with no data gets no random picks", () => {
    const c = C({ budget_from: null, budget_to: null, unit_type: null, preferred_area: null });
    expect(matchClient(c, [U()], ctx).matches).toHaveLength(0);
  });
  test("sold units and rejected pairs never come back", () => {
    expect(matchClient(C(), [U()], { ...ctx, soldUnits: new Set(["u1"]) }).matches).toHaveLength(0);
    expect(matchClient(C(), [U()], { ...ctx, rejectedPairs: new Set(["c1|u1"]) }).matches).toHaveLength(0);
  });
});

describe("optimal assignment", () => {
  test("equals brute force on random problems", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 40; t++) {
      const n = 4, m = 5;
      const w = Array.from({ length: n }, () => Array.from({ length: m }, () => (rnd() < 0.3 ? 0 : Math.round(rnd() * 100))));
      const brute = (i: number, used: number): number => {
        if (i === n) return 0;
        let b = brute(i + 1, used);
        for (let j = 0; j < m; j++) if (!(used & (1 << j)) && w[i][j]) b = Math.max(b, w[i][j] + brute(i + 1, used | (1 << j)));
        return b;
      };
      const res = optimalAssignment(w.flatMap((r, i) => r.map((v, j) => ({ row: `r${i}`, col: `c${j}`, w: v }))));
      expect(res.reduce((s, e) => s + e.w, 0)).toBe(brute(0, 0));
      expect(new Set(res.map((e) => e.col)).size).toBe(res.length);
    }
  });
});

describe("workspace", () => {
  test("alerts: sold, double booking, price change, new unit", () => {
    const ws = buildWorkspace(input({
      clients: [rawClient(), rawClient({ id: "c2" })],
      units: [rawUnit(), rawUnit({ id: "u2", phone: "2" }), rawUnit({ id: "u3", phone: "3", created_at: "2026-05-30" })],
      saved: [
        savedDeal({ unitId: "u2" }),
        savedDeal({ id: "d2", status: "approved", priceAtSave: 5e6 }),
        savedDeal({ id: "d3", clientId: "c2", status: "approved" }),
      ],
      closed: [{ clientId: null, unitId: "u2" }],
    }));
    const kinds = ws.alerts.map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(["sold_saved", "double_booked", "price_changed", "new_unit"]));
    expect(ws.alerts[0].severity).toBe("critical");
    expect(ws.alerts.find((a) => a.kind === "price_changed")!.vars).toMatchObject({ pct: 10, dir: "down" });
    expect(ws.matches.some((m) => m.unitId === "u2")).toBe(false);
  });
  test("plan never assigns one unit twice", () => {
    const ws = buildWorkspace(input({
      clients: [rawClient(), rawClient({ id: "c2" })],
      units: [rawUnit(), rawUnit({ id: "u2", phone: "2", cash_required: 4_900_000 })],
    }));
    expect(new Set(ws.plan.map((p) => p.unitId)).size).toBe(2);
  });
  test("learning needs enough decisions, then raises the separating factor", () => {
    const f = (location: number) => ({ budget: 0.8, location });
    const mk = (n: number, status: "approved" | "rejected", loc: number) =>
      Array.from({ length: n }, (_, i) => savedDeal({ id: `${status}${i}`, status, factors: f(loc + (i % 2) * 0.05) }));
    expect(learnWeights(mk(3, "approved", 1), PRESETS.balanced)).toBeNull();
    const w = learnWeights([...mk(15, "approved", 0.9), ...mk(15, "rejected", 0.3)], PRESETS.balanced)!;
    expect(w.location).toBeGreaterThan(PRESETS.balanced.location);
  });
  test("settings survive corrupt input", () => {
    expect(parseSettings("junk")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ minScore: 9999, weights: { budget: 80 } })).toMatchObject({ minScore: DEFAULT_SETTINGS.minScore });
    expect(parseSettings({ weights: Object.fromEntries(Object.keys(PRESETS.balanced).map((k) => [k, 0])) }).weights).toEqual(PRESETS.balanced);
  });
  test("handles 500 clients × 3000 units quickly", () => {
    const areas = ["التجمع", "الشيخ زايد", "The Brooks", "مدينتي", "أكتوبر"];
    const types = ["شقة", "فيلا", "دوبلكس"];
    const clients = Array.from({ length: 500 }, (_, i) => rawClient({ id: `c${i}`, preferred_area: areas[i % 5], unit_type: types[i % 3], budget_to: 3e6 + i * 1e4, budget_from: null }));
    const units = Array.from({ length: 3000 }, (_, i) => rawUnit({ id: `u${i}`, phone: `${i}`, compound_name: areas[(i * 7) % 5], unit_type: types[(i * 5) % 3], cash_required: 2e6 + (i * 7919) % 7e6 }));
    const t = performance.now();
    const ws = buildWorkspace(input({ clients, units }));
    const ms = performance.now() - t;
    console.info(`500×3000: ${Math.round(ms)}ms, matches=${ws.matches.length}, plan=${ws.plan.length}`);
    expect(ws.analytics.covered).toBeGreaterThan(400);
    expect(ms).toBeLessThan(15_000);
  });
});
