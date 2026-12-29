/** تنظيف وفهم البيانات العقارية المكتوبة بحرية (عربي/إنجليزي). */
import type { ClientProfile, PayMode, RawClient, RawUnit, Txn, UnitProfile } from "./types";

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function norm(input: unknown): string {
  return String(input ?? "")
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/٫/g, ".")
    .replace(/٬/g, ",")
    .replace(/[^\p{L}\p{N}.,/+&-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** يقسم الاختيارات المتعددة: "شقة / دوبلكس" أو "زايد و أكتوبر" */
export function splitMulti(input: unknown): string[] {
  return norm(String(input ?? "").replace(/[،؛;|\n]/g, ","))
    .split(/[,/+&]| - | او | و | or | and /)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * يقرأ المبلغ. الأرقام الأقل من 1000 تعني ملايين في السوق المصري
 * ("3.5" = 3.5 مليون) لأنه لا يوجد سعر وحدة أو إيجار أقل من 1000 جنيه.
 */
export function money(input: unknown): number {
  const n = typeof input === "number" ? input : Number(norm(input).replace(/,/g, "").match(/\d+(\.\d+)?/)?.[0]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1000 ? n * 1_000_000 : n;
}

const daysSince = (d: string | null | undefined, now: number): number | null => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : Math.max(0, (now - t) / 86_400_000);
};

/* ── نوع الوحدة ── */
const TYPE_PATTERNS: [string, RegExp][] = [
  ["penthouse", /بنتهاوس|بنت هاوس|penthouse/],
  ["duplex", /دوبلكس|دوبليكس|duplex/],
  ["studio", /ستوديو|استوديو|studio/],
  ["ivilla", /اي فيلا|i ?-?villa/],
  ["townhouse", /تاون|town/],
  ["twinhouse", /توين|twin/],
  ["villa", /فيلا|فيلل|villa|standalone|ستاند/],
  ["chalet", /شاليه|chalet|cabin|كابين/],
  ["clinic", /عياده|عيادات|clinic|طبي|medical/],
  ["office", /مكتب|اداري|office|admin/],
  ["shop", /محل|تجاري|shop|retail|commercial|store/],
  ["land", /ارض|قطعه|land|plot/],
  ["building", /عماره|مبني|building/],
  ["apartment", /شقه|شقق|apartment|flat|appartment/],
];

export function canonicalType(input: unknown): string {
  const s = norm(input);
  if (!s) return "";
  return TYPE_PATTERNS.find(([, re]) => re.test(s))?.[0] ?? s;
}

const TYPE_SIM: Record<string, number> = {
  "apartment|duplex": 0.7, "apartment|penthouse": 0.65, "apartment|studio": 0.6, "apartment|ivilla": 0.45,
  "duplex|penthouse": 0.75, "duplex|ivilla": 0.7, "duplex|townhouse": 0.6, "duplex|villa": 0.4,
  "penthouse|studio": 0.3, "duplex|studio": 0.25,
  "townhouse|twinhouse": 0.85, "townhouse|villa": 0.75, "twinhouse|villa": 0.85, "ivilla|townhouse": 0.7,
  "ivilla|villa": 0.55, "ivilla|twinhouse": 0.6,
  "apartment|chalet": 0.45, "chalet|studio": 0.5, "chalet|villa": 0.4,
  "clinic|office": 0.7, "office|shop": 0.45, "clinic|shop": 0.4,
  "building|land": 0.3,
};

export type SimMatrix = Map<string, number>;
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function typeSimilarity(a: string, b: string, overrides?: SimMatrix): number {
  if (a === b) return 1;
  const k = pairKey(a, b);
  return overrides?.get(k) ?? TYPE_SIM[k] ?? 0.05;
}

/* ── الموقع ── */
const REGIONS: [string, RegExp][] = [
  ["north-coast", /الساحل|ساحل|north coast|sahel|marina|مارينا|هاسيندا|hacienda|العلمين|alamein|marassi|مراسي/],
  ["sokhna", /سخنه|sokhna|sukhna|جلاله|galala/],
  ["new-capital", /العاصمه|new capital|\br7\b|\br8\b/],
  ["mostakbal", /مستقبل|mostakbal|mustakbal/],
  ["madinaty", /مدينتي|madinaty/],
  ["rehab", /رحاب|rehab/],
  ["shorouk", /شروق|shorouk|sherouk/],
  ["obour", /عبور|obour/],
  ["new-cairo", /تجمع|القاهره الجديده|new cairo|tagamo|settlement|the brooks|ذا بروكس|بروكس|stone residence|ستون ريزيدنس|mivida|ميفيدا|hyde park|هايد بارك/],
  ["zayed", /زايد|zayed/],
  ["october", /اكتوبر|october/],
  ["zahraa-maadi", /زهراء المعادي|zahraa/],
  ["maadi", /معادي|maadi|دجله|degla/],
  ["nasr-city", /مدينه نصر|nasr city/],
  ["heliopolis", /مصر الجديده|heliopolis|هليوبوليس/],
  ["mokattam", /مقطم|mokattam/],
  ["mohandessin", /مهندسين|mohandes/],
  ["dokki", /دقي|dokki/],
  ["zamalek", /زمالك|zamalek/],
  ["haram", /هرم|فيصل|haram|faisal/],
  ["alexandria", /اسكندريه|alexandria/],
];

const REGION_SIM: Record<string, number> = {
  "october|zayed": 0.7, "madinaty|new-cairo": 0.7, "new-cairo|rehab": 0.8, "madinaty|rehab": 0.65,
  "mostakbal|new-cairo": 0.65, "madinaty|mostakbal": 0.65, "madinaty|shorouk": 0.65, "new-cairo|shorouk": 0.5,
  "new-capital|new-cairo": 0.45, "mostakbal|new-capital": 0.5, "obour|shorouk": 0.5,
  "maadi|zahraa-maadi": 0.8, "heliopolis|nasr-city": 0.7, "maadi|mokattam": 0.45, "mokattam|nasr-city": 0.45,
  "dokki|mohandessin": 0.85, "dokki|zamalek": 0.65, "mohandessin|zamalek": 0.65, "dokki|haram": 0.4,
  "new-cairo|nasr-city": 0.45, "heliopolis|new-cairo": 0.4,
};

export function regionOf(location: string): string | null {
  const s = norm(location);
  return s ? REGIONS.find(([, re]) => re.test(s))?.[0] ?? null : null;
}

const STOP = new Set(["the", "ذا", "كمبوند", "كومبوند", "compound", "مدينه", "city", "new", "residence", "ريزيدنس", "في", "in", "el", "al"]);
const tokens = (s: string) => s.split(/[\s.,/+&-]+/).map((w) => w.replace(/^ال(?=.{3,})/, "")).filter((w) => w.length > 1 && !STOP.has(w));

/** تشابه الموقع: مصفوفة المستخدم ← الاسم ← المنطقة. 0.35 = غير معروف. */
export function locationSimilarity(a: string, b: string, overrides?: SimMatrix): number {
  if (a === b) return 1;
  const custom = overrides?.get(pairKey(a, b));
  if (custom != null) return custom;

  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.length && tb.length) {
    const setB = new Set(tb);
    const common = ta.filter((w) => setB.has(w)).length;
    // اسم محتوى بالكامل داخل الآخر ("بروكس" داخل "ذا بروكس التجمع")
    if (common === Math.min(ta.length, tb.length)) return 0.95;
    const dice = (2 * common) / (ta.length + tb.length);
    if (dice >= 0.6) return 0.85;
  }
  const ra = regionOf(a);
  const rb = regionOf(b);
  if (ra && rb) {
    if (ra !== rb) return REGION_SIM[pairKey(ra, rb)] ?? 0.1;
    // العميل طلب المنطقة كلها (مثلاً "التجمع") ← أي كمبوند داخلها مناسب
    return GENERIC_REGION.test(a) || GENERIC_REGION.test(b) ? 0.95 : 0.75;
  }
  return 0.35;
}
/** اسم منطقة كاملة وليس كمبوند بعينه ("mountain view october" كمبوند، "october" منطقة) */
const GENERIC_REGION = new RegExp(
  "^(?:the |el |مدينه )?(?:" +
    [
      "(?:ال)?تجمع(?: ال(?:اول|ثالث|خامس|سادس))?", "القاهره الجديده", "new cairo", "(?:5th |fifth |1st |3rd )?settlement", "tagamo\\w*(?: \\w+)?",
      "(?:الشيخ )?زايد", "الشيخ زايد", "(?:sheikh |el sheikh |shiekh )?zayed", "(?:ال)?(?:6 |السادس من |سته )?اكتوبر", "(?:6th of |6 of |6 )?october",
      "(?:ال)?ساحل(?: الشمالي)?", "(?:north coast|sahel)", "(?:ال)?عين السخنه|(?:ال)?سخنه", "(?:ain |el )?(?:sokhna|sukhna)",
      "(?:ال)?عاصمه(?: الاداريه)?(?: الجديده)?", "new (?:administrative )?capital(?: city)?", "مدينتي", "madinaty", "(?:ال)?رحاب", "(?:al )?rehab(?: city)?",
      "(?:ال)?شروق", "(?:al )?shorouk(?: city)?", "(?:ال)?عبور", "obour(?: city)?", "(?:ال)?مستقبل(?: سيتي)?", "mostakbal(?: city)?",
      "(?:ال)?معادي", "maadi", "نصر", "nasr city", "مصر الجديده", "heliopolis", "(?:ال)?مقطم", "mokattam", "(?:ال)?مهندسين", "mohandessin",
      "(?:ال)?دقي", "dokki", "(?:ال)?زمالك", "zamalek", "(?:ال)?هرم", "haram", "(?:ال)?اسكندريه", "alexandria",
    ].join("|") +
    ")$"
);
export const isWholeRegion = (location: string) => GENERIC_REGION.test(norm(location));

export function buildMatrix(
  rows: { a: string; b: string; similarity: number }[],
  key: (s: string) => string
): SimMatrix {
  const m: SimMatrix = new Map();
  for (const r of rows) {
    const a = key(r.a);
    const b = key(r.b);
    const s = Number(r.similarity) / 100;
    if (a && b && a !== b && Number.isFinite(s)) m.set(pairKey(a, b), Math.min(1, Math.max(0, s)));
  }
  return m;
}

/* ── نوع التعامل / الدفع / التشطيب ── */
export function parseTxn(input: unknown): Txn | null {
  const s = norm(input);
  const rent = /ايجار|يوجر|تاجير|\brent|lease/.test(s);
  const sale = /بيع|شراء|يشتري|تمليك|\bsale\b|\bsell|\bbuy|\bown/.test(s);
  return rent === sale ? null : rent ? "rent" : "sale";
}

export function parsePay(input: unknown): PayMode | null {
  const s = norm(input);
  const cash = /كاش|نقد|cash/.test(s);
  const inst = /تقسيط|قسط|اقساط|install/.test(s);
  return cash === inst ? null : cash ? "cash" : "installment";
}

/** 0 = على الطوب، 0.5 = نصف تشطيب، 1 = تشطيب كامل */
export function parseFinishing(input: unknown): number | null {
  const s = norm(input);
  if (!s) return null;
  if (/نصف|نص تشطيب|semi/.test(s)) return 0.5;
  if (/\bراو\b|(^| )راو( |$)|طوب|تحت الانشاء|بدون تشطيب|core|shell|under construction/.test(s)) return 0;
  if (/كامل|سوبر|لوكس|متشطب|مفروش|fully|finished|furnish|ultra/.test(s)) return 1;
  return null;
}

/* ── الغرف والمساحة ── */
const WORD_ROOMS: [RegExp, number][] = [
  [/غرفتين|اوضتين/, 2], [/ثلاث غرف|تلات غرف|تلت اوض/, 3], [/اربع غرف/, 4], [/خمس غرف/, 5],
];
const validBeds = (n: number) => Number.isFinite(n) && n >= 0 && n <= 15;

/** حقل مخصص للغرف: "3" أو "2-3" أو "3 غرف" */
export function parseBedsField(input: unknown): [number, number] | null {
  const s = norm(input);
  if (!s) return null;
  if (/ستوديو|studio/.test(s)) return [1, 1];
  const nums = (s.match(/\d+/g) ?? []).map(Number).filter(validBeds);
  if (nums.length) return [Math.min(...nums), Math.max(...nums)];
  const w = WORD_ROOMS.find(([re]) => re.test(s));
  return w ? [w[1], w[1]] : null;
}

/** استخراج الغرف من نص حر — لازم الرقم يكون جنب كلمة غرف */
export function bedsFromText(input: unknown): number | null {
  const s = norm(input);
  const m = s.match(/(\d+) ?(?:غرف|غرفه|اوض|نوم|bed|br\b|room)/);
  if (m && validBeds(Number(m[1]))) return Number(m[1]);
  return WORD_ROOMS.find(([re]) => re.test(s))?.[1] ?? null;
}

export function parseSqm(input: unknown): number | null {
  const n = Number(norm(input).replace(/(\d),(\d{3})/g, "$1$2").match(/\d+(\.\d+)?/)?.[0]);
  return Number.isFinite(n) && n >= 15 && n <= 100_000 ? n : null;
}

/** يبحث في الأعمدة المخصصة باسم المفتاح أو عنوانه */
export function customField(
  fields: Record<string, unknown> | null | undefined,
  labels: Map<string, string>,
  re: RegExp
): unknown {
  for (const [k, v] of Object.entries(fields ?? {})) {
    if (v == null || v === "") continue;
    if (re.test(norm(k.replace(/_/g, " "))) || re.test(norm(labels.get(k) ?? ""))) return v;
  }
  return undefined;
}

const BEDS_RE = /غرف|bedroom|\bbeds?\b|\brooms?\b/;
const TXN_RE = /ايجار|بيع|rent|sale|transaction|نوع التعامل|نوع الطلب/;
const DEV_RE = /مطور|developer/;

const LOW_BUDGET_RENT = 150_000;
const LOW_BUDGET_SALE = 400_000;

export function clientProfile(c: RawClient, labels: Map<string, string>, now: number): ClientProfile {
  let lo = money(c.budget_from) || null;
  let hi = money(c.budget_to) || null;
  if (lo && hi && lo > hi) [lo, hi] = [hi, lo];

  const notes = c.additional_notes ?? "";
  let txn = parseTxn(customField(c.custom_fields, labels, TXN_RE)) ?? parseTxn(notes);
  const ref = hi ?? lo;
  // لو العميل ماحددش: حجم الميزانية نفسه بيوضح إيجار ولا شراء
  if (!txn && ref) txn = ref <= LOW_BUDGET_RENT ? "rent" : ref >= LOW_BUDGET_SALE ? "sale" : null;

  const beds = parseBedsField(c.bedrooms) ?? ((n) => (n == null ? null : ([n, n] as [number, number])))(bedsFromText(notes));
  const types = [...new Set(splitMulti(c.unit_type).map(canonicalType))];
  const locations = [...new Set(splitMulti(c.preferred_area))];

  const missing: string[] = [];
  if (!ref) missing.push("budget");
  if (!types.length) missing.push("type");
  if (!locations.length) missing.push("location");
  if (!beds) missing.push("bedrooms");
  if (!parsePay(c.payment_method)) missing.push("payment");

  return {
    id: c.id,
    name: c.customer_name || "—",
    phone: c.phone ?? "",
    employee: c.assigned_employee,
    budgetMin: lo,
    budgetMax: hi,
    txn,
    types,
    typeLabel: c.unit_type ?? "",
    locations,
    locationLabel: c.preferred_area ?? "",
    bedsMin: beds?.[0] ?? null,
    bedsMax: beds?.[1] ?? null,
    pay: parsePay(c.payment_method),
    finishing: parseFinishing(notes),
    developer: norm(c.preferred_developer),
    seriousness: c.seriousness_rating ?? null,
    daysSinceContact: daysSince(c.last_contact_date, now),
    createdDays: daysSince(c.created_at, now) ?? 0,
    missing,
  };
}

export function unitProfile(u: RawUnit, labels: Map<string, string>, now: number): UnitProfile {
  const cash = money(u.cash_required);
  const remaining = money(u.remaining);
  const price = cash + remaining || null;
  const text = [u.additional_notes, u.feedback].filter(Boolean).join(" ");
  const sqm = parseSqm(u.area);
  const bedsField = parseBedsField(customField(u.custom_fields, labels, BEDS_RE));
  const dev = customField(u.custom_fields, labels, DEV_RE);
  const created = daysSince(u.created_at, now) ?? 0;
  const contact = daysSince(u.last_contact_date, now);
  // بعض البيانات بتكتب المنطقة في خانة المساحة
  const areaAsPlace = sqm == null && u.area ? ` ${norm(u.area)}` : "";
  const txn = parseTxn(u.rent_sale);

  return {
    id: u.id,
    owner: u.customer_name || "—",
    phone: u.phone ?? "",
    employee: u.assigned_employee,
    compound: u.compound_name ?? "",
    building: u.building_number ?? "",
    location: (norm(u.compound_name) + areaAsPlace).trim(),
    txn,
    type: canonicalType(u.unit_type),
    typeLabel: u.unit_type ?? "",
    cash,
    remaining,
    price,
    sqm,
    beds: bedsField ? bedsField[1] : bedsFromText(text),
    finishing: parseFinishing(u.finishing_status),
    finishingLabel: u.finishing_status ?? "",
    text: norm([u.compound_name, dev, text].filter(Boolean).join(" ")),
    daysSinceUpdate: contact == null ? created : Math.min(contact, created),
    createdDays: created,
    ppm: price && sqm ? price / sqm : null,
    market: null,
  };
}
