"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_SETTINGS, parseSettings, PRESETS, type PresetKey } from "@/lib/deals/settings";
import { FACTORS, type DealSettings } from "@/lib/deals/types";

function Slider({ id, label, value, min, max, step = 1, suffix = "%", onChange }: {
  id: string; label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-sm"><label htmlFor={id}>{label}</label><span className="tabular-nums text-muted-foreground">{value}{suffix}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-5 w-full accent-primary" />
    </div>
  );
}

/** يُركَّب عند الفتح فقط، فالمسودة تبدأ دائماً من الإعدادات الحالية */
export function SettingsDialog({ settings, onApply, onClose }: { settings: DealSettings; onApply: (s: DealSettings) => void; onClose: () => void }) {
  const t = useTranslations("Deals");
  const [draft, setDraft] = useState(settings);
  const patch = (p: Partial<DealSettings>) => setDraft((d) => ({ ...d, ...p }));
  const total = FACTORS.reduce((s, f) => s + draft.weights[f], 0) || 1;
  const isPreset = (k: PresetKey) => FACTORS.every((f) => PRESETS[k][f] === draft.weights[f]);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("set.title")}</DialogTitle>
          <DialogDescription>{t("set.desc")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{t("set.presets")}</h3>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
                <Button key={k} size="sm" variant={isPreset(k) ? "default" : "outline"} aria-pressed={isPreset(k)} onClick={() => patch({ weights: { ...PRESETS[k] } })}>{t(`set.preset.${k}`)}</Button>
              ))}
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{t("set.weights")}</h3>
            <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {FACTORS.map((f) => (
                <div key={f} className="space-y-1.5">
                  <div className="flex justify-between text-sm"><label htmlFor={`w-${f}`}>{t(`factor.${f}`)}</label><span className="tabular-nums text-muted-foreground">{Math.round((draft.weights[f] / total) * 100)}%</span></div>
                  <input id={`w-${f}`} type="range" min={0} max={60} value={draft.weights[f]} onChange={(e) => patch({ weights: { ...draft.weights, [f]: Number(e.target.value) } })} className="h-5 w-full accent-primary" />
                </div>
              ))}
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{t("set.rules")}</h3>
            {(["strictType", "strictLocation", "strictBedrooms"] as const).map((k) => (
              <div key={k} className="flex items-center justify-between gap-4 text-sm"><label htmlFor={k}>{t(`set.${k}`)}</label><Switch id={k} checked={draft[k]} onCheckedChange={(v) => patch({ [k]: v })} /></div>
            ))}
            <div className="flex items-center justify-between gap-4 text-sm"><label htmlFor="allowRelaxed">{t("set.relaxed")}</label><Switch id="allowRelaxed" checked={draft.allowRelaxed} onCheckedChange={(v) => patch({ allowRelaxed: v })} /></div>
            <div className="grid gap-x-8 gap-y-3 pt-1 sm:grid-cols-3">
              <Slider id="tolerance" label={t("set.tolerance")} value={draft.budgetTolerance} min={0} max={50} onChange={(v) => patch({ budgetTolerance: v })} />
              <Slider id="minScore" label={t("set.minScore")} value={draft.minScore} min={0} max={90} step={5} onChange={(v) => patch({ minScore: v })} />
              <Slider id="perClient" label={t("set.perClient")} value={draft.perClient} min={1} max={20} suffix="" onChange={(v) => patch({ perClient: v })} />
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{t("set.money")}</h3>
            <div className="grid grid-cols-2 gap-4">
              <label className="space-y-1.5 text-sm"><span>{t("set.saleCommission")}</span><Input type="number" dir="ltr" min={0} max={20} step={0.1} value={draft.saleCommission} onChange={(e) => patch({ saleCommission: Number(e.target.value) })} /></label>
              <label className="space-y-1.5 text-sm"><span>{t("set.rentMonths")}</span><Input type="number" dir="ltr" min={0} max={12} step={0.5} value={draft.rentCommissionMonths} onChange={(e) => patch({ rentCommissionMonths: Number(e.target.value) })} /></label>
            </div>
          </section>
          <div className="flex justify-between gap-2 border-t pt-4">
            <Button variant="ghost" onClick={() => setDraft(DEFAULT_SETTINGS)}>{t("set.reset")}</Button>
            <Button onClick={() => { onApply(parseSettings(draft)); onClose(); }}>{t("set.apply")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
