"use client";

import { useRef, useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ImageIcon, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { createUnit, updateUnit, getCompoundNameOptions } from "@/lib/unit-actions";
import { getUnitDropdownOptions } from "@/lib/unit-dropdown-actions";
import { getAllEmployees } from "@/lib/client-dropdown-actions";
import { UnitDynamicSelect } from "@/components/units/unit-dynamic-select";
import type { ColumnConfig } from "@/lib/unit-config";

const maybeNum = (inner: z.ZodTypeAny) =>
  z.preprocess((v) => (v === "" ? undefined : v), inner);

const baseSchema = z.object({
  customer_name: z.string().trim().min(1),
  phone: z.string().trim().min(1),
  compound_name: z.string().trim().min(1),
  area: z.string().trim().optional().default(""),
  building_number: z.string().trim().optional().default(""),
  finishing_status: z.string().trim().optional().default(""),
  rent_sale: z.string().trim().optional().default(""),
  unit_type: z.string().trim().optional().default(""),
  cash_required: maybeNum(z.coerce.number().positive().optional()),
  remaining: maybeNum(z.coerce.number().positive().optional()),
  last_contact_date: z.string().trim().optional().default(""),
  additional_notes: z.string().trim().optional().default(""),
  feedback: z.string().trim().optional().default(""),
  assigned_employee: z.string().trim().optional().default(""),
  backup_employee: z.string().trim().optional().default(""),
});

// On create, building number is mandatory.
const createSchema = baseSchema.extend({ building_number: z.string().trim().min(1) });

type FormValues = z.output<typeof baseSchema>;

interface UnitFormProps {
  mode: "create" | "edit";
  defaultValues?: Partial<FormValues>;
  unitId?: string;
  allColumns: ColumnConfig[];
  customFieldValues?: Record<string, unknown>;
  isBackupOnly?: boolean;
}

const UNIT_NUMBER_KEY = "unit_number";

const CREATE_ERRORS: Record<string, string> = {
  "building-number-required": "رقم العمارة مطلوب",
  "unit-number-required": "رقم الوحدة مطلوب",
  "images-required": "يجب رفع صورة واحدة على الأقل للعقار",
  "upload-failed": "تعذّر رفع صور العقار، حاول مرة أخرى",
  "compound-not-allowed": "اختر اسم الكمبوند من القائمة — إضافة اسم جديد متاحة للأدمن فقط",
};

const selectClass = "flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-foreground [&>option]:text-foreground [&>option]:bg-background";

export function UnitForm({ mode, defaultValues, unitId, allColumns, customFieldValues, isBackupOnly = false }: UnitFormProps) {
  const t = useTranslations("Properties");
  const formRef = useRef<HTMLFormElement>(null);
  const enabledColumns = allColumns.filter((c) => c.enabled);
  // Unit number is rendered as a dedicated required field, not as a generic custom column.
  const customColumns = enabledColumns.filter((c) => !c.is_builtin && c.key !== UNIT_NUMBER_KEY);
  const visibleColumns = [
    ...enabledColumns.filter((c) => c.key !== UNIT_NUMBER_KEY),
    // Building number is mandatory, so it is always shown even if hidden in column settings.
    ...(enabledColumns.some((c) => c.key === "building_number")
      ? []
      : allColumns.filter((c) => c.key === "building_number")),
  ];

  const isCreate = mode === "create";
  const [unitNumber, setUnitNumber] = useState(String(customFieldValues?.[UNIT_NUMBER_KEY] ?? ""));
  const [images, setImages] = useState<Array<{ file: File; url: string }>>([]);
  const [extraErrors, setExtraErrors] = useState<{ unitNumber?: boolean; images?: boolean }>({});
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => images.forEach((i) => URL.revokeObjectURL(i.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const addImages = (files: FileList | null) => {
    if (!files) return;
    const picked = Array.from(files).filter((f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(f.name));
    if (picked.length === 0) return;
    setImages((prev) => [...prev, ...picked.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
    setExtraErrors((e) => ({ ...e, images: false }));
  };

  const removeImage = (index: number) => {
    setImages((prev) => {
      URL.revokeObjectURL(prev[index].url);
      return prev.filter((_, i) => i !== index);
    });
  };

  const [dropdownOptions, setDropdownOptions] = useState<Record<string, string[]>>({});
  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [compounds, setCompounds] = useState<{ options: string[]; canAddNew: boolean }>({ options: [], canAddNew: false });

  useEffect(() => {
    getCompoundNameOptions().then(setCompounds).catch(() => {});
    Promise.all([
      getUnitDropdownOptions("finishing_status"),
      getUnitDropdownOptions("rent_sale"),
      getUnitDropdownOptions("unit_type"),
      getAllEmployees(),
    ]).then(([fs, rs, ut, emps]) => {
      setDropdownOptions({ finishing_status: fs, rent_sale: rs, unit_type: ut });
      setEmployees(emps as { id: string; name: string }[]);
    });
  }, []);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(isCreate ? createSchema : baseSchema) as any,
    defaultValues: {
      customer_name: "",
      phone: "",
      compound_name: "",
      area: "",
      building_number: "",
      finishing_status: "",
      rent_sale: "",
      unit_type: "",
      additional_notes: "",
      feedback: "",
      ...defaultValues,
    },
  });

  const checkExtras = () => {
    if (!isCreate) return true;
    const errs = { unitNumber: !unitNumber.trim(), images: images.length === 0 };
    setExtraErrors(errs);
    return !errs.unitNumber && !errs.images;
  };

  const onSubmit = async (values: FormValues) => {
    if (!checkExtras()) return;

    const fd = new FormData();
    Object.entries(values).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        fd.append(k, String(v));
      }
    });

    const native = formRef.current ? new FormData(formRef.current) : new FormData();
    for (const col of customColumns) {
      if (col.type === "multi_select" || col.type === "checkbox") continue;
      const val = native.get(col.key);
      if (val && typeof val === "string" && val.length > 0) {
        fd.append(col.key, val);
      }
    }

    const customFields: Record<string, unknown> = {};
    for (const col of customColumns) {
      if (col.type === "multi_select") {
        // Strict: only values from the native checkboxes (which mirror col.options).
        const picked = native.getAll(`${col.key}__multi`).filter((v): v is string => typeof v === "string" && v.length > 0);
        const allowed = new Set(col.options ?? []);
        const clean = [...new Set(picked.filter((v) => allowed.has(v)))];
        if (clean.length > 0) customFields[col.key] = clean;
        continue;
      }
      if (col.type === "checkbox") {
        const val = native.get(col.key);
        if (val === "true" || val === "on") customFields[col.key] = true;
        continue;
      }
      const val = fd.get(col.key) ?? native.get(col.key);
      if (val && typeof val === "string" && val.length > 0) {
        if (col.type === "select" && !(col.options ?? []).includes(val)) continue;
        customFields[col.key] = col.type === "number" ? Number(val) : val;
      }
    }
    customFields[UNIT_NUMBER_KEY] = unitNumber.trim();
    fd.append("custom_fields", JSON.stringify(customFields));
    fd.append(UNIT_NUMBER_KEY, unitNumber.trim());

    if (!isCreate && unitId) {
      await updateUnit(unitId, fd);
      return;
    }

    images.forEach((img) => fd.append("images", img.file));
    const result = await createUnit(fd);
    if (result?.error) toast.error(CREATE_ERRORS[result.error] ?? t("errors.createFailed"));
  };

  const renderField = (col: ColumnConfig) => {
    const key = col.key;

    if (col.is_builtin) {
      switch (key) {
        case "customer_name":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar} *</Label>
              <Input id={key} {...register(key)} />
              {errors.customer_name && <p className="text-sm text-destructive">{t("errors.createFailed")}</p>}
            </div>
          );
        case "phone":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar} *</Label>
              <Input id={key} dir="ltr" {...register(key)} />
              {errors.phone && <p className="text-sm text-destructive">{t("errors.createFailed")}</p>}
            </div>
          );
        case "compound_name":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar} *</Label>
              <UnitDynamicSelect
                options={compounds.options}
                value={watch(key) ?? ""}
                onChange={(val) => setValue(key, val, { shouldValidate: !!errors.compound_name })}
                category={key}
                placeholder={compounds.canAddNew ? col.label_ar : "اختر من القائمة"}
                mode={compounds.canAddNew ? "free" : "strict"}
                invalid={!!errors.compound_name}
              />
              {errors.compound_name && <p className="text-sm text-destructive">اختر اسم الكمبوند</p>}
            </div>
          );
        case "area":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <Input id={key} {...register(key)} />
            </div>
          );
        case "building_number":
          return (
            <div key={key} className="contents">
              <div className="space-y-2">
                <Label htmlFor={key}>{col.label_ar}{isCreate && " *"}</Label>
                <Input id={key} {...register(key)} aria-invalid={!!errors.building_number} />
                {errors.building_number && <p className="text-sm text-destructive">رقم العمارة مطلوب</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor={UNIT_NUMBER_KEY}>رقم الوحدة{isCreate && " *"}</Label>
                <Input
                  id={UNIT_NUMBER_KEY}
                  value={unitNumber}
                  aria-invalid={!!extraErrors.unitNumber}
                  onChange={(e) => {
                    setUnitNumber(e.target.value);
                    if (e.target.value.trim()) setExtraErrors((x) => ({ ...x, unitNumber: false }));
                  }}
                />
                {extraErrors.unitNumber && <p className="text-sm text-destructive">رقم الوحدة مطلوب</p>}
              </div>
            </div>
          );
        case "finishing_status":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <UnitDynamicSelect
                options={dropdownOptions.finishing_status ?? []}
                value={watch(key) ?? ""}
                onChange={(val) => setValue(key, val)}
                category={key}
                placeholder={col.label_ar}
              />
            </div>
          );
        case "rent_sale":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <UnitDynamicSelect
                options={dropdownOptions.rent_sale ?? []}
                value={watch(key) ?? ""}
                onChange={(val) => setValue(key, val)}
                category={key}
                placeholder={col.label_ar}
              />
            </div>
          );
        case "unit_type":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <UnitDynamicSelect
                options={dropdownOptions.unit_type ?? []}
                value={watch(key) ?? ""}
                onChange={(val) => setValue(key, val)}
                category={key}
                placeholder={col.label_ar}
              />
            </div>
          );
        case "cash_required":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <Input id={key} type="number" dir="ltr" step="0.01" {...register(key)} />
            </div>
          );
        case "remaining":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <Input id={key} type="number" dir="ltr" step="0.01" {...register(key)} />
            </div>
          );
        case "last_contact_date":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <Input id={key} type="date" dir="ltr" {...register(key)} />
            </div>
          );
        case "additional_notes":
          return (
            <div key={key} className="space-y-2 sm:col-span-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <textarea id={key} className="flex min-h-20 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm" {...register(key)} />
            </div>
          );
        case "feedback":
          return (
            <div key={key} className="space-y-2 sm:col-span-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <textarea id={key} className="flex min-h-20 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm" {...register(key)} />
            </div>
          );
        case "assigned_employee":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <select
                id={key}
                name={key}
                className={selectClass}
                value={String(watch(key as any) ?? "")}
                onChange={(e) => setValue(key as any, e.target.value)}
                disabled={isBackupOnly}
              >
                <option value="">—</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              {isBackupOnly && (
                <p className="text-xs text-muted-foreground">لا يمكن للموظف الاحتياطي تغيير الموظف المسؤول الأساسي.</p>
              )}
            </div>
          );
        case "backup_employee":
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{col.label_ar}</Label>
              <select id={key} name={key} className={selectClass} value={String(watch(key as any) ?? "")} onChange={(e) => setValue(key as any, e.target.value)}>
                <option value="">—</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
          );
        default:
          return null;
      }
    }

    const storedMulti: string[] = Array.isArray(customFieldValues?.[key])
      ? (customFieldValues?.[key] as unknown[]).map((v) => String(v))
      : [];
    const storedCheck = customFieldValues?.[key] === true || customFieldValues?.[key] === "true";

    return (
      <div key={key} className="space-y-2">
        <Label htmlFor={key}>{col.label_ar}</Label>
        {col.type === "select" ? (
          <select id={key} name={key} className={selectClass} defaultValue={String(customFieldValues?.[key] ?? "")}>
            <option value=""></option>
            {(col.options ?? []).map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        ) : col.type === "multi_select" ? (
          <div className="space-y-1.5 rounded-lg border border-input p-2.5">
            {(col.options ?? []).map((opt) => (
              <label key={opt} className="flex cursor-pointer items-center gap-2 text-sm select-none">
                <input
                  type="checkbox"
                  name={`${key}__multi`}
                  value={opt}
                  defaultChecked={storedMulti.includes(opt)}
                  className="h-4 w-4"
                />
                <span>{opt}</span>
              </label>
            ))}
            {(col.options ?? []).length === 0 && (
              <p className="text-xs text-muted-foreground">لا توجد اختيارات معرفة لهذا العمود</p>
            )}
          </div>
        ) : col.type === "checkbox" ? (
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-input px-2.5 py-2 text-sm select-none">
            <input
              type="checkbox"
              id={key}
              name={key}
              value="true"
              defaultChecked={storedCheck}
              className="h-4 w-4"
            />
            <span className="text-muted-foreground">نعم</span>
          </label>
        ) : col.type === "textarea" ? (
          <textarea id={key} name={key} className="flex min-h-20 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm" defaultValue={String(customFieldValues?.[key] ?? "")} />
        ) : (
          <Input
            id={key}
            name={key}
            type={col.type === "number" ? "number" : col.type === "date" ? "date" : "text"}
            dir={col.type === "number" ? "ltr" : undefined}
            defaultValue={String(customFieldValues?.[key] ?? "")}
          />
        )}
      </div>
    );
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit(onSubmit, () => { checkExtras(); })} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {visibleColumns.map(renderField)}
      </div>

      {isCreate && <div className="space-y-2">
        <Label>صور العقار * <span className="text-xs font-normal text-muted-foreground">(صورة واحدة على الأقل)</span></Label>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => { addImages(e.target.files); e.target.value = ""; }}
        />
        <div className="flex flex-wrap gap-2">
          {images.map((img, i) => (
            <div key={img.url} className="relative size-20 overflow-hidden rounded-lg border">
              <img src={img.url} alt={img.file.name} className="size-full object-cover" />
              <button
                type="button"
                onClick={() => removeImage(i)}
                className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-black/60 text-white hover:bg-red-500"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addImages(e.dataTransfer.files); }}
            className={`flex size-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-xs text-muted-foreground transition-colors hover:border-muted-foreground/50 ${extraErrors.images ? "border-destructive" : "border-muted-foreground/25"}`}
          >
            <ImageIcon className="size-5" />
            إضافة صور
          </button>
        </div>
        {extraErrors.images && <p className="text-sm text-destructive">يجب رفع صورة واحدة على الأقل للعقار</p>}
      </div>}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isSubmitting}>
          {t("save")}
        </Button>
        <Button type="button" variant="outline" onClick={() => window.history.back()}>
          {mode === "edit" ? t("cancel") : t("cancel")}
        </Button>
      </div>
    </form>
  );
}
