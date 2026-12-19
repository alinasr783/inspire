import type { ColumnConfig } from "@/lib/unit-config";
import type { UnitRow } from "@/lib/unit-actions";

export const BUILTIN_DROPDOWN_KEYS = [
  "finishing_status",
  "rent_sale",
  "unit_type",
  "compound_name",
  "area",
];

export const BACKUP_NONE = "__none__";
export const BACKUP_ANY = "__any__";

function toDateOnly(dateStr: string): string {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

export function applyFilters(
  units: UnitRow[],
  filters: Record<string, string>,
  search: string,
  customColumns: ColumnConfig[],
  duplicatePhones: Set<string>,
  skipKey?: string,
): UnitRow[] {
  let result = units;

  if (search) {
    result = result.filter((u) =>
      [u.customer_name, u.phone, u.compound_name, u.additional_notes, u.feedback].some(
        (v) => (v ?? "").toLowerCase().includes(search)
      )
    );
  }

  for (const key of BUILTIN_DROPDOWN_KEYS) {
    if (key === skipKey) continue;
    const val = filters[key];
    if (val && val !== "all") {
      result = result.filter((u) => u[key as keyof UnitRow] === val);
    }
  }

  if (filters.cash_from && "cash_from" !== skipKey) {
    const min = Number(filters.cash_from);
    if (!isNaN(min)) result = result.filter((u) => (u.cash_required ?? 0) >= min);
  }
  if (filters.cash_to && "cash_to" !== skipKey) {
    const max = Number(filters.cash_to);
    if (!isNaN(max)) result = result.filter((u) => (u.cash_required ?? 0) <= max);
  }
  if (filters.remaining_from && "remaining_from" !== skipKey) {
    const min = Number(filters.remaining_from);
    if (!isNaN(min)) result = result.filter((u) => (u.remaining ?? 0) >= min);
  }
  if (filters.remaining_to && "remaining_to" !== skipKey) {
    const max = Number(filters.remaining_to);
    if (!isNaN(max)) result = result.filter((u) => (u.remaining ?? 0) <= max);
  }

  if (filters.assigned_employee && filters.assigned_employee !== "all" && "assigned_employee" !== skipKey) {
    result = result.filter((u) => u.assigned_employee === filters.assigned_employee);
  }

  // Backup employee: "__none__" = no backup, "__any__" = has any backup, otherwise a specific employee id.
  const backup = filters.backup_employee;
  if (backup && backup !== "all" && "backup_employee" !== skipKey) {
    if (backup === BACKUP_NONE) result = result.filter((u) => !u.backup_employee);
    else if (backup === BACKUP_ANY) result = result.filter((u) => !!u.backup_employee);
    else result = result.filter((u) => u.backup_employee === backup);
  }

  if (filters.last_contact_from && "last_contact_from" !== skipKey) {
    const from = toDateOnly(filters.last_contact_from);
    if (from) {
      result = result.filter((u) => {
        if (!u.last_contact_date) return false;
        return toDateOnly(u.last_contact_date) >= from;
      });
    }
  }
  if (filters.last_contact_to && "last_contact_to" !== skipKey) {
    const to = toDateOnly(filters.last_contact_to);
    if (to) {
      result = result.filter((u) => {
        if (!u.last_contact_date) return false;
        return toDateOnly(u.last_contact_date) <= to;
      });
    }
  }

  for (const col of customColumns) {
    if (col.key === skipKey) continue;
    const val = filters[col.key];
    if (val && val !== "all") {
      const term = val.toLowerCase();
      result = result.filter((u) => {
        const cv = (u.custom_fields as Record<string, unknown>)?.[col.key];
        if (cv == null || cv === "") return false;
        if (typeof cv === "boolean") {
          return (cv ? "نعم" : "لا").toLowerCase().includes(term) || String(cv).toLowerCase().includes(term);
        }
        const text = Array.isArray(cv)
          ? cv.map((v) => String(v)).join(" ")
          : String(cv);
        return text.toLowerCase().includes(term);
      });
    }
  }

  if (filters.duplicate_phone === "1" && "duplicate_phone" !== skipKey) {
    result = result.filter((u) => u.phone && duplicatePhones.has(u.phone));
  }

  return result;
}
