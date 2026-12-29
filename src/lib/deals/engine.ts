/**
 * محرك مطابقة الصفقات — رياضي بالكامل، حتمي، وبدون ذكاء اصطناعي خارجي.
 *
 * 1) شروط إلزامية (تعامل / نوع / موقع / غرف / ميزانية) مع تسجيل سبب الاستبعاد.
 * 2) درجة لكل معيار بين 0 و 1.
 * 3) تجميع بمتوسط قوى مرجّح (p = -0.5): معيار ضعيف لا يعوّضه معيار قوي،
 *    عكس المتوسط العادي الذي يعطي 78% لوحدة في مدينة مختلفة تماماً.
 * 4) انكماش بايزي ناحية 50% بقدر البيانات الناقصة: لا نعطي 95% لعميل لا نعرف ميزانيته.
 */
import { locationSimilarity, typeSimilarity, type SimMatrix } from "./normalize";
import {
  FACTORS,
  type ClientDiagnosis,
  type ClientProfile,
  type DealSettings,
  type Factor,
  type Match,
  type MatchWarning,
  type RejectReason,
  type Relaxation,
  type UnitProfile,
} from "./types";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const round1 = (v: number) => Math.round(v * 10) / 10;

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/* ───────── تقييم السوق ───────── */

const MIN_COMPS = 5;

/** سعر المتر مقابل الوحدات المماثلة: robust z-score على اللوغاريتم (وسيط + MAD) فلا تفسده الأرقام الشاذة. */
export function applyMarket(units: UnitProfile[], regionOf: (s: string) => string | null): void {
  const groups = new Map<string, number[]>();
  const keysOf = (u: UnitProfile) => {
    const base = `${u.txn}|${u.type}`;
    const region = regionOf(u.location);
    return [`${base}|c:${u.location}`, region ? `${base}|r:${region}` : ""].filter(Boolean);
  };
  const eligible = units.filter((u) => u.ppm && u.txn && u.type && u.location);
  for (const u of eligible) {
    for (const k of keysOf(u)) {
      const g = groups.get(k);
      if (g) g.push(u.ppm!);
      else groups.set(k, [u.ppm!]);
    }
  }
  const stats = new Map<string, { med: number; mad: number; n: number }>();
  for (const [k, v] of groups) {
    if (v.length < MIN_COMPS) continue;
    const logs = v.map(Math.log);
    const med = median(logs);
    stats.set(k, { med, mad: Math.max(0.05, 1.4826 * median(logs.map((x) => Math.abs(x - med)))), n: v.length });
  }
  for (const u of eligible) {
    const k = keysOf(u).find((key) => stats.has(key));
    if (!k) continue;
    const { med, mad, n } = stats.get(k)!;
    const mid = Math.exp(med);
    u.market = { z: (Math.log(u.ppm!) - med) / mad, median: mid, n, diffPct: round1((u.ppm! / mid - 1) * 100) };
  }
}

export const isBargain = (u: UnitProfile) => !!u.market && u.market.z <= -1 && u.market.diffPct <= -8;

/* ───────── معايير التقييم ───────── */

/** نطاق الميزانية الفعلي حتى لو العميل كتب رقم واحد */
export function budgetRange(c: ClientProfile): { lo: number; hi: number } | null {
  if (c.budgetMax) return { lo: c.budgetMin ?? c.budgetMax * 0.6, hi: c.budgetMax };
  if (c.budgetMin) return { lo: c.budgetMin, hi: c.budgetMin * 1.2 };
  return null;
}

/** 1 داخل النطاق، وتنزل بمنحنى جاوسي: 0.5 عند أقصى تجاوز مسموح */
export function budgetScore(price: number, lo: number, hi: number, tolerancePct: number): number {
  if (price > hi) {
    const over = (price - hi) / hi;
    const tol = Math.max(0.02, tolerancePct / 100);
    return Math.exp(-Math.LN2 * (over / tol) ** 2);
  }
  if (price < lo) {
    const under = (lo - price) / lo;
    return Math.exp(-Math.LN2 * (under / 0.5) ** 2);
  }
  return 1;
}

/** مساحة نموذجية لكل عدد غرف (للوحدات التي لا يُسجل فيها عدد الغرف) */
const AREA_BY_BEDS: [number, number][] = [[35, 85], [35, 85], [80, 130], [115, 195], [170, 290], [230, 450]];
const RESIDENTIAL = new Set(["", "apartment", "duplex", "penthouse", "studio", "villa", "townhouse", "twinhouse", "ivilla", "chalet"]);

