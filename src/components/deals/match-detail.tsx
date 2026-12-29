"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Building2, CalendarPlus, Copy, HandCoins, Loader2, MessageCircle, Sparkles, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@/i18n/navigation";
import { getDealAdvice } from "@/lib/deal-actions";
import { budgetRange, installmentMath, scoreAtPrice } from "@/lib/deals/engine";
import { FACTORS, type ClientProfile, type DealSettings, type Match, type UnitProfile } from "@/lib/deals/types";
import { clientMessage, fmt, strengths, unitName, waLink, warningText } from "./helpers";
import { Bar, ScoreRing, UnitFacts } from "./parts";

const box = "space-y-3 rounded-xl border p-4";

export function MatchDetail({ m, c, u, settings, isAdmin, onClose }: {
  m: Match; c: ClientProfile; u: UnitProfile; settings: DealSettings; isAdmin: boolean; onClose: () => void;
}) {
  const t = useTranslations("Deals");
  const locale = useLocale();
  const [priceDelta, setPriceDelta] = useState(0);
  const [years, setYears] = useState(5);
  const [rate, setRate] = useState(20);
  const [message, setMessage] = useState(() => clientMessage(t, c, u));
  const [advice, setAdvice] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const totalWeight = FACTORS.reduce((s, f) => s + settings.weights[f], 0) || 1;
  const { good, weak } = strengths(m, settings.weights);
  const range = budgetRange(c);
  const gap = range && u.price ? u.price - range.hi : null;
  const egp = t("match.egp");

  const whatIf = useMemo(() => scoreAtPrice(m, c, u, settings, priceDelta), [m, c, u, settings, priceDelta]);

  const plan = u.remaining > 0 && u.txn !== "rent" ? installmentMath({ cash: u.cash, remaining: u.remaining, years, annualRatePct: rate }) : null;

  const ask = async () => {
    setAsking(true);
    const r = await getDealAdvice(c.id, u.id, locale).catch(() => null);
    setAsking(false);
    if (r?.success) setAdvice(r.text);
    else toast.error(t("toast.aiFailed"));
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="leading-snug">{c.name} {locale === "ar" ? "←" : "→"} {unitName(u)}</DialogTitle>
          <DialogDescription>{t("detail.title")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <ScoreRing value={m.score} size={72} />
            <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">{t("match.confidence")}</dt><dd className="font-semibold tabular-nums">{m.confidence}%</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("match.likelihood")}</dt><dd className="font-semibold tabular-nums">{Math.round(m.likelihood)}%</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("match.commission")}</dt><dd className="font-semibold tabular-nums">{fmt(m.commission)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("match.expected")}</dt><dd className="font-semibold tabular-nums">{fmt(m.expected)}</dd></div>
            </dl>
          </div>
          <UnitFacts u={u} />
          <p className="text-xs text-muted-foreground">{t("detail.likelihoodHint")}</p>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" render={<Link href={`/visits/new?client=${c.id}&unit=${u.id}`} />}><CalendarPlus className="h-4 w-4" />{t("detail.visit")}</Button>
            <Button size="sm" variant="outline" render={<Link href={`/properties/${u.id}`} />}><Building2 className="h-4 w-4" />{t("detail.openUnit")}</Button>
            <Button size="sm" variant="outline" render={<Link href={`/clients/${c.id}`} />}><UserRound className="h-4 w-4" />{t("detail.openClient")}</Button>
            {isAdmin && <Button size="sm" variant="outline" render={<Link href="/finances/new" />}><HandCoins className="h-4 w-4" />{t("detail.recordDeal")}</Button>}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <section className={box}>
              <h3 className="text-sm font-semibold">{t("detail.breakdown")}</h3>
              {FACTORS.filter((f) => settings.weights[f] > 0).map((f) => (
                <div key={f} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span>{t(`factor.${f}`)} <span className="text-muted-foreground">{t("detail.weight", { n: Math.round((settings.weights[f] / totalWeight) * 100) })}</span></span>
                    <span className={m.factors[f] == null ? "text-muted-foreground" : "font-semibold tabular-nums"}>{m.factors[f] == null ? t("detail.noData") : `${Math.round(m.factors[f]! * 100)}%`}</span>
                  </div>
                  {m.factors[f] != null && <Bar value={m.factors[f]! * 100} />}
                </div>
              ))}
            </section>

            <div className="space-y-4">
              <section className={box}>
                {good.length > 0 && <p className="text-sm"><span className="font-semibold">{t("detail.strengths")}: </span>{good.map((f) => t(`factor.${f}`)).join("، ")}</p>}
                {(weak.length > 0 || m.warnings.length > 0) && (
                  <p className="text-sm"><span className="font-semibold">{t("detail.weaknesses")}: </span>{[...weak.map((f) => t(`factor.${f}`)), ...m.warnings.map((w) => warningText(t, w))].join("، ")}</p>
                )}
                {u.market && (
                  <p className="text-sm">
                    <span className="font-semibold">{t("detail.market")}: </span>
                    {u.market.diffPct <= 0 ? t("match.belowMarket", { pct: Math.abs(u.market.diffPct) }) : t("match.aboveMarket", { pct: u.market.diffPct })}
                    <span className="block text-xs text-muted-foreground">{t("detail.marketDesc", { median: fmt(u.market.median), n: u.market.n })}</span>
                  </p>
                )}
              </section>
              <section className={box}>
                <h3 className="text-sm font-semibold">{t("detail.negotiation")}</h3>
                <p className="text-sm">
                  {gap == null || !range ? t("detail.gapUnknown") : gap > 0
                    ? t("detail.gapOver", { amount: `${fmt(gap)} ${egp}`, pct: Math.round((gap / range.hi) * 1000) / 10 })
                    : t("detail.gapInside", { amount: `${fmt(-gap)} ${egp}` })}
                </p>
                {whatIf && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-sm"><label htmlFor="whatif">{t("detail.whatIf")}</label><span dir="ltr" className="tabular-nums">{priceDelta > 0 ? "+" : ""}{priceDelta}%</span></div>
                    <input id="whatif" type="range" min={-30} max={20} value={priceDelta} onChange={(e) => setPriceDelta(Number(e.target.value))} className="h-5 w-full accent-primary" />
                    <p className="text-xs text-muted-foreground" aria-live="polite">{t("detail.whatIfResult", { price: `${fmt(whatIf.price)} ${egp}`, score: Math.round(whatIf.score), likelihood: Math.round(whatIf.likelihood) })}</p>
                  </div>
                )}
              </section>
            </div>
          </div>

          {plan && (
            <section className={box}>
              <h3 className="text-sm font-semibold">{t("detail.installments")}</h3>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <label className="space-y-1 text-xs"><span>{t("detail.years")}</span><Input type="number" dir="ltr" min={1} max={20} value={years} onChange={(e) => setYears(Math.min(20, Math.max(0.5, Number(e.target.value) || 1)))} /></label>
                <label className="space-y-1 text-xs"><span>{t("detail.rate")}</span><Input type="number" dir="ltr" min={0} max={60} value={rate} onChange={(e) => setRate(Math.min(60, Math.max(0, Number(e.target.value) || 0)))} /></label>
                <div className="text-xs"><p className="text-muted-foreground">{t("detail.monthly")}</p><p className="mt-1 text-base font-bold tabular-nums">{fmt(plan.monthly)}</p></div>
                <div className="text-xs"><p className="text-muted-foreground">{t("detail.cashEquivalent")}</p><p className="mt-1 text-base font-bold tabular-nums">{fmt(plan.cashEquivalent)}</p><p className="text-muted-foreground">{t("detail.saving", { pct: Math.round(plan.savingPct) })}</p></div>
              </div>
            </section>
          )}

          <section className={box}>
            <h3 className="text-sm font-semibold">{t("detail.message")}</h3>
            <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={7} aria-label={t("detail.message")} />
            <div className="flex gap-2">
              {c.phone && <Button size="sm" render={<a href={waLink(c.phone, message)} target="_blank" rel="noreferrer" />}><MessageCircle className="h-4 w-4" />{t("detail.whatsapp")}</Button>}
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(message).then(() => toast.success(t("toast.copied")), () => toast.error(t("toast.failed")))}><Copy className="h-4 w-4" />{t("detail.copy")}</Button>
            </div>
          </section>

          <section className={box}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="text-sm font-semibold">{t("detail.ai")}</h3><p className="text-xs text-muted-foreground">{t("detail.aiHint")}</p></div>
              <Button size="sm" variant="outline" onClick={ask} disabled={asking}>{asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{t("detail.aiRun")}</Button>
            </div>
            {advice && <p className="whitespace-pre-wrap text-sm leading-relaxed">{advice}</p>}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
