/// <reference types="vitest/globals" />

import { describe, test, expect, vi, beforeEach } from "vitest";

const mockRedirect = vi.fn();
const mockGetLocale = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => {
    mockRedirect(...args);
    throw new Error("NEXT_REDIRECT");
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

vi.mock("next-intl/server", () => ({
  getLocale: () => mockGetLocale(),
}));

type Row = Record<string, unknown>;
const mockTables: Record<string, Row[]> = {};

function createMockClient() {
  let currentTable = "";
  const filters: Record<string, unknown> = {};
  let isSingle = false;
  let isDeleteOp = false;

  const queryMethods = {
    select: () => queryMethods,
    eq: (col: string, val: unknown) => {
      filters[col] = val;
      return queryMethods;
    },
    filter: () => queryMethods,
    or: () => queryMethods,
    order: () => queryMethods,
    single: () => {
      isSingle = true;
      return queryMethods;
    },
    then: (resolve: (val: { data: unknown; error: unknown }) => void) => {
      let rows = mockTables[currentTable] ?? [];
      for (const [col, val] of Object.entries(filters)) {
        if (isDeleteOp) {
          mockTables[currentTable] = rows.filter((r) => r[col] !== val);
        }
        rows = rows.filter((r) => r[col] === val);
      }
      if (isDeleteOp) {
        isDeleteOp = false;
        resolve({ data: null, error: null });
      } else if (isSingle) {
        resolve({ data: rows[0] ?? null, error: null });
      } else {
        resolve({ data: rows, error: null });
      }
    },
    insert: (row: Row) => {
      const table = mockTables[currentTable] ?? [];
      const stored = { id: `${currentTable}-${table.length + 1}`, ...row };
      table.push(stored);
      mockTables[currentTable] = table;
      const res = { data: stored, error: null };
      const chain = { select: () => chain, single: () => chain, then: (r: (v: typeof res) => void) => r(res) };
      return chain;
    },
    upsert: (row: Row) => {
      const table = mockTables[currentTable] ?? [];
      if (!table.some((r) => r.key === row.key)) table.push(row);
      mockTables[currentTable] = table;
      return Promise.resolve({ data: null, error: null });
    },
    update: (row: Partial<Row>) => {
      const rows = mockTables[currentTable] ?? [];
      for (const r of rows) {
        let match = true;
        for (const [col, val] of Object.entries(filters)) {
          if (r[col] !== val) { match = false; break; }
        }
        if (match) Object.assign(r, row);
      }
      mockTables[currentTable] = rows;
      return queryMethods;
    },
    delete: () => {
      isDeleteOp = true;
      return queryMethods;
    },
    in: () => queryMethods,
    limit: () => queryMethods,
  };

  const auth = {
    getUser: () => {
      return Promise.resolve({
        data: { user: mockCurrentUser ?? null },
        error: null,
      });
    },
  };

  const from = (table: string) => {
    currentTable = table;
    Object.keys(filters).forEach((k) => delete filters[k]);
    isSingle = false;
    isDeleteOp = false;
    return { ...queryMethods, select: () => queryMethods };
  };

  const storage = {
    from: () => ({
      upload: (path: string) => {
        if (mockUploadFails) return Promise.resolve({ data: null, error: { message: "fail" } });
        uploadedPaths.push(path);
        return Promise.resolve({ data: { path }, error: null });
      },
      remove: () => Promise.resolve({ data: null, error: null }),
    }),
  };

  return { auth, from, storage };
}

let mockCurrentUser: { id: string; email: string } | null = null;
let mockUploadFails = false;
const uploadedPaths: string[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createMockClient(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createMockClient(),
}));

import { createUnit, updateUnit, deleteUnit } from "@/lib/unit-actions";

function makeFormData(data: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(data)) {
    fd.append(k, v);
  }
  return fd;
}