function sizeScore(c: ClientProfile, u: UnitProfile): { s: number | null; estimated: boolean } {
  if (c.bedsMin == null || c.bedsMax == null) return { s: null, estimated: false };
  if (u.beds != null) {
    const gap = u.beds < c.bedsMin ? c.bedsMin - u.beds : u.beds > c.bedsMax ? u.beds - c.bedsMax : 0;
    // غرفة زيادة أهون من غرفة ناقصة
    const s = gap === 0 ? 1 : u.beds > c.bedsMax ? Math.max(0.1, 1 - 0.25 * gap) : Math.max(0.05, 1 - 0.45 * gap);
    return { s, estimated: false };
  }
  if (u.sqm == null || !RESIDENTIAL.has(u.type)) return { s: null, estimated: false };
  const lo = AREA_BY_BEDS[Math.min(c.bedsMin, 5)][0];
  const hi = c.bedsMax > 5 ? Infinity : AREA_BY_BEDS[c.bedsMax][1];
  const off = u.sqm < lo ? (lo - u.sqm) / lo : u.sqm > hi ? (u.sqm - hi) / hi : 0;
  return { s: clamp(0.85 - 1.5 * off, 0.05, 0.85), estimated: true };
}

function paymentScore(c: ClientProfile, u: UnitProfile): number | null {
  if (!c.pay || !u.price || u.txn === "rent") return null;
  const share = u.remaining / u.price;
  return c.pay === "cash" ? 1 - 0.4 * share : share >= 0.5 ? 1 : 0.25 + 1.5 * share;
}

const POWER = -0.5;

/** undefined = لا ينطبق (لا يؤثر)، null = بيانات ناقصة (يقلل الثقة) */
export function aggregate(
  factors: Partial<Record<Factor, number | null | undefined>>,
  weights: Record<Factor, number>
): { score: number; confidence: number } {
  let sum = 0;
  let known = 0;
  let total = 0;
  for (const f of FACTORS) {
    const s = factors[f];
    const w = weights[f];
    if (s === undefined || w <= 0) continue;
    total += w;
    if (s === null) continue;
    known += w;
    sum += w * Math.max(0.02, s) ** POWER;
  }
  if (!known) return { score: 0, confidence: 0 };
  const fit = (sum / known) ** (1 / POWER);
  const confidence = known / total;
  return { score: confidence * fit + (1 - confidence) * 0.5, confidence };
}

const HALF_LIFE_DAYS = 45;
const decay = (days: number) => 2 ** (-days / HALF_LIFE_DAYS);

export type Ctx = {
  settings: DealSettings;
  typeMatrix?: SimMatrix;
  locationMatrix?: SimMatrix;
  soldUnits?: Set<string>;
  /** `${clientId}|${unitId}` */
  rejectedPairs?: Set<string>;
  visitedPairs?: Map<string, string>;
};

export const pair = (clientId: string, unitId: string) => `${clientId}|${unitId}`;

function best(list: string[], fn: (s: string) => number): number | null {
  if (!list.length) return null;
  let m = 0;
  for (const x of list) m = Math.max(m, fn(x));
  return m;
}

