/// <reference types="vitest/globals" />
import { describe, test, expect } from "vitest";
import { applyFilters, BACKUP_ANY, BACKUP_NONE } from "@/lib/unit-filter-logic";
import type { UnitRow } from "@/lib/unit-actions";

const u = (id: string, assigned: string | null, backup: string | null) =>
  ({ id, assigned_employee: assigned, backup_employee: backup, custom_fields: {} }) as unknown as UnitRow;

const units = [u("1", "A", null), u("2", "A", "B"), u("3", "A", "C"), u("4", "B", "A"), u("5", "B", null)];
const run = (assigned: string, backup: string) =>
  applyFilters(units, { assigned_employee: assigned, backup_employee: backup }, "", [], new Set()).map((x) => x.id);

describe("primary + backup employee filter", () => {
  test("primary only matches the primary employee", () => expect(run("A", "all")).toEqual(["1", "2", "3"]));
  test("primary X with no backup", () => expect(run("A", BACKUP_NONE)).toEqual(["1"]));
  test("primary X with backup Y", () => expect(run("A", "B")).toEqual(["2"]));
  test("primary X with any backup", () => expect(run("A", BACKUP_ANY)).toEqual(["2", "3"]));
  test("backup filter alone", () => expect(run("all", "A")).toEqual(["4"]));
  test("no backup across everyone", () => expect(run("all", BACKUP_NONE)).toEqual(["1", "5"]));
});