describe("unit-actions", () => {
  beforeEach(() => {
    mockRedirect.mockClear();
    mockGetLocale.mockResolvedValue("ar");
    Object.keys(mockTables).forEach((k) => delete mockTables[k]);
    mockCurrentUser = { id: "550e8400-e29b-41d4-a716-446655440001", email: "staff@inspire.test" };
  });

  describe("createUnit", () => {
    const image = () => new File([new Uint8Array([1, 2, 3])], "unit.jpg", { type: "image/jpeg" });
    const valid = () => {
      const fd = makeFormData({
        customer_name: "أحمد محمد",
        phone: "01001234567",
        compound_name: "كمبوند النخيل",
        building_number: "12",
        unit_number: "304",
      });
      fd.append("images", image());
      return fd;
    };

    beforeEach(() => {
      mockUploadFails = false;
      uploadedPaths.length = 0;
      // An existing unit in the same compound, so non-admins can pick it.
      mockTables.units = [{ id: "existing", compound_name: "كمبوند النخيل" }];
    });

    test("creates a unit with building number, unit number and images, then redirects", async () => {
      await expect(createUnit(valid())).rejects.toThrow("NEXT_REDIRECT");
      expect(mockRedirect).toHaveBeenCalledWith("/ar/properties");
      expect(mockTables.units).toHaveLength(2);
      const created = mockTables.units[1];
      expect(created.building_number).toBe("12");
      expect(created.custom_fields).toEqual({ unit_number: "304" });
      expect(created.created_by).toBe("550e8400-e29b-41d4-a716-446655440001");
      expect(mockTables.unit_gallery_sections).toHaveLength(1);
      expect(mockTables.unit_gallery_images).toHaveLength(1);
      expect(uploadedPaths).toHaveLength(1);
      expect(mockTables.unit_column_config?.some((c) => c.key === "unit_number")).toBe(true);
    });

    test("non-admin cannot use a compound name that does not exist yet", async () => {
      const fd = valid();
      fd.set("compound_name", "كمبوند جديد");
      expect(await createUnit(fd)).toEqual({ error: "compound-not-allowed" });
      expect(mockTables.units).toHaveLength(1);
    });

    test("admin can add a new compound name as free text", async () => {
      mockTables.profiles = [{ id: "550e8400-e29b-41d4-a716-446655440001", role: "admin" }];
      const fd = valid();
      fd.set("compound_name", "كمبوند جديد");
      await expect(createUnit(fd)).rejects.toThrow("NEXT_REDIRECT");
      expect(mockTables.units[1].compound_name).toBe("كمبوند جديد");
    });

    test("rejects when building number is missing", async () => {
      const fd = valid();
      fd.delete("building_number");
      expect(await createUnit(fd)).toEqual({ error: "building-number-required" });
      expect(mockTables.units).toHaveLength(1);
    });

    test("rejects when unit number is missing", async () => {
      const fd = valid();
      fd.delete("unit_number");
      expect(await createUnit(fd)).toEqual({ error: "unit-number-required" });
      expect(mockTables.units).toHaveLength(1);
    });

    test("rejects when no image is uploaded", async () => {
      const fd = valid();
      fd.delete("images");
      expect(await createUnit(fd)).toEqual({ error: "images-required" });
      expect(mockTables.units).toHaveLength(1);
    });

    test("rolls back the unit when every image upload fails", async () => {
      mockUploadFails = true;
      expect(await createUnit(valid())).toEqual({ error: "upload-failed" });
      expect(mockTables.units).toHaveLength(1);
    });

    test("returns unauthorized when user is unauthenticated", async () => {
      mockCurrentUser = null;
      expect(await createUnit(valid())).toEqual({ error: "unauthorized" });
    });

    test("fails validation when customer_name is missing", async () => {
      const fd = valid();
      fd.delete("customer_name");
      expect(await createUnit(fd)).toEqual({ error: "validation" });
    });
  });

  describe("updateUnit", () => {
    test("updates a unit when user is the owner", async () => {
      mockTables.units = [
        {
          id: "unit-1",
          customer_name: "قديم",
          phone: "01000000000",
          compound_name: "قديم",
          rent_sale: "sale",
          unit_type: "apartment",
          created_by: "550e8400-e29b-41d4-a716-446655440001",
        },
        { id: "unit-2", compound_name: "جديد" },
      ];

      const fd = makeFormData({
        customer_name: "محدث",
        phone: "01001111111",
        compound_name: "جديد",
        rent_sale: "rent",
        unit_type: "villa",
      });

      await expect(updateUnit("unit-1", fd)).rejects.toThrow("NEXT_REDIRECT");
      expect(mockRedirect).toHaveBeenCalledWith("/ar/properties/unit-1");
      expect(mockTables.units[0].customer_name).toBe("محدث");
      expect(mockTables.units[0].phone).toBe("01001111111");
    });

    test("non-admin cannot change the compound to a name that does not exist", async () => {
      mockTables.units = [
        { id: "unit-1", customer_name: "قديم", phone: "01000000000", compound_name: "قديم", created_by: "550e8400-e29b-41d4-a716-446655440001" },
      ];
      const fd = makeFormData({ customer_name: "قديم", phone: "01000000000", compound_name: "غير موجود" });
      await expect(updateUnit("unit-1", fd)).rejects.toThrow("NEXT_REDIRECT");
      expect(mockRedirect).toHaveBeenCalledWith("/ar/properties/unit-1?error=validation");
      expect(mockTables.units[0].compound_name).toBe("قديم");
    });

    test("redirects unauthorized when user is not the owner", async () => {
      mockTables.units = [
        {
          id: "unit-2",
          customer_name: "مالك تاني",
          phone: "01000000000",
          rent_sale: "sale",
          unit_type: "apartment",
          created_by: "550e8400-e29b-41d4-a716-446655440002",
        },
      ];
      mockCurrentUser = { id: "other-user-id", email: "other@test.test" };

      const fd = makeFormData({
        customer_name: "محاولة تعديل",
        phone: "01000000000",
        rent_sale: "sale",
        unit_type: "apartment",
      });
      await expect(updateUnit("unit-2", fd)).rejects.toThrow("NEXT_REDIRECT");
    });
  });

  describe("deleteUnit", () => {
    test("deletes unit when user is the owner", async () => {
      mockTables.units = [
        {
          id: "unit-3",
          customer_name: "مراد حذفه",
          phone: "01000000000",
          rent_sale: "sale",
          unit_type: "apartment",
          created_by: "550e8400-e29b-41d4-a716-446655440001",
        },
      ];

      await expect(deleteUnit("unit-3")).rejects.toThrow("NEXT_REDIRECT");
      expect(mockRedirect).toHaveBeenCalledWith("/ar/properties");
      expect(mockTables.units).toHaveLength(0);
    });

    test("redirects unauthorized when user is not owner or admin", async () => {
      mockTables.units = [
        {
          id: "unit-4",
          customer_name: "مش مالك",
          phone: "01000000000",
          rent_sale: "sale",
          unit_type: "apartment",
          created_by: "550e8400-e29b-41d4-a716-446655440002",
        },
      ];
      mockCurrentUser = { id: "other-user", email: "other@test.test" };

      await expect(deleteUnit("unit-4")).rejects.toThrow("NEXT_REDIRECT");
      expect(mockRedirect).toHaveBeenCalledWith("/ar/properties?error=unauthorized");
    });

    test("redirects not-found when unit does not exist", async () => {
      mockTables.units = [];
      await expect(deleteUnit("unit-nonexistent")).rejects.toThrow("NEXT_REDIRECT");
      expect(mockRedirect).toHaveBeenCalledWith("/ar/properties?error=not-found");
    });
  });
});