/** يحسب درجة زوج واحد (عميل، وحدة) بدون شروط إلزامية — يُستخدم أيضاً في محاكاة "ماذا لو". */
export function scorePair(
  c: ClientProfile,
  u: UnitProfile,
  ctx: Ctx,
  sims?: { type: number | null; loc: number | null }
): Omit<Match, "rank"> {
  const { settings } = ctx;
  const warnings: MatchWarning[] = [];
  const typeSim = sims ? sims.type : u.type ? best(c.types, (t) => typeSimilarity(t, u.type, ctx.typeMatrix)) : null;
  const locSim = sims ? sims.loc : u.location ? best(c.locations, (l) => locationSimilarity(l, u.location, ctx.locationMatrix)) : null;

  const range = budgetRange(c);
  let budget: number | null = null;
  if (!u.price) warnings.push({ k: "no_price" });
  else if (range) {
    budget = budgetScore(u.price, range.lo, range.hi, settings.budgetTolerance);
    const overPct = (u.price / range.hi - 1) * 100;
    if (cashOnlyFit(c, u, range.hi, settings.budgetTolerance)) {
      // ميزانية عميل التقسيط تغطي المقدم فقط — مناسبة بشرط قدرته على باقي الأقساط
      budget = Math.max(budget, 0.6);
      warnings.push({ k: "cash_only", gap: Math.round(u.price - range.hi) });
    } else if (overPct > 0.5) warnings.push({ k: "over_budget", pct: round1(overPct) });
  }

  const size = sizeScore(c, u);
  if (size.estimated) warnings.push({ k: "size_estimated" });
  if (u.daysSinceUpdate > 60) warnings.push({ k: "stale_unit", days: Math.round(u.daysSinceUpdate) });

  const raw: Record<Factor, number | null | undefined> = {
    budget,
    location: locSim,
    type: typeSim,
    size: size.s,
    payment: u.txn === "rent" ? undefined : paymentScore(c, u),
    finishing: c.finishing == null ? undefined : u.finishing == null ? null : 1 - 0.7 * Math.abs(c.finishing - u.finishing),
    developer: !c.developer ? undefined : u.text.includes(c.developer) ? 1 : undefined,
    value: u.market ? clamp(0.7 - 0.25 * u.market.z, 0.25, 1) : undefined,
    freshness: Math.max(0.25, decay(u.daysSinceUpdate)),
  };
  const { score, confidence } = aggregate(raw, settings.weights);

  const visit = ctx.visitedPairs?.get(pair(c.id, u.id));
  const logit =
    -6 +
    6 * score +
    (c.seriousness == null ? 0 : 1.2 * (c.seriousness / 10 - 0.55)) +
    0.6 * (decay(c.daysSinceContact ?? c.createdDays) - 0.5) +
    0.5 * (decay(u.daysSinceUpdate) - 0.5) +
    (visit === "completed" ? 0.9 : visit === "upcoming" ? 0.5 : 0);
  const likelihood = sigmoid(logit);

  const commission = !u.price
    ? 0
    : u.txn === "rent"
      ? u.price * settings.rentCommissionMonths
      : (u.price * settings.saleCommission) / 100;

  const factors = {} as Record<Factor, number | null>;
  for (const f of FACTORS) factors[f] = raw[f] == null ? null : Math.round(raw[f]! * 1000) / 1000;

  return {
    clientId: c.id,
    unitId: u.id,
    score: round1(score * 100),
    confidence: Math.round(confidence * 100),
    likelihood: round1(likelihood * 100),
    commission: Math.round(commission),
    expected: Math.round(likelihood * commission),
    factors,
    warnings,
  };
}

function cashOnlyFit(c: ClientProfile, u: UnitProfile, hi: number, tolerancePct: number): boolean {
  const cap = hi * (1 + tolerancePct / 100);
  return (
    c.pay === "installment" && u.txn !== "rent" && u.remaining > 0 && u.cash > 0 &&
    u.price! > cap && u.cash <= hi && u.price! <= hi * 3
  );
}

/** "ماذا لو تغير السعر بنسبة": نفس الوحدة بسعر أقل لا يمكن أن تكون أسوأ للعميل، فينزل الحد الأدنى للميزانية معها. */
export function scoreAtPrice(m: Match, c: ClientProfile, u: UnitProfile, settings: DealSettings, deltaPct: number) {
  if (!u.price) return null;
  const k = 1 + deltaPct / 100;
  const range = budgetRange(c);
  const base = u.market && u.ppm ? Math.log(u.ppm / u.market.median) : 0;
  // الانحراف المعياري للسوق مستنتج من z الأصلي
  const sd = u.market && Math.abs(u.market.z) > 0.01 ? base / u.market.z : 0.15;
  const client = range ? { ...c, budgetMin: range.lo * Math.min(1, k), budgetMax: range.hi } : c;
  const unit: UnitProfile = {
    ...u, price: u.price * k, cash: u.cash * k, remaining: u.remaining * k, ppm: u.ppm ? u.ppm * k : null,
    market: u.market ? { ...u.market, z: u.market.z + Math.log(k) / sd } : null,
    // نص الوحدة لا يُرسل للمتصفح؛ نحافظ على نتيجة المطور المحسوبة في السيرفر
    text: m.factors.developer ? c.developer : "",
  };
  const r = scorePair(client, unit, { settings }, { type: m.factors.type, loc: m.factors.location });
  return { price: unit.price!, score: r.score, likelihood: r.likelihood };
}

