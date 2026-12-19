"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import * as XLSX from "xlsx";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type UnitRow = {
  id: string;
  customer_name: string;
  phone: string;
  compound_name: string;
  area: string | null;
  building_number: string | null;
  finishing_status: string | null;
  rent_sale: string | null;
  unit_type: string | null;
  cash_required: number | null;
  remaining: number | null;
  last_contact_date: string | null;
  additional_notes: string | null;
  feedback: string | null;
  assigned_employee: string | null;
  backup_employee: string | null;
  custom_fields: Record<string, unknown>;
  created_by: string;
  created_at: string;
  updated_at: string;
  share_text: string | null;
  highlight: string | null;
};

type CustomColumnDef = { key: string; type: string; options: unknown };

async function validateCustomFields(
  admin: ReturnType<typeof createAdminClient>,
  customFields: Record<string, unknown>
): Promise<{ valid: Record<string, unknown>; error?: string }> {
  const { data: cols } = await admin.from("unit_column_config").select("key, type, options");
  const defs = new Map(((cols ?? []) as CustomColumnDef[]).map((c) => [c.key, c]));
  const valid: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(customFields)) {
    const def = defs.get(key);
    if (!def || def.type === "text" || def.type === "textarea" || def.type === "number" || def.type === "date") {
      valid[key] = raw;
      continue;
    }
    const opts = Array.isArray(def.options) ? def.options.map((o) => String(o)) : [];
    if (def.type === "select") {
      const v = String(raw ?? "").trim();
      if (v !== "" && !opts.includes(v)) return { valid, error: `invalid-option:${key}` };
      if (v !== "") valid[key] = v;
    } else if (def.type === "multi_select") {
      const list = Array.isArray(raw)
        ? raw.map((v) => String(v ?? "").trim()).filter(Boolean)
        : String(raw ?? "").trim()
          ? String(raw).split(/[,،\n]+/).map((v) => v.trim()).filter(Boolean)
          : [];
      if (list.some((v) => !opts.includes(v))) return { valid, error: `invalid-option:${key}` };
      if (list.length > 0) valid[key] = [...new Set(list)];
    } else if (def.type === "checkbox") {
      if (raw == null || raw === "") continue;
      if (typeof raw === "boolean") valid[key] = raw;
      else {
        const t = String(raw).trim().toLowerCase();
        if (["true", "1", "نعم", "yes"].includes(t)) valid[key] = true;
        else if (["false", "0", "لا", "no"].includes(t)) valid[key] = false;
        else return { valid, error: `invalid-option:${key}` };
      }
    } else {
      valid[key] = raw;
    }
  }
  return { valid };
}

const unitSchema = z.object({
  customer_name: z.string().trim().min(1, "customer-name-required"),
  phone: z.string().trim().min(1, "phone-required"),
  compound_name: z.string().trim().min(1, "compound-name-required"),
  area: z.string().trim().default(""),
  building_number: z.string().trim().default(""),
  finishing_status: z.string().trim().default(""),
  rent_sale: z.string().trim().default(""),
  unit_type: z.string().trim().default(""),
  cash_required: z.coerce.number().positive().optional(),
  remaining: z.coerce.number().positive().optional(),
  last_contact_date: z.string().trim().optional(),
  additional_notes: z.string().trim().default(""),
  feedback: z.string().trim().default(""),
  assigned_employee: z.string().trim().optional(),
  backup_employee: z.string().trim().optional(),
  custom_fields: z.record(z.string(), z.any()).optional().default({}),
});

/* ── Compound name: non-admins may only pick an existing value; admins may type anything ── */

async function compoundExists(admin: ReturnType<typeof createAdminClient>, name: string): Promise<boolean> {
  const { data } = await admin.from("units").select("id").eq("compound_name", name.trim()).limit(1);
  return (data ?? []).length > 0;
}

async function isAdminUser(admin: ReturnType<typeof createAdminClient>, userId: string): Promise<boolean> {
  const { data } = await admin.from("profiles").select("role").eq("id", userId).single();
  return data?.role === "admin";
}

