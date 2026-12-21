import { describe, expect, it } from "vitest";
import { INITIAL_OPS_STAFF } from "@admin-dev/data/mockData";
import {
  clearAllOpsDrafts,
  readOpsDraft,
  sanitizeOpsDraftPayload,
  writeOpsDraft,
  type StorageLike,
} from "@admin-dev/data/opsDraftStorage";
import {
  commitBulkCsvMock,
  CSV_TEMPLATE_HEADER,
  getIdleTimeoutConfig,
  parseBulkProductCsv,
} from "@admin-dev/services/opsApi";

function createMemoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
    dump: () => Object.fromEntries(data.entries()),
  };
}

describe("Bulk CSV validator, role idle timeouts, and opsDraftStorage sanitizer", () => {
  const staff = INITIAL_OPS_STAFF.find((s) => s.role === "ordinary_admin")!;

  it("parses valid CSV batches and flags malformed gender, price, size, and duplicate SKUs", () => {
    const badCsv = [
      CSV_TEMPLATE_HEADER,
      "NEW-SKU-01,Specs Runner,Specs,local,men,Black,42,549000,10,5",
      "NEW-SKU-01,Duplicate SKU,Specs,local,adult,White,55,-100,-2,5",
    ].join("\n");

    const badPreview = parseBulkProductCsv(badCsv, ["EXISTING-01"]);
    expect(badPreview.canCommit).toBe(false);
    expect(badPreview.validRows).toHaveLength(1);
    expect(badPreview.errors.some((e) => e.column === "skuBaseCode")).toBe(true);
    expect(badPreview.errors.some((e) => e.column === "gender")).toBe(true);
    expect(badPreview.errors.some((e) => e.column === "sizeEu")).toBe(true);
    expect(badPreview.errors.some((e) => e.column === "priceIdr")).toBe(true);

    const blockedCommit = commitBulkCsvMock({
      csvText: badCsv,
      existingSkus: ["EXISTING-01"],
      typedConfirmationToken: "IMPORT-CSV",
      actor: staff,
    });
    expect(blockedCommit.ok).toBe(false);

    const goodCsv = [
      CSV_TEMPLATE_HEADER,
      "NEW-SKU-02,Specs Runner Pro,Specs,local,women,Cream,39,599000,12,5",
    ].join("\n");
    const goodPreview = parseBulkProductCsv(goodCsv, ["EXISTING-01"]);
    expect(goodPreview.canCommit).toBe(true);

    const mismatchToken = commitBulkCsvMock({
      csvText: goodCsv,
      existingSkus: ["EXISTING-01"],
      typedConfirmationToken: "import-csv",
      actor: staff,
    });
    expect(mismatchToken.ok).toBe(false);

    const committed = commitBulkCsvMock({
      csvText: goodCsv,
      existingSkus: ["EXISTING-01"],
      typedConfirmationToken: "IMPORT-CSV",
      actor: staff,
    });
    expect(committed.ok).toBe(true);
    if (committed.ok) {
      expect(committed.products).toHaveLength(1);
      expect(committed.audit.action).toBe("CSV_IMPORT_COMMITTED");
    }
  });

  it("returns locked role idle-timeout durations (30m Staff/Manager, 15m Developer)", () => {
    expect(getIdleTimeoutConfig("ordinary_admin")).toEqual({
      timeoutMinutes: 30,
      warningAtMinutes: 28,
      warningSeconds: 120,
    });
    expect(getIdleTimeoutConfig("admin_manager")).toEqual({
      timeoutMinutes: 30,
      warningAtMinutes: 28,
      warningSeconds: 120,
    });
    expect(getIdleTimeoutConfig("developer")).toEqual({
      timeoutMinutes: 15,
      warningAtMinutes: 13,
      warningSeconds: 120,
    });
  });

  it("recursively strips sensitive staff keys and purges drafts on logout/timeout", () => {
    const dirty = {
      name: "Compass Gazelle Draft",
      skuBaseCode: "CMP-DRAFT-01",
      password: "secret",
      pin: "123456",
      otp: "654321",
      totpCode: "112233",
      secret: "BASE32",
      token: "session_tok",
      cookie: "sid=abc",
      backupCode: "AUS9-2K4M",
      apiKey: "key_123",
      nested: { brand: "Compass", totpSecret: "XYZ" },
    };

    expect(sanitizeOpsDraftPayload(dirty)).toEqual({
      name: "Compass Gazelle Draft",
      skuBaseCode: "CMP-DRAFT-01",
      nested: { brand: "Compass" },
    });

    const mem = createMemoryStorage();
    writeOpsDraft("productForm", dirty, mem);
    const raw = JSON.stringify(mem.dump());
    expect(raw).not.toContain("BASE32");
    expect(raw).not.toContain("session_tok");
    expect(raw).not.toContain("AUS9-2K4M");
    expect(readOpsDraft("productForm", null, mem)).toEqual({
      name: "Compass Gazelle Draft",
      skuBaseCode: "CMP-DRAFT-01",
      nested: { brand: "Compass" },
    });

    clearAllOpsDrafts(mem);
    expect(mem.dump()).toEqual({});
  });
});