/* ───────── المطابقة الكاملة ───────── */

type Rules = { tolerance: number; type: boolean; location: boolean; bedrooms: boolean; minScore: number };

const MIN_TYPE_SIM = 0.5;
const MIN_LOC_SIM = 0.6;

function relaxSteps(s: DealSettings): { rules: Rules; by: Relaxation[] }[] {
  const base: Rules = {
    tolerance: s.budgetTolerance, type: s.strictType, location: s.strictLocation, bedrooms: s.strictBedrooms, minScore: s.minScore,
  };
  const steps = [{ rules: base, by: [] as Relaxation[] }];
  if (!s.allowRelaxed) return steps;
  const by: Relaxation[] = [];
  let rules = { ...base, minScore: Math.min(s.minScore, Math.max(30, s.minScore - 15)) };
  const add = (k: Relaxation, patch: Partial<Rules>) => {
    by.push(k);
    rules = { ...rules, ...patch };
    steps.push({ rules, by: [...by] });
  };
  if (s.strictBedrooms) add("bedrooms", { bedrooms: false });
  add("budget", { tolerance: Math.max(30, s.budgetTolerance * 2) });
  if (s.strictLocation) add("location", { location: false });
  if (s.strictType) add("type", { type: false });
  return steps;
}

export function matchClient(
  c: ClientProfile,
  units: UnitProfile[],
  ctx: Ctx
): { matches: Match[]; diagnosis: ClientDiagnosis } {
  const { settings } = ctx;
  const range = budgetRange(c);
  const typeCache = new Map<string, number | null>();
  const locCache = new Map<string, number | null>();
  const cached = (m: Map<string, number | null>, k: string, fn: () => number | null) => {
    let v = m.get(k);
    if (v === undefined) m.set(k, (v = k ? fn() : null));
    return v;
  };

  const run = (rules: Rules) => {
    const rejected: Partial<Record<RejectReason, number>> = {};
    const overBudget: number[] = [];
    const found: Omit<Match, "rank">[] = [];
    let passed = 0;
    const drop = (r: RejectReason) => { rejected[r] = (rejected[r] ?? 0) + 1; };
    const localCtx = rules.tolerance === settings.budgetTolerance ? ctx : { ...ctx, settings: { ...settings, budgetTolerance: rules.tolerance } };

    for (const u of units) {
      if (ctx.soldUnits?.has(u.id)) { drop("sold"); continue; }
      if (ctx.rejectedPairs?.has(pair(c.id, u.id))) continue;
      if (c.txn && u.txn && c.txn !== u.txn) { drop("transaction"); continue; }
      const type = cached(typeCache, u.type, () => best(c.types, (t) => typeSimilarity(t, u.type, ctx.typeMatrix)));
      if (rules.type && type != null && type < MIN_TYPE_SIM) { drop("type"); continue; }
      const loc = cached(locCache, u.location, () => best(c.locations, (l) => locationSimilarity(l, u.location, ctx.locationMatrix)));
      if (rules.location && loc != null && loc < MIN_LOC_SIM) { drop("location"); continue; }
      if (rules.bedrooms && c.bedsMin != null && u.beds != null && (u.beds < c.bedsMin || u.beds > c.bedsMax!)) { drop("bedrooms"); continue; }
      if (range && u.price && u.price > range.hi * (1 + rules.tolerance / 100) && !cashOnlyFit(c, u, range.hi, rules.tolerance)) {
        drop("budget");
        // الموقع المختلف تماماً مش فرصة حقيقية حتى لو الميزانية زادت
        if (loc == null || loc >= MIN_LOC_SIM) overBudget.push(u.price);
        continue;
      }
      const m = scorePair(c, u, localCtx, { type, loc });
      if (m.score < rules.minScore) { drop("score"); continue; }
      passed++;
      found.push(m);
    }
    return { rejected, overBudget, found, passed };
  };

  // عميل بدون أي معلومة أساسية: أي ترشيح هيكون عشوائي
  if (!range && !c.types.length && !c.locations.length) {
    return { matches: [], diagnosis: { clientId: c.id, considered: units.length, passed: 0, rejected: {}, unlock: null, relaxed: [] } };
  }

  const steps = relaxSteps(settings);
  const strict = run(steps[0].rules);
  let used = strict;
  let relaxed: Relaxation[] = [];
  for (let i = 1; i < steps.length && !used.found.length; i++) {
    used = run(steps[i].rules);
    relaxed = steps[i].by;
  }
  if (!used.found.length) relaxed = [];

  const order = [...used.found].sort((a, b) => b.score - a.score || b.expected - a.expected || (a.unitId < b.unitId ? -1 : 1));
  const matches = order.slice(0, settings.perClient).map((m, i) => ({
    ...m,
    rank: i + 1,
    warnings: relaxed.length ? [...m.warnings, { k: "relaxed" as const, by: relaxed }] : m.warnings,
  }));

  return {
    matches,
    diagnosis: {
      clientId: c.id,
      considered: units.length,
      passed: strict.passed,
      rejected: strict.rejected,
      unlock: range ? unlockBudget(strict.overBudget, range.hi, settings.budgetTolerance) : null,
      relaxed,
    },
  };
}