/** Unique compound names already used in the units table + whether the current user may add new ones. */
export async function getCompoundNameOptions(): Promise<{ options: string[]; canAddNew: boolean }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { options: [], canAddNew: false };

  const admin = createAdminClient();
  const names = new Set<string>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("units")
      .select("compound_name")
      .not("compound_name", "is", null)
      .neq("compound_name", "")
      .order("compound_name", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !data) break;
    for (const r of data as { compound_name: string }[]) {
      const v = r.compound_name.trim();
      if (v) names.add(v);
    }
    if (data.length < PAGE) break;
  }

  return { options: [...names].sort((a, b) => a.localeCompare(b, "ar")), canAddNew: await isAdminUser(admin, user.id) };
}

const UNIT_NUMBER_KEY = "unit_number";
const UNIT_IMAGES_SECTION = "صور العقار";

export type CreateUnitResult = { error: "unauthorized" | "compound-not-allowed" | "building-number-required" | "unit-number-required" | "images-required" | "validation" | "create-failed" | "upload-failed" };

export async function createUnit(formData: FormData): Promise<CreateUnitResult | void> {
  const locale = await getLocale();
  const supabase = await createClient();

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) return { error: "unauthorized" };

  const raw: Record<string, FormDataEntryValue | null> = {};
  for (const key of Object.keys(unitSchema.shape)) {
    if (key === "custom_fields") continue;
    const val = formData.get(key);
    if (val !== null && val !== "") raw[key] = val;
  }

  let customFields: Record<string, unknown> = {};
  const customFieldsRaw = formData.get("custom_fields");
  if (customFieldsRaw && typeof customFieldsRaw === "string") {
    try {
      customFields = JSON.parse(customFieldsRaw);
    } catch {
      customFields = {};
    }
  }

  // Mandatory on create: building number, unit number and at least one image.
  const buildingNumber = String(raw.building_number ?? "").trim();
  if (!buildingNumber) return { error: "building-number-required" };

  const unitNumber = String(formData.get(UNIT_NUMBER_KEY) ?? customFields[UNIT_NUMBER_KEY] ?? "").trim();
  if (!unitNumber) return { error: "unit-number-required" };
  customFields[UNIT_NUMBER_KEY] = unitNumber;

  const images = formData
    .getAll("images")
    .filter((v): v is File => v instanceof File && v.size > 0 && (v.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(v.name)));
  if (images.length === 0) return { error: "images-required" };

  const parsed = unitSchema.safeParse({ ...raw, custom_fields: customFields });
  if (!parsed.success) {
    console.error("[createUnit] Validation failed:", JSON.stringify(parsed.error.flatten()));
    return { error: "validation" };
  }

  const admin = createAdminClient();

  if (!(await isAdminUser(admin, user.id)) && !(await compoundExists(admin, parsed.data.compound_name))) {
    return { error: "compound-not-allowed" };
  }

  // Make sure the unit-number column exists so it shows in the properties table.
  await admin
    .from("unit_column_config")
    .upsert(
      { key: UNIT_NUMBER_KEY, label_ar: "رقم الوحدة", label_en: "Unit No.", type: "text", sort_order: 4, enabled: true, is_builtin: false },
      { onConflict: "key", ignoreDuplicates: true }
    );

  const cfCheck = await validateCustomFields(admin, parsed.data.custom_fields ?? {});
  if (cfCheck.error) {
    console.error("[createUnit] Invalid custom option:", cfCheck.error);
    return { error: "validation" };
  }
  parsed.data.custom_fields = cfCheck.valid;

  const { data: inserted, error } = await admin
    .from("units")
    .insert({ ...parsed.data, created_by: user.id })
    .select("id")
    .single();

  if (error || !inserted) {
    console.error("[createUnit] DB insert failed:", JSON.stringify(error));
    return { error: "create-failed" };
  }

  const uploaded = await uploadInitialUnitImages(admin, inserted.id, user.id, images);
  if (uploaded === 0) {
    // A unit without images is not allowed: roll back.
    await admin.from("units").delete().eq("id", inserted.id);
    return { error: "upload-failed" };
  }

  revalidatePath("/properties", "page");
  revalidatePath("/", "layout");
  redirect(`/${locale}/properties`);
}

