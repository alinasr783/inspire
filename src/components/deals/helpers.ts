import type { useTranslations } from "next-intl";
import { FACTORS, type ClientProfile, type Factor, type Match, type MatchWarning, type UnitProfile } from "@/lib/deals/types";
import type { SaveDealInput } from "@/lib/deal-actions";

export type T = ReturnType<typeof useTranslations<"Deals">>;

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  return fmt(n);
}

export const unitName = (u: UnitProfile | undefined) =>
  u ? [u.typeLabel, u.compound].filter(Boolean).join(" · ") || u.owner : "—";

export function budgetLabel(c: ClientProfile): string {
  const { budgetMin: a, budgetMax: b } = c;
  if (a && b) return a === b ? compact(b) : `${compact(a)} - ${compact(b)}`;
  return b ? `≤ ${compact(b)}` : a ? `≥ ${compact(a)}` : "—";
}

export const scoreText = (s: number) => (s >= 80 ? "text-primary" : s >= 60 ? "text-amber-600 dark:text-amber-400" : "text-destructive");
export const scoreBar = (s: number) => (s >= 80 ? "bg-primary" : s >= 60 ? "bg-amber-500" : "bg-destructive");

export function warningText(t: T, w: MatchWarning): string {
  switch (w.k) {
    case "over_budget": return t("warn.over_budget", { pct: w.pct });
    case "stale_unit": return t("warn.stale_unit", { days: w.days });
    case "relaxed": return t("warn.relaxed", { by: w.by.map((b) => t(`relax.${b}`)).join(" + ") });
    default: return t(`warn.${w.k}`);
  }
}

export function strengths(m: Pick<Match, "factors">, weights: Record<Factor, number>) {
  const list = FACTORS.filter((f) => m.factors[f] != null && weights[f] > 0).sort((a, b) => weights[b] - weights[a]);
  return { good: list.filter((f) => m.factors[f]! >= 0.85), weak: list.filter((f) => m.factors[f]! < 0.6) };
}

export function reasoning(t: T, m: Match, weights: Record<Factor, number>): string {
  const { good, weak } = strengths(m, weights);
  return [
    good.length ? `${t("detail.strengths")}: ${good.map((f) => t(`factor.${f}`)).join(" + ")}` : "",
    weak.length ? `${t("detail.weaknesses")}: ${weak.map((f) => t(`factor.${f}`)).join(" + ")}` : "",
    ...m.warnings.map((w) => warningText(t, w)),
  ].filter(Boolean).join(" | ");
}

export function toSaveInput(t: T, m: Match, u: UnitProfile | undefined, weights: Record<Factor, number>): SaveDealInput {
  return {
    clientId: m.clientId, unitId: m.unitId, rank: m.rank, score: m.score, confidence: m.confidence,
    price: u?.price ?? null, reasoning: reasoning(t, m, weights), factors: m.factors,
  };
}

export function clientMessage(t: T, c: ClientProfile, u: UnitProfile): string {
  return [
    t("msg.hello", { name: c.name }),
    t("msg.intro"),
    t("msg.unit", { unit: [u.typeLabel, u.compound].filter(Boolean).join(" - ") || "—" }),
    u.sqm ? t("msg.sqm", { n: fmt(u.sqm) }) : "",
    u.beds ? t("msg.beds", { n: u.beds }) : "",
    u.finishingLabel ? t("msg.finishing", { f: u.finishingLabel }) : "",
    u.price ? (u.txn === "rent" ? t("msg.rent", { price: fmt(u.price) }) : t("msg.price", { price: fmt(u.price) })) : "",
    u.price && u.remaining && u.txn !== "rent" ? t("msg.split", { cash: fmt(u.cash), remaining: fmt(u.remaining) }) : "",
    t("msg.cta"),
  ].filter(Boolean).join("\n");
}

/** رقم مصري محلي ← صيغة دولية لرابط واتساب */
export function waLink(phone: string, text: string): string {
  let d = phone.replace(/[٠-٩]/g, (x) => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).replace(/\D/g, "").replace(/^00/, "");
  if (/^01\d{9}$/.test(d)) d = `2${d}`;
  else if (/^1\d{9}$/.test(d)) d = `20${d}`;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

export async function exportMatches(
  t: T, rows: Match[], clients: Map<string, ClientProfile>, units: Record<string, UnitProfile>
): Promise<void> {
  const XLSX = await import("xlsx");
  const data = rows.map((m) => {
    const c = clients.get(m.clientId);
    const u = units[m.unitId];
    return {
      [t("compare.client")]: c?.name ?? "",
      [t("client.budget")]: c ? budgetLabel(c) : "",
      [t("plan.unit")]: unitName(u),
      [t("match.owner")]: u?.owner ?? "",
      [t("match.price")]: u?.price ?? "",
      [t("match.cash")]: u?.cash ?? "",
      [t("match.remaining")]: u?.remaining ?? "",
      [t("match.area")]: u?.sqm ?? "",
      [`${t("match.score")} %`]: m.score,
      [`${t("match.likelihood")} %`]: m.likelihood,
      [t("match.expected")]: m.expected,
      ...Object.fromEntries(FACTORS.map((f) => [`${t(`factor.${f}`)} %`, m.factors[f] == null ? "" : Math.round(m.factors[f]! * 100)])),
      [t("detail.weaknesses")]: m.warnings.map((w) => warningText(t, w)).join(" | "),
    };
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Deals");
  XLSX.writeFile(wb, `deals-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