/** أقل زيادة في الميزانية تفتح وحدات جديدة (حتى 3)، بشرط زيادة معقولة (≤ 50%) */
export function unlockBudget(prices: number[], hi: number, tolerancePct: number): ClientDiagnosis["unlock"] {
  const need = prices
    .map((p) => p / (1 + tolerancePct / 100))
    .filter((b) => b <= hi * 1.5)
    .sort((a, b) => a - b);
  if (!need.length) return null;
  const budget = Math.ceil(need[Math.min(2, need.length - 1)]);
  return { budget, pct: round1((budget / hi - 1) * 100), units: need.filter((b) => b <= budget).length };
}

/** نفس الإعلان مكرر (نفس المالك والمبنى والنوع والسعر) لا يأخذ أكثر من مكان */
export function dedupeUnits(units: UnitProfile[]): UnitProfile[] {
  const seen = new Set<string>();
  return units.filter((u) => {
    if (!u.phone || !u.price) return true;
    const k = [u.phone, u.location, u.building, u.type, u.txn, u.price, u.sqm].join("|");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ───────── أفضل توزيع (Hungarian) ───────── */

/**
 * كل وحدة تتباع مرة واحدة وكل عميل بيشتري وحدة واحدة — فاختيار "الأعلى لكل عميل" بيكرر نفس الوحدة.
 * هنا نحل مسألة التخصيص المثلى (Hungarian O(n²m)) لتعظيم إجمالي القيمة المتوقعة.
 */
export function optimalAssignment(edges: { row: string; col: string; w: number }[]): { row: string; col: string; w: number }[] {
  const valid = edges.filter((e) => e.w > 0);
  const rows = [...new Set(valid.map((e) => e.row))];
  const cols = [...new Set(valid.map((e) => e.col))];
  const n = rows.length;
  if (!n) return [];
  const m = cols.length + n; // عمود وهمي لكل صف = "بدون تخصيص"
  const ri = new Map(rows.map((r, i) => [r, i]));
  const ci = new Map(cols.map((c, i) => [c, i]));
  const cost = rows.map(() => new Float64Array(m));
  for (const e of valid) {
    const r = cost[ri.get(e.row)!];
    const j = ci.get(e.col)!;
    r[j] = Math.min(r[j], -e.w);
  }

  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1);
  const way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1).fill(Infinity);
    const used = new Uint8Array(m + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }

  const out: { row: string; col: string; w: number }[] = [];
  for (let j = 1; j <= cols.length; j++) {
    if (!p[j]) continue;
    const w = -cost[p[j] - 1][j - 1];
    if (w > 0) out.push({ row: rows[p[j] - 1], col: cols[j - 1], w });
  }
  return out.sort((a, b) => b.w - a.w);
}

/* ───────── حاسبة التمويل ───────── */

/** قسط شهري ثابت، والقيمة الحالية لأقساط المطور بسعر خصم سنوي (السعر الكاش المكافئ) */
export function installmentMath(input: { cash: number; remaining: number; years: number; annualRatePct: number }) {
  const n = Math.max(1, Math.round(input.years * 12));
  const monthly = input.remaining / n;
  const r = (1 + input.annualRatePct / 100) ** (1 / 12) - 1;
  const presentValue = r > 0 ? (monthly * (1 - (1 + r) ** -n)) / r : input.remaining;
  const cashEquivalent = input.cash + presentValue;
  const nominal = input.cash + input.remaining;
  return { months: n, monthly, presentValue, cashEquivalent, savingPct: nominal ? (1 - cashEquivalent / nominal) * 100 : 0 };
}