async function uploadInitialUnitImages(
  admin: ReturnType<typeof createAdminClient>,
  unitId: string,
  userId: string,
  files: File[]
): Promise<number> {
  const { data: section, error: sectionError } = await admin
    .from("unit_gallery_sections")
    .insert({ unit_id: unitId, name: UNIT_IMAGES_SECTION, created_by: userId, sort_order: 0 })
    .select("id")
    .single();
  if (sectionError || !section) {
    console.error("[createUnit] Gallery section failed:", JSON.stringify(sectionError));
    return 0;
  }

  const results = await Promise.all(
    files.map(async (file, i) => {
      const ext = file.name.split(".").pop() || "jpg";
      const path = `${unitId}/${section.id}/${Date.now()}_${i}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await admin.storage
        .from("unit_gallery")
        .upload(path, file, { contentType: file.type || undefined, upsert: false });
      if (upErr) {
        console.error("[createUnit] Image upload failed:", JSON.stringify(upErr));
        return false;
      }
      const { error: rowErr } = await admin.from("unit_gallery_images").insert({
        section_id: section.id,
        storage_path: path,
        original_name: file.name,
        file_size: file.size,
        content_type: file.type,
        uploaded_by: userId,
        sort_order: i,
      });
      if (rowErr) {
        await admin.storage.from("unit_gallery").remove([path]);
        return false;
      }
      return true;
    })
  );
  return results.filter(Boolean).length;
}

export async function updateUnit(id: string, formData: FormData) {
  const locale = await getLocale();
  const supabase = await createClient();

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) redirect(`/${locale}/auth/login`);

  const raw: Record<string, FormDataEntryValue | null> = {};
  for (const key of Object.keys(unitSchema.shape)) {
    if (key === "custom_fields") continue;
    const val = formData.get(key);
    if (val !== null && val !== "") raw[key] = val;
  }

  let customFields: Record<string, unknown> = {};
  const customFieldsRaw = formData.get("custom_fields");
  if (customFieldsRaw && typeof customFieldsRaw === "string") {
    try {
      customFields = JSON.parse(customFieldsRaw);
    } catch {
      customFields = {};
    }
  }

  const parsed = unitSchema.safeParse({ ...raw, custom_fields: customFields });
  if (!parsed.success) {
    redirect(`/${locale}/properties/${id}?error=validation`);
  }

  {
    const adminCheck = createAdminClient();
    const cfCheck = await validateCustomFields(adminCheck, parsed.data.custom_fields ?? {});
    if (cfCheck.error) {
      redirect(`/${locale}/properties/${id}?error=validation`);
    }
    parsed.data.custom_fields = cfCheck.valid;
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("units")
    .select("created_by, assigned_employee, backup_employee, compound_name")
    .eq("id", id)
    .single();

  if (!existing) {
    redirect(`/${locale}/properties?error=not-found`);
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const isAdmin = profile?.role === "admin";
  const isOwner = existing.created_by === user.id;
  const isAssigned = existing.assigned_employee === user.id;
  const isBackup = existing.backup_employee === user.id;

  if (!isAdmin && !isOwner && !isAssigned && !isBackup) {
    redirect(`/${locale}/properties/${id}?error=unauthorized`);
  }

  // Non-admins cannot introduce a new compound name (keeping the current one is fine).
  if (
    !isAdmin &&
    parsed.data.compound_name !== (existing.compound_name ?? "").trim() &&
    !(await compoundExists(admin, parsed.data.compound_name))
  ) {
    redirect(`/${locale}/properties/${id}?error=validation`);
  }

  const updateData: Record<string, unknown> = {
    ...parsed.data,
    updated_at: new Date().toISOString(),
  };

  // The backup employee cannot change the primary responsible employee
  if (!isAdmin && !isOwner && !isAssigned && isBackup) {
    updateData.assigned_employee = existing.assigned_employee;
  }

  const { error } = await admin
    .from("units")
    .update(updateData)
    .eq("id", id);

  if (error) {
    redirect(`/${locale}/properties/${id}?error=update-failed`);
  }

  redirect(`/${locale}/properties/${id}`);
}

export async function deleteUnit(id: string) {
  const supabase = await createClient();

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) throw new Error("unauthorized");

  const { data: existing } = await supabase
    .from("units")
    .select("created_by, assigned_employee")
    .eq("id", id)
    .single();

  if (!existing) {
    throw new Error("not-found");
  }

  const isOwner = existing.created_by === user.id;
  const isAssigned = existing.assigned_employee === user.id;

  if (!isOwner && !isAssigned) {
    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (!profile || profile.role !== "admin") {
      throw new Error("unauthorized");
    }
  }

  const admin = createAdminClient();
  const { error } = await admin.from("units").delete().eq("id", id);

  if (error) throw new Error(`delete-failed: ${error.message}`);

  return { success: true };
}

export async function updateUnitField(unitId: string, field: string, value: string | string[] | boolean) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) throw new Error("unauthorized");

  const allowedFields = [
    "customer_name", "phone", "compound_name", "area", "building_number",
    "finishing_status", "rent_sale", "unit_type", "cash_required", "remaining",
    "last_contact_date", "additional_notes", "feedback", "assigned_employee", "backup_employee",
  ];

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  const isAdmin = profile?.role === "admin";

  const { data: unit } = await admin
    .from("units")
    .select("created_by, assigned_employee, backup_employee")
    .eq("id", unitId)
    .single();

  const isOwner = unit?.created_by === user.id;
  const isAssigned = unit?.assigned_employee === user.id;
  const isBackup = unit?.backup_employee === user.id;

  if (!isAdmin && !isOwner && !isAssigned && !isBackup) {
    throw new Error("unauthorized");
  }

  // Backup employee cannot change the primary assigned employee
  if (field === "assigned_employee" && !isAdmin && !isOwner && !isAssigned && isBackup) {
    throw new Error("backup-cannot-change-primary");
  }

  if (!allowedFields.includes(field)) {
    // Strict validation against the column definition: option columns only
    // accept values from their configured options list. Anything else is
    // rejected outright ("invalid-option") — no free text, from any surface.
    const { data: colDef } = await admin
      .from("unit_column_config")
      .select("type, options")
      .eq("key", field)
      .single();
    const colType = (colDef as { type?: string } | null)?.type;
    const colOptions = Array.isArray((colDef as { options?: unknown } | null)?.options)
      ? ((colDef as { options: unknown[] }).options.map((o) => String(o)).filter(Boolean))
      : [];

    let stored: unknown;
    if (colType === "select") {
      const v = String(value ?? "").trim();
      if (v !== "" && !colOptions.includes(v)) throw new Error("invalid-option");
      stored = v || null;
    } else if (colType === "multi_select") {
      const list = Array.isArray(value)
        ? value.map((v) => String(v ?? "").trim()).filter(Boolean)
        : String(value ?? "").trim()
          ? String(value).split(/[,،\n]+/).map((v) => v.trim()).filter(Boolean)
          : [];
      const bad = list.filter((v) => !colOptions.includes(v));
      if (bad.length > 0) throw new Error("invalid-option");
      stored = [...new Set(list)];
    } else if (colType === "checkbox") {
      if (value === "" || value == null) {
        stored = null;
      } else if (typeof value === "boolean") {
        stored = value;
      } else {
        const t = String(value).trim().toLowerCase();
        if (["true", "1", "نعم", "yes"].includes(t)) stored = true;
        else if (["false", "0", "لا", "no"].includes(t)) stored = false;
        else throw new Error("invalid-option");
      }
    } else if (typeof value === "string") {
      stored = value.trim() || null;
    } else {
      stored = value;
    }

    const { data: current } = await admin.from("units").select("custom_fields").eq("id", unitId).single();
    const customFields = (current?.custom_fields ?? {}) as Record<string, unknown>;
    customFields[field] = stored;
    const { error: cfError } = await admin
      .from("units")
      .update({ custom_fields: customFields, updated_at: new Date().toISOString() })
      .eq("id", unitId);
    if (cfError) throw new Error("update-failed");
    return { success: true };
  }

  const strValue = String(value ?? "");

  if (field === "compound_name" && !isAdmin) {
    const v = strValue.trim();
    if (!v || !(await compoundExists(admin, v))) throw new Error("invalid-option");
  }

  const numericFields = ["cash_required", "remaining"];
  let updateValue: unknown = value;
  if (numericFields.includes(field)) {
    const trimmed = strValue.trim();
    updateValue = trimmed ? Number(trimmed) : null;
    if (trimmed && isNaN(updateValue as number)) updateValue = value;
  } else if (field === "last_contact_date" || field === "assigned_employee" || field === "backup_employee") {
    updateValue = strValue.trim() || null;
  }

  const { error } = await admin
    .from("units")
    .update({ [field]: updateValue, updated_at: new Date().toISOString() })
    .eq("id", unitId);

  if (error) throw new Error("update-failed");

  return { success: true };
}

export async function updateShareText(unitId: string, text: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("unauthorized");

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const isAdmin = profile?.role === "admin";

  if (!isAdmin) {
    const { data: unit } = await admin
      .from("units")
      .select("created_by, assigned_employee, backup_employee")
      .eq("id", unitId)
      .single();

    const isOwner = unit?.created_by === user.id;
    const isAssigned = unit?.assigned_employee === user.id;
    const isBackup = unit?.backup_employee === user.id;
    if (!isOwner && !isAssigned && !isBackup) {
      throw new Error("unauthorized");
    }
  }

  const { error } = await admin
    .from("units")
    .update({ share_text: text.trim() || null, updated_at: new Date().toISOString() })
    .eq("id", unitId);

  if (error) throw new Error("update-failed");

  revalidatePath("/", "layout");

  return { success: true };
}

/* ── Excel Group Import ── */

const UNIT_COLUMN_ALIASES: Record<string, string[]> = {
  customer_name: ["customer name", "name", "client name", "customer", "client", "اسم العميل", "العميل", "الاسم", "full name", "owner name"],
  phone: ["phone", "mobile", "phone number", "رقم الهاتف", "تليفون", "موبايل", "هاتف", "جوال", "cell", "owner phone", "رقم الموبايل", "رقم الجوال"],
  compound_name: ["compound", "location", "compound name", "الكمبوند", "الموقع", "المشروع", "project", "location name"],
  area: ["area", "area sqm", "sqm", "unit area", "المساحة", "مساحة", "space"],
  building_number: ["building number", "building no", "building", "block", "رقم العمارة", "المبنى", "bldg", "bldg number"],
  finishing_status: ["finishing status", "finishing", "finish", "حالة التشطيب", "التشطيب", "تشطيب", "finish status"],
  rent_sale: ["rent sale", "rent/sale", "rent or sale", "deal type", "sale rent", "إيجار بيع", "نوع الصفقة", "بيع ايجار", "نوع العقد"],
  unit_type: ["unit type", "apartment type", "property type", "نوع الوحدة", "نوع الشقة", "نوع العقار", "type"],
  cash_required: ["cash", "cash required", "required cash", "down payment", "المطلوب", "كاش", "مطلوب", "المقدم", "cash amount"],
  remaining: ["remaining", "remainder", "remaining amount", "installment", "المتبقي", "متبقي", "الأقساط", "تقسيط"],
  last_contact_date: ["last contact", "contact date", "date", "last contacted", "تاريخ التواصل", "تاريخ", "contact", "follow up date"],
  additional_notes: ["notes", "additional notes", "extra notes", "ملاحظات", "ملاحظات إضافية", "تعليقات", "comments", "note"],
  feedback: ["feedback", "فيد باك", "تقييم", "رد", "review", "client feedback"],
};

const UNIT_FIXED_COLUMNS = [
  "customer_name", "phone", "compound_name", "area", "building_number",
  "finishing_status", "rent_sale", "unit_type", "cash_required", "remaining",
  "last_contact_date", "additional_notes", "feedback",
];

const PHONE_KW = ["phone", "mobile", "tel", "telephone", "هاتف", "تليفون", "موبايل", "جوال", "cell", "موبيل"];

function mapUnitExcelColumn(excelCol: string): string {
  const cleaned = excelCol.trim().replace(/[\s_-]+/g, " ").toLowerCase();

  if (UNIT_FIXED_COLUMNS.some((c) => c.toLowerCase() === cleaned)) {
    return UNIT_FIXED_COLUMNS.find((c) => c.toLowerCase() === cleaned)!;
  }

  for (const [fixed, aliases] of Object.entries(UNIT_COLUMN_ALIASES)) {
    if (aliases.some((a) => a.replace(/[\s_-]+/g, " ").toLowerCase() === cleaned)) return fixed;
  }

  for (const [fixed, aliases] of Object.entries(UNIT_COLUMN_ALIASES)) {
    if (aliases.some((a) => {
      const norm = a.replace(/[\s_-]+/g, " ").toLowerCase();
      return cleaned.includes(norm) || norm.includes(cleaned);
    })) return fixed;
  }

  return "";
}

function normalizePhone(phone: unknown): string {
  const str = String(phone ?? "");
  if (!str) return "";
  const digits = str.replace(/\D/g, "");
  if (digits.length === 0) return "";

  const prefixes = ["10", "11", "12", "15"];

  if (digits.length === 10 && prefixes.some((p) => digits.startsWith(p))) return "0" + digits;
  if (digits.length === 11 && digits.startsWith("0") && prefixes.some((p) => digits.slice(1).startsWith(p))) return digits;
  if (digits.length === 12 && digits.startsWith("20") && prefixes.some((p) => digits.slice(2).startsWith(p))) return "0" + digits.slice(2);
  if (digits.length === 14 && digits.startsWith("0020") && prefixes.some((p) => digits.slice(4).startsWith(p))) return "0" + digits.slice(4);
  if (digits.length >= 9 && digits.length <= 10 && prefixes.some((p) => digits.startsWith(p))) return "0" + digits;

  return str;
}

function toUnitStr(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  return String(v);
}

function extractNumber(text: string): string {
  if (!text || !text.trim()) return "";
  const arabicDigits: Record<string, string> = {
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  };
  let normalized = text;
  for (const [ar, en] of Object.entries(arabicDigits)) {
    normalized = normalized.split(ar).join(en);
  }
  const match = normalized.match(/[\d.,]+/);
  if (!match) return text;
  let num = match[0].replace(/,/g, "");
  return num || text;
}

const NUMERIC_FIELDS = ["area", "cash_required", "remaining"];

function normalizeDate(text: string): string {
  if (!text || !text.trim()) return "";
  const trimmed = text.trim();

  const num = Number(trimmed);
  if (!isNaN(num) && num > 30000 && num < 100000) {
    const jsDate = new Date((num - 25569) * 86400000);
    if (!isNaN(jsDate.getTime())) return jsDate.toISOString().slice(0, 10);
  }

  const arabicDigits: Record<string, string> = {
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  };
  let s = text.trim();
  for (const [ar, en] of Object.entries(arabicDigits)) {
    s = s.split(ar).join(en);
  }
  s = s.replace(/\\/g, "/").replace(/\s+/g, "");
  const parts = s.split(/[/\-.]/).map(Number).filter((n) => !isNaN(n));
  if (parts.length < 3) return "";
  const [a, b, c] = parts;
  let day: number, month: number, year: number;
  if (a > 31) {

    year = a; month = b; day = c;
  } else if (c > 31) {

    day = a; month = b; year = c;
  } else {

    day = a; month = b; year = c;
  }
  if (year < 100) year += year < 50 ? 2000 : 1900;
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

export async function processUnitsExcel(fileBase64: string) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) throw new Error("unauthorized");

  const base64Data = fileBase64.split(",")[1] || fileBase64;
  const buffer = Buffer.from(base64Data, "base64");
  const workbook = XLSX.read(buffer, { type: "buffer" });

  let allRows: Array<Record<string, string> & { _sheet?: string }> = [];
  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    const sheetRows = XLSX.utils.sheet_to_json<Record<string, string>>(worksheet, { defval: "" });
    if (sheetRows.length > 0) {
      allRows = allRows.concat(sheetRows.map(r => ({ ...r, _sheet: sheetName })));
    }
  }

  if (allRows.length === 0) throw new Error("excel-empty");

  let headers = Object.keys(allRows[0]).filter(k => k !== "_sheet");
  const nonEmptyColumns = headers.filter((col) =>
    allRows.some((row) => (row[col] ?? "").toString().trim() !== "")
  );
  headers = nonEmptyColumns;

  const columnMap = new Map<string, string>();
  const columns: Array<{ key: string; label: string; type: string }> = [];
  for (const key of headers) {
    const fixed = mapUnitExcelColumn(key);
    const colKey = fixed && UNIT_FIXED_COLUMNS.includes(fixed) ? fixed : key;
    if (!columnMap.has(colKey)) {
      columnMap.set(colKey, key);
      columns.push({
        key: colKey,
        label: key.replace(/[_-]/g, " ").split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "),
        type: "text",
      });
    }
  }

  let cleanRows = allRows.map((row) => {
    const record: Record<string, string> & { _sheet?: string } = { _sheet: row._sheet } as any;
    for (const col of headers) record[col] = row[col] ?? "";
    return record;
  });

  cleanRows = cleanRows.filter((row) =>
    headers.some((col) => (row[col] ?? "").toString().trim() !== "")
  );

  const rows = cleanRows.map((row) => {
    const mapped: Record<string, string> = {};
    const extra: Record<string, unknown> = {};
    for (const excelCol of headers) {
      const val = toUnitStr(row[excelCol]);
      const fixed = mapUnitExcelColumn(excelCol);
      if (fixed && UNIT_FIXED_COLUMNS.includes(fixed)) {
        if (val) mapped[fixed] = val;
        else if (!(fixed in mapped)) mapped[fixed] = "";
      } else {
        extra[excelCol] = val;
      }
    }
    for (const col of UNIT_FIXED_COLUMNS) {
      if (!(col in mapped)) mapped[col] = "";
    }

    if (!mapped.compound_name && row._sheet) {
      mapped.compound_name = row._sheet;
    }

    for (const field of NUMERIC_FIELDS) {
      if (mapped[field]) {
        mapped[field] = extractNumber(mapped[field]);
      }
    }

    if (mapped.last_contact_date) {
      mapped.last_contact_date = normalizeDate(mapped.last_contact_date);
    }

    const phone = mapped.phone || "";
    return {
      mapped,
      extra_data: extra,
      phone_normalized: normalizePhone(phone),
      phone_alt_normalized: "",
      ai_notes: "",
    };
  });

  const warningsCount = rows.filter((row) => {
    const orig = row.mapped.phone || "";
    return orig && row.phone_normalized !== orig;
  }).length;

  return {
    totalRows: rows.length,
    warningsCount,
    columns,
    headers,
    rows,
  };
}

export async function confirmGroupUnits(rows: Array<{ mapped: Record<string, string> }>) {
  const locale = await getLocale();
  const supabase = await createClient();

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) redirect(`/${locale}/auth/login`);

  if (!rows || rows.length === 0) throw new Error("no-rows-to-confirm");

  const validRows: Record<string, unknown>[] = [];
  const skipped: Array<{ row: number; issues: string }> = [];

  for (let i = 0; i < rows.length; i++) {
    const raw: Record<string, unknown> = {};
    for (const key of Object.keys(unitSchema.shape)) {
      if (key === "custom_fields" || key === "assigned_employee" || key === "backup_employee") continue;
      const val = rows[i].mapped[key];
      if (val !== null && val !== undefined && val !== "") {
        raw[key] = val;
      }
    }
    raw.custom_fields = {};

    const parsed = unitSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`).join("; ");
      skipped.push({ row: i + 1, issues });
      continue;
    }

    validRows.push({
      ...parsed.data,
      created_by: user.id,
    });
  }

  if (validRows.length === 0) {
    const details = skipped.map((s) => `Row ${s.row}: ${s.issues}`).join("\n");
    throw new Error(`All ${rows.length} rows failed validation:\n${details}`);
  }

  const admin = createAdminClient();
  const { error } = await admin.from("units").insert(validRows);

  if (error) throw new Error(`DB error: ${error.message} (code: ${error.code}, details: ${error.details}, hint: ${error.hint || "none"})`);

  return {
    success: true,
    inserted: validRows.length,
    skipped: skipped.length,
    skippedDetails: skipped.map((s) => `Row ${s.row}: ${s.issues}`),
  };
}

export async function highlightRow(unitId: string, color: "green" | "red" | null) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) throw new Error("unauthorized");

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  const isAdmin = profile?.role === "admin";

  if (!isAdmin) {
    const { data: unit } = await admin
      .from("units")
      .select("created_by, assigned_employee, backup_employee")
      .eq("id", unitId)
      .single();

    const isOwner = unit?.created_by === user.id;
    const isAssigned = unit?.assigned_employee === user.id;
    const isBackup = unit?.backup_employee === user.id;
    if (!isOwner && !isAssigned && !isBackup) {
      throw new Error("unauthorized");
    }
  }

  const { error } = await admin
    .from("units")
    .update({ highlight: color, updated_at: new Date().toISOString() })
    .eq("id", unitId);

  if (error) throw new Error("update-failed");

  return { success: true };
}
