import { z } from "zod";
import { FACTORS, type DealSettings, type Factor } from "./types";

const W = (
  budget: number, location: number, type: number, size: number, payment: number,
  finishing: number, developer: number, value: number, freshness: number
): Record<Factor, number> => ({ budget, location, type, size, payment, finishing, developer, value, freshness });

export const PRESETS = {
  balanced: W(30, 22, 16, 12, 6, 4, 2, 4, 4),
  budget: W(50, 14, 12, 8, 8, 2, 1, 4, 1),
  location: W(20, 46, 12, 10, 4, 3, 2, 1, 2),
  investor: W(24, 16, 8, 6, 6, 2, 3, 32, 3),
  fast: W(26, 18, 12, 10, 10, 6, 1, 5, 12),
} as const;
export type PresetKey = keyof typeof PRESETS;

export const DEFAULT_SETTINGS: DealSettings = {
  weights: { ...PRESETS.balanced },
  budgetTolerance: 15,
  strictType: true,
  strictLocation: false,
  strictBedrooms: false,
  minScore: 50,
  perClient: 5,
  allowRelaxed: true,
  saleCommission: 2.5,
  rentCommissionMonths: 1,
};

const num = (min: number, max: number, d: number) => z.coerce.number().min(min).max(max).catch(d);
const D = DEFAULT_SETTINGS;

const schema = z.object({
  weights: z
    .object(Object.fromEntries(FACTORS.map((f) => [f, num(0, 100, D.weights[f])])) as Record<Factor, ReturnType<typeof num>>)
    .catch(D.weights),
  budgetTolerance: num(0, 100, D.budgetTolerance),
  strictType: z.boolean().catch(D.strictType),
  strictLocation: z.boolean().catch(D.strictLocation),
  strictBedrooms: z.boolean().catch(D.strictBedrooms),
  minScore: num(0, 95, D.minScore),
  perClient: num(1, 20, D.perClient),
  allowRelaxed: z.boolean().catch(D.allowRelaxed),
  saleCommission: num(0, 20, D.saleCommission),
  rentCommissionMonths: num(0, 12, D.rentCommissionMonths),
});

/** يصلّح أي إعدادات ناقصة أو تالفة (من localStorage أو الشبكة) بدل رفضها. */
export function parseSettings(input: unknown): DealSettings {
  const r = schema.safeParse(input ?? {});
  const s = (r.success ? r.data : D) as DealSettings;
  const total = FACTORS.reduce((a, f) => a + s.weights[f], 0);
  return total > 0 ? s : { ...s, weights: { ...D.weights } };
}
