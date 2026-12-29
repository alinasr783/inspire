"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Bookmark, Check, Clock, Eye, Loader2, TrendingDown, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isBargain } from "@/lib/deals/engine";
import type { Match, SavedDeal, UnitProfile } from "@/lib/deals/types";
import { cn } from "@/lib/utils";
import { compact, fmt, scoreBar, scoreText, warningText } from "./helpers";

export const selectClass =
  "h-9 min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-background [&>option]:text-foreground";

export function ScoreRing({ value, size = 48 }: { value: number; size?: number }) {
  const r = 20;
  const len = 2 * Math.PI * r;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 48 48" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="24" cy="24" r={r} fill="none" strokeWidth="4" className="stroke-foreground/10" />
        <circle cx="24" cy="24" r={r} fill="none" strokeWidth="4" strokeLinecap="round" stroke="currentColor"
          strokeDasharray={`${(len * Math.min(100, value)) / 100} ${len}`} className={scoreText(value)} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-sm font-bold tabular-nums">{Math.round(value)}</span>
    </div>
  );
}

export function Bar({ value, className }: { value: number; className?: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
      <div className={cn("h-full rounded-full", className ?? scoreBar(value))} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
    </div>
  );
}

export function StatusBadge({ status }: { status: SavedDeal["status"] }) {
  const t = useTranslations("Deals");
  const Icon = status === "approved" ? Check : status === "rejected" ? X : Clock;
  return (
    <Badge variant={status === "approved" ? "default" : status === "rejected" ? "destructive" : "outline"}>
      <Icon />{t(`status.${status}`)}
    </Badge>
  );
}

export function UnitFacts({ u }: { u: UnitProfile }) {
  const t = useTranslations("Deals");
  const facts = [
    u.price ? `${compact(u.price)} ${t("match.egp")}` : t("match.noPrice"),
    u.sqm ? t("match.sqm", { n: fmt(u.sqm) }) : "",
    u.beds ? t("match.beds", { n: u.beds }) : "",
    u.finishingLabel,
    u.ppm && u.txn !== "rent" ? t("match.ppm", { n: fmt(u.ppm) }) : "",
  ].filter(Boolean);
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {facts.map((f, i) => <span key={i} className={cn(i === 0 && "font-semibold text-foreground")}>{f}</span>)}
    </p>
  );
}

export function MatchRow({
  m, title, sub, unit, saved, selected, busy, onSelect, onOpen, onSave, onApprove, onReject,
}: {
  m: Match; title: string; sub?: string; unit: UnitProfile; saved?: SavedDeal; selected: boolean; busy: boolean;
  onSelect: () => void; onOpen: () => void; onSave: () => void; onApprove: () => void; onReject: () => void;
}) {
  const t = useTranslations("Deals");
  return (
    <li className={cn("flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center sm:px-4", selected && "bg-primary/5")}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <input type="checkbox" checked={selected} onChange={onSelect} aria-label={`${t("match.select")}: ${title}`} className="h-4 w-4 shrink-0 accent-primary" />
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ScoreRing value={m.score} />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold">{title}</span>
              {saved && <StatusBadge status={saved.status} />}
              {unit.createdDays <= 7 && <Badge variant="outline">{t("match.new")}</Badge>}
              {isBargain(unit) && <Badge variant="outline"><TrendingDown />{t("match.belowMarket", { pct: Math.abs(unit.market!.diffPct) })}</Badge>}
            </div>
            <UnitFacts u={unit} />
            {(sub || m.warnings.length > 0) && (
              <p className="text-xs text-muted-foreground">
                {[sub, ...m.warnings.map((w) => warningText(t, w))].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
        </button>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 ps-7 sm:ps-0">
        <dl className="flex gap-4 text-xs">
          <div><dt className="text-muted-foreground">{t("match.likelihood")}</dt><dd className="font-semibold tabular-nums">{Math.round(m.likelihood)}%</dd></div>
          <div><dt className="text-muted-foreground">{t("match.expected")}</dt><dd className="font-semibold tabular-nums">{compact(m.expected)}</dd></div>
        </dl>
        <div className="flex gap-1">
          <Button size="icon-sm" variant="ghost" onClick={onOpen} aria-label={t("match.details")} title={t("match.details")}><Eye className="h-4 w-4" /></Button>
          {!saved && <Button size="icon-sm" variant="ghost" onClick={onSave} disabled={busy} aria-label={t("match.save")} title={t("match.save")}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bookmark className="h-4 w-4" />}</Button>}
          {saved?.status !== "approved" && <Button size="icon-sm" variant="ghost" onClick={onApprove} disabled={busy} aria-label={t("match.approve")} title={t("match.approve")}><Check className="h-4 w-4 text-primary" /></Button>}
          <Button size="icon-sm" variant="ghost" onClick={onReject} disabled={busy} aria-label={t("match.reject")} title={t("match.reject")}><X className="h-4 w-4 text-destructive" /></Button>
        </div>
      </div>
    </li>
  );
}

const REASONS = ["price", "location", "size", "finishing", "client", "owner"] as const;

export function RejectDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: (reason: string) => void }) {
  const t = useTranslations("Deals");
  const [reason, setReason] = useState("");
  const close = () => { setReason(""); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("reject.title")}</DialogTitle>
          <DialogDescription>{t("reject.desc")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {REASONS.map((r) => {
              const label = t(`reject.${r}`);
              return <Button key={r} size="sm" variant={reason === label ? "default" : "outline"} aria-pressed={reason === label} onClick={() => setReason(label)}>{label}</Button>;
            })}
          </div>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("reject.other")} aria-label={t("reject.title")} maxLength={500} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close}>{t("reject.cancel")}</Button>
            <Button variant="destructive" onClick={() => { onConfirm(reason.trim()); close(); }}>{t("reject.confirm")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
