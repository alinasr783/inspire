/** أنواع محرك الصفقات — بدون أي اعتماد على السيرفر حتى تُستخدم في المتصفح والاختبارات. */

export const FACTORS = [
  "budget",
  "location",
  "type",
  "size",
  "payment",
  "finishing",
  "developer",
  "value",
  "freshness",
] as const;
export type Factor = (typeof FACTORS)[number];

export type Txn = "sale" | "rent";
export type PayMode = "cash" | "installment";

export type DealSettings = {
  /** أهمية كل معيار 0..100 (نسبية — تُطبَّع تلقائياً) */
  weights: Record<Factor, number>;
  /** أقصى تجاوز مسموح للميزانية (نسبة مئوية) */
  budgetTolerance: number;
  /** معايير إلزامية */
  strictType: boolean;
  strictLocation: boolean;
  strictBedrooms: boolean;
  /** أقل درجة تظهر */
  minScore: number;
  /** عدد الترشيحات لكل عميل */
  perClient: number;
  /** اقتراح بدائل قريبة لو مفيش تطابق مباشر */
  allowRelaxed: boolean;
  /** عمولة البيع كنسبة من السعر */
  saleCommission: number;
  /** عمولة الإيجار بعدد الشهور */
  rentCommissionMonths: number;
};

export type RawClient = {
  id: string;
  customer_name: string;
  phone: string | null;
  budget_from: number | string | null;
  budget_to: number | string | null;
  payment_method: string | null;
  preferred_area: string | null;
  unit_type: string | null;
  bedrooms: string | null;
  preferred_developer: string | null;
  additional_notes: string | null;
  last_contact_date: string | null;
  seriousness_rating: number | null;
  assigned_employee: string | null;
  custom_fields: Record<string, unknown> | null;
  created_at: string;
};

export type RawUnit = {
  id: string;
  customer_name: string;
  phone: string | null;
  compound_name: string | null;
  area: string | null;
  building_number: string | null;
  finishing_status: string | null;
  rent_sale: string | null;
  unit_type: string | null;
  cash_required: number | string | null;
  remaining: number | string | null;
  last_contact_date: string | null;
  additional_notes: string | null;
  feedback: string | null;
  assigned_employee: string | null;
  custom_fields: Record<string, unknown> | null;
  created_at: string;
};

export type ClientProfile = {
  id: string;
  name: string;
  phone: string;
  employee: string | null;
  budgetMin: number | null;
  budgetMax: number | null;
  txn: Txn | null;
  types: string[];
  typeLabel: string;
  locations: string[];
  locationLabel: string;
  bedsMin: number | null;
  bedsMax: number | null;
  pay: PayMode | null;
  finishing: number | null;
  developer: string;
  seriousness: number | null;
  daysSinceContact: number | null;
  createdDays: number;
  /** العميل أتم صفقة فعلية مسجلة في الماليات */
  closed?: boolean;
  /** حقول ناقصة تقلل دقة المطابقة */
  missing: string[];
};

export type UnitProfile = {
  id: string;
  owner: string;
  phone: string;
  employee: string | null;
  compound: string;
  building: string;
  location: string;
  txn: Txn | null;
  type: string;
  typeLabel: string;
  cash: number;
  remaining: number;
  price: number | null;
  sqm: number | null;
  beds: number | null;
  finishing: number | null;
  finishingLabel: string;
  text: string;
  daysSinceUpdate: number;
  createdDays: number;
  /** سعر المتر */
  ppm: number | null;
  /** تقييم السوق مقارنة بالوحدات المماثلة */
  market: { z: number; median: number; n: number; diffPct: number } | null;
};

export type RejectReason = "sold" | "transaction" | "budget" | "type" | "location" | "bedrooms" | "score";
export type Relaxation = "budget" | "location" | "type" | "bedrooms";

export type MatchWarning =
  | { k: "over_budget"; pct: number }
  | { k: "cash_only"; gap: number }
  | { k: "size_estimated" }
  | { k: "no_price" }
  | { k: "stale_unit"; days: number }
  | { k: "relaxed"; by: Relaxation[] };

export type Match = {
  clientId: string;
  unitId: string;
  /** درجة التوافق النهائية 0..100 */
  score: number;
  /** ثقة البيانات 0..100 */
  confidence: number;
  /** مؤشر الإغلاق 0..100 */
  likelihood: number;
  commission: number;
  /** القيمة المتوقعة = المؤشر × العمولة */
  expected: number;
  /** درجة كل معيار 0..1 أو null لو البيانات ناقصة */
  factors: Record<Factor, number | null>;
  warnings: MatchWarning[];
  rank: number;
};

export type ClientDiagnosis = {
  clientId: string;
  considered: number;
  passed: number;
  rejected: Partial<Record<RejectReason, number>>;
  /** أقل ميزانية تفتح وحدات إضافية */
  unlock: { budget: number; pct: number; units: number } | null;
  relaxed: Relaxation[];
};

export type SavedDeal = {
  id: string;
  clientId: string;
  unitId: string;
  status: "pending" | "approved" | "rejected";
  score: number;
  factors: Partial<Record<Factor, number | null>> | null;
  priceAtSave: number | null;
  note: string;
  rejectReason: string;
  reasoning: string;
  createdDays: number;
  /** تقييم محدّث الآن بنفس الإعدادات (يُحسب في workspace) */
  live?: Match | null;
};

export type VisitLink = { clientId: string; unitId: string; status: string; daysAgo: number };

export type AlertItem = {
  id: string;
  kind:
    | "sold_saved"
    | "double_booked"
    | "price_changed"
    | "hot_match"
    | "new_unit"
    | "approved_no_visit"
    | "stale_pending"
    | "serious_unserved"
    | "stale_client"
    | "bargain"
    | "missing_data";
  severity: "critical" | "warning" | "opportunity" | "info";
  clientId?: string;
  unitId?: string;
  dealId?: string;
  vars: Record<string, string | number>;
};

export type MarketSegment = {
  key: string;
  label: string;
  demand: number;
  supply: number;
  /** نسبة الطلب للعرض */
  ratio: number | null;
};

export type Analytics = {
  clients: number;
  units: number;
  covered: number;
  matches: number;
  hot: number;
  avgScore: number;
  pipeline: number;
  planValue: number;
  histogram: { from: number; to: number; count: number }[];
  byType: MarketSegment[];
  byLocation: MarketSegment[];
  prices: { label: string; median: number; n: number }[];
  topUnits: { unitId: string; clients: number; avg: number }[];
  funnel: { saved: number; approved: number; visited: number; closed: number };
  learning: {
    decided: number;
    approvalRate: number | null;
    /** null = لا توجد قرارات كافية */
    suggested: Record<Factor, number> | null;
    needed: number;
  };
};

export type PlanItem = { clientId: string; unitId: string; score: number; expected: number };

export type DealsWorkspace = {
  generatedAt: string;
  clients: ClientProfile[];
  units: Record<string, UnitProfile>;
  matches: Match[];
  diagnoses: ClientDiagnosis[];
  saved: SavedDeal[];
  alerts: AlertItem[];
  analytics: Analytics;
  plan: PlanItem[];
  employees: Record<string, string>;
  isAdmin: boolean;
};
