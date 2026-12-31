import { StaffPasswordSchema, TotpCodeSchema } from "@aus/shared/contracts/auth";
import { ProductSchema, type Product } from "@aus/shared/contracts/catalog";
import {
  CouponSchema,
  CourierSchema,
  type Coupon,
  type Courier,
  type FeeConfig,
} from "@aus/shared/contracts/checkout";
import {
  VALID_ORDER_TRANSITIONS,
  type BrandOrigin,
  type Gender,
  type OrderStatus,
  type PiiAccessScope,
  type StaffRole,
} from "@aus/shared/contracts/common";
import {
  FeeConfigUpdateSchema,
  PiiBreakGlassGrantSchema,
  PiiBreakGlassRequestSchema,
  TypedConfirmationHeaderSchema,
} from "@aus/shared/contracts/governance";
import { normalizeColorKey, slugify } from "@aus/shared/utils/format";
import {
  generateNonSequentialId,
  generatePublicProductIdPair,
} from "@aus/shared/utils/ids";
import type {
  ActivePiiGrant,
  AuditLogEntry,
  AuditScope,
  OpsFlashSale,
  OpsOrder,
  OpsReturn,
  OpsStaffMember,
  ProductFormDraft,
} from "../data/mockData";

// shortcut: Stage 1 in-memory mock service adapter gated by VITE_USE_MOCKS=true; live fetch to admin-dev-api wired in Stage 2 US-023
export function isOpsMockMode(): boolean {
  return import.meta.env.VITE_USE_MOCKS !== "false";
}

export const SANDBOX_STAFF_PASSWORD = "AusStaff!2026";
export const SANDBOX_BACKUP_CODES = [
  "AUS9-2K4M",
  "PX7L-8N1Q",
  "W3R6-T9VB",
  "H5C2-J8ZD",
  "M4Q9-K7LP",
  "R8N1-X3FW",
  "T6V2-B9SY",
  "D3Z7-P4GH",
] as const;

export const ROLE_IDLE_TIMEOUT_MINUTES: Record<StaffRole, 15 | 30> = {
  ordinary_admin: 30,
  admin_manager: 30,
  developer: 15,
};

export function getIdleTimeoutConfig(role: StaffRole): {
  timeoutMinutes: 15 | 30;
  warningAtMinutes: number;
  warningSeconds: 120;
} {
  const timeoutMinutes = ROLE_IDLE_TIMEOUT_MINUTES[role];
  return {
    timeoutMinutes,
    warningAtMinutes: timeoutMinutes - 2,
    warningSeconds: 120,
  };
}

export function createAuditEntry(
  scope: AuditScope,
  action: string,
  actor: OpsStaffMember | { fullName: string; role: StaffRole },
  target: string,
  before: string,
  after: string
): AuditLogEntry {
  return {
    id: `aud_${generateNonSequentialId(18)}`,
    scope,
    action,
    actor: `${actor.fullName} (${actor.role})`,
    target,
    before,
    after,
    at: new Date().toISOString(),
  };
}

export function verifyTypedConfirmation(
  typedToken: string,
  expectedToken: string
): { ok: true } | { ok: false; status: 422; error: string } {
  const parsed = TypedConfirmationHeaderSchema.safeParse({
    typedConfirmationToken: typedToken,
  });
  if (!parsed.success || typedToken !== expectedToken) {
    return {
      ok: false,
      status: 422,
      error: `Confirmation token mismatch. Type exact "${expectedToken}" (case-sensitive).`,
    };
  }
  return { ok: true };
}

export function authenticateStaffStep1Mock(input: {
  identifier: string;
  password: string;
  staffList: OpsStaffMember[];
}):
  | {
      ok: true;
      status: 200;
      mfaRequired: true;
      staff: OpsStaffMember;
    }
  | {
      ok: true;
      status: 200;
      mfaRequired: false;
      totpReminderRequired: true;
      staff: OpsStaffMember;
    }
  | {
      ok: false;
      status: 401 | 403;
      code:
        | "INVALID_CREDENTIALS"
        | "ACCOUNT_SUSPENDED"
        | "ONBOARDING_EMAIL_REQUIRED"
        | "ONBOARDING_TOTP_REQUIRED";
      error: string;
    } {
  const normalized = input.identifier.trim().toLowerCase();
  const pwCheck = StaffPasswordSchema.safeParse(input.password);
  if (!pwCheck.success || input.password !== SANDBOX_STAFF_PASSWORD) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      error: `Invalid email/username or password. Sandbox password: ${SANDBOX_STAFF_PASSWORD}`,
    };
  }

  const staff = input.staffList.find(
    (s) =>
      s.email.toLowerCase() === normalized ||
      s.username.toLowerCase() === normalized
  );
  if (!staff) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      error: "Staff account not found.",
    };
  }
  if (staff.suspended) {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      error: "This staff account is suspended. Contact an Admin Manager or Developer.",
    };
  }
  if (!staff.emailVerified) {
    return {
      ok: false,
      status: 403,
      code: "ONBOARDING_EMAIL_REQUIRED",
      error: "Complete your 24-hour email verification before signing in.",
    };
  }
  if (staff.status !== "active") {
    return {
      ok: false,
      status: 403,
      code: "ONBOARDING_TOTP_REQUIRED",
      error: "Complete staff onboarding before accessing Operations.",
    };
  }
  if (staff.totpEnabled) {
    return { ok: true, status: 200, mfaRequired: true, staff };
  }
  return {
    ok: true,
    status: 200,
    mfaRequired: false,
    totpReminderRequired: true,
    staff,
  };
}

export function verifyStaffSecondFactorMock(input: {
  totpOrBackup: string;
  usedTotpCodes?: string[];
  usedBackupCodes?: string[];
}):
  | { ok: true; consumedTotp?: string; consumedBackup?: string }
  | { ok: false; status: 422; code: "INVALID_TOTP" | "REPLAYED_TOTP" | "INVALID_BACKUP_CODE"; error: string } {
  const code = input.totpOrBackup.trim().toUpperCase();
  if (/^\d{6}$/.test(code)) {
    if (input.usedTotpCodes?.includes(code)) {
      return {
        ok: false,
        status: 422,
        code: "REPLAYED_TOTP",
        error: "That TOTP code was already used within the 30-second window.",
      };
    }
    return { ok: true, consumedTotp: code };
  }

  if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
    const isValidBackup =
      (SANDBOX_BACKUP_CODES as readonly string[]).includes(code) &&
      !input.usedBackupCodes?.includes(code);
    if (!isValidBackup) {
      return {
        ok: false,
        status: 422,
        code: "INVALID_BACKUP_CODE",
        error: "Backup code is invalid or has already been used.",
      };
    }
    return { ok: true, consumedBackup: code };
  }

  return {
    ok: false,
    status: 422,
    code: "INVALID_TOTP",
    error: "Enter a 6-digit Google Authenticator TOTP code or unused backup code.",
  };
}

export function authenticateStaffMock(input: {
  email: string;
  password: string;
  totpOrBackup: string;
  staffList: OpsStaffMember[];
  usedTotpCodes?: string[];
  usedBackupCodes?: string[];
}):
  | {
      ok: true;
      status: 200;
      staff: OpsStaffMember;
      consumedTotp?: string;
      consumedBackup?: string;
    }
  | {
      ok: false;
      status: 401 | 403 | 422;
      code:
        | "INVALID_CREDENTIALS"
        | "ACCOUNT_SUSPENDED"
        | "ONBOARDING_EMAIL_REQUIRED"
        | "ONBOARDING_TOTP_REQUIRED"
        | "INVALID_TOTP"
        | "REPLAYED_TOTP"
        | "INVALID_BACKUP_CODE";
      error: string;
    } {
  const step1 = authenticateStaffStep1Mock({
    identifier: input.email,
    password: input.password,
    staffList: input.staffList,
  });
  if (!step1.ok) return step1;
  if (!step1.mfaRequired) {
    return {
      ok: false,
      status: 403,
      code: "ONBOARDING_TOTP_REQUIRED",
      error: "Complete Google Authenticator TOTP setup before accessing Operations.",
    };
  }
  const step2 = verifyStaffSecondFactorMock({
    totpOrBackup: input.totpOrBackup,
    usedTotpCodes: input.usedTotpCodes,
    usedBackupCodes: input.usedBackupCodes,
  });
  if (!step2.ok) return step2;
  return {
    ok: true,
    status: 200,
    staff: step1.staff,
    consumedTotp: step2.consumedTotp,
    consumedBackup: step2.consumedBackup,
  };
}

export function completeStaffTotpSetupMock(input: {
  totpCode: string;
  acknowledgedBackupCodes: boolean;
}): { ok: true } | { ok: false; status: 422; error: string } {
  if (!input.acknowledgedBackupCodes) {
    return {
      ok: false,
      status: 422,
      error: "Acknowledge that you saved your 8 single-use backup codes.",
    };
  }
  const parsed = TotpCodeSchema.safeParse(input.totpCode);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: "Enter a valid 6-digit Google Authenticator verification code.",
    };
  }
  return { ok: true };
}

const ORDER_STATUS_TO_BUCKET: Record<OrderStatus, OpsOrder["bucket"]> = {
  pending_payment: "pending_payment",
  paid: "not_processed",
  packing: "packing",
  shipped: "shipping",
  delivered: "delivered",
  cancelled: "cancelled",
  refunded: "cancelled",
};

export function transitionOrderStatusMock(input: {
  order: OpsOrder;
  targetStatus: OrderStatus;
  trackingNumber?: string;
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; order: OpsOrder; audit: AuditLogEntry }
  | { ok: false; status: 422; error: string } {
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    input.order.lookupCode
  );
  if (!tokenCheck.ok) return tokenCheck;

  if (input.order.status === "cancelled" || input.order.status === "refunded") {
    return {
      ok: false,
      status: 422,
      error: `Order status ${input.order.status} is terminal and cannot be changed.`,
    };
  }
  if (input.targetStatus === "refunded" && !input.order.canRefundViaTicket) {
    return {
      ok: false,
      status: 422,
      error: "Order can only be marked Refunded after a linked support-ticket return request reaches Done Review.",
    };
  }

  const allowed = VALID_ORDER_TRANSITIONS[input.order.status];
  if (!allowed.includes(input.targetStatus)) {
    return {
      ok: false,
      status: 422,
      error: `Cannot transition order from ${input.order.status} to ${input.targetStatus}.`,
    };
  }

  let nextAwb = input.order.awb;
  if (input.targetStatus === "shipped") {
    const cleanAwb = (input.trackingNumber ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9]{6,40}$/.test(cleanAwb)) {
      return {
        ok: false,
        status: 422,
        error: "Valid alphanumeric AWB/resi (6–40 chars) is required to mark Shipped.",
      };
    }
    nextAwb = cleanAwb;
  }

  const nowIso = new Date().toISOString();
  const label =
    input.targetStatus === "shipped"
      ? `Shipped via ${input.order.courierName} ${input.order.courierTier} (${nextAwb})`
      : `Moved to ${input.targetStatus.replace("_", " ")}`;
  const updated: OpsOrder = {
    ...input.order,
    status: input.targetStatus,
    bucket: ORDER_STATUS_TO_BUCKET[input.targetStatus],
    awb: nextAwb,
    timeline: [
      ...input.order.timeline,
      { actor: input.actor.fullName, label, at: nowIso },
    ],
  };

  return {
    ok: true,
    order: updated,
    audit: createAuditEntry(
      "orders",
      input.targetStatus === "shipped"
        ? "ORDER_SHIPPED"
        : input.targetStatus === "cancelled"
          ? "ORDER_CANCELLED"
          : "ORDER_STATUS_UPDATED",
      input.actor,
      input.order.lookupCode,
      `status: ${input.order.status}`,
      nextAwb && input.targetStatus === "shipped"
        ? `status: shipped · AWB ${nextAwb}`
        : `status: ${input.targetStatus}`
    ),
  };
}

export function upsertProductMock(input: {
  draft: ProductFormDraft;
  existing?: Product;
  existingProducts?: Product[];
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; product: Product; audit: AuditLogEntry }
  | {
      ok: false;
      status: 409 | 422;
      code?: string;
      error: string;
      issues?: Array<{ path: string; code?: string; message: string }>;
    } {
  const sku = input.draft.skuBaseCode.trim().toUpperCase();
  if (sku.length < 3) {
    return {
      ok: false,
      status: 422,
      error: "SKU Base Code must be at least 3 characters.",
    };
  }
  const tokenCheck = verifyTypedConfirmation(input.typedConfirmationToken, sku);
  if (!tokenCheck.ok) return tokenCheck;

  // OR case-insensitive trimmed uniqueness across ALL products (incl. archived; self-excluded on Edit)
  if (input.existingProducts && input.existingProducts.length > 0) {
    const others = input.existingProducts.filter((p) => p.id !== input.existing?.id);
    const normName = input.draft.name.trim().toLowerCase();
    const conflictIssues: Array<{ path: string; code: string; message: string }> = [];
    if (normName && others.some((p) => p.name.trim().toLowerCase() === normName)) {
      conflictIssues.push({
        path: "name",
        code: "DUPLICATE_PRODUCT_NAME",
        message: "Product name already exists",
      });
    }
    if (others.some((p) => p.skuBaseCode.trim().toUpperCase() === sku)) {
      conflictIssues.push({
        path: "skuBaseCode",
        code: "DUPLICATE_SKU_BASE_CODE",
        message: "SKU base code already exists",
      });
    }
    if (conflictIssues.length > 0) {
      return {
        ok: false,
        status: 409,
        code: conflictIssues.length > 1 ? "DUPLICATE_PRODUCT_FIELDS" : conflictIssues[0]!.code,
        error: conflictIssues.map((i) => i.message).join("; "),
        issues: conflictIssues,
      };
    }

    const draftVariantRows =
      input.draft.variants && input.draft.variants.length > 0 ? input.draft.variants : [];
    if (draftVariantRows.length > 0) {
      const takenVarSkus = new Set<string>();
      for (const p of others) {
        for (const v of p.variants) {
          const vs = ((v as { sku?: string }).sku ?? "").trim().toUpperCase();
          if (vs) takenVarSkus.add(vs);
        }
      }
      const varIssues: Array<{ path: string; code: string; message: string }> = [];
      draftVariantRows.forEach((v, idx) => {
        const vs = (v.sku ?? "").trim();
        if (vs && takenVarSkus.has(vs.toUpperCase())) {
          varIssues.push({
            path: `variants.${idx}.sku`,
            code: "DUPLICATE_VARIANT_SKU",
            message: `Variant SKU "${vs}" already exists`,
          });
        }
      });
      if (varIssues.length > 0) {
        return {
          ok: false,
          status: 409,
          code: "DUPLICATE_VARIANT_SKU",
          error: varIssues[0]!.message,
          issues: varIssues,
        };
      }
    }
  }

  const sizeEu = Number(input.draft.sizeEu) || 42;
  const priceIdr = Number(input.draft.priceIdr);
  const stockAvailable = Number(input.draft.stockAvailable);
  const lowStockThreshold = Number(input.draft.lowStockThreshold || "5");
  const weightGrams = Number(input.draft.weightGrams || "950");

  const draftVariants =
    input.draft.variants && input.draft.variants.length > 0 ? input.draft.variants : null;

  const buildVariant = (
    v: {
      id?: string;
      colorway: string;
      sizeEu: string;
      priceIdr: string;
      stockAvailable: string;
      lowStockThreshold: string;
      sku?: string;
    },
    existingVar?: Product["variants"][number]
  ) => {
    const vSizeEu = Number(v.sizeEu) || 42;
    const vPrice = Number(v.priceIdr);
    const vStock = Number(v.stockAvailable);
    const vLow =
      v.lowStockThreshold.trim() !== ""
        ? Number(v.lowStockThreshold)
        : Number(input.draft.lowStockThreshold || "5");
    return {
      id: existingVar?.id ?? v.id ?? `var_${generateNonSequentialId(18)}`,
      colorway: v.colorway.trim() || existingVar?.colorway || "Core/White",
      sizeEu: vSizeEu,
      sizeUs: existingVar?.sizeUs ?? String(Math.max(4, vSizeEu - 33)),
      sizeUk: existingVar?.sizeUk ?? String(Math.max(3, vSizeEu - 34)),
      sizeCm: existingVar?.sizeCm ?? `${(vSizeEu * 0.65).toFixed(1)}`,
      priceIdr: vPrice,
      salePriceIdr: existingVar?.salePriceIdr ?? undefined,
      stockAvailable: vStock,
      stockReserved: existingVar?.stockReserved ?? 0,
      lowStockThreshold: vLow,
      ...(v.sku?.trim() ? { sku: v.sku.trim() } : {}),
    };
  };

  let nextVariants: Product["variants"];
  if (draftVariants) {
    const seen = new Set<string>();
    const seenSkus = new Set<string>();
    for (const v of draftVariants) {
      const colorKey = normalizeColorKey(v.colorway || "core/white");
      const key = `${colorKey}::${Number(v.sizeEu) || 42}`;
      if (seen.has(key)) {
        return {
          ok: false,
          status: 422,
          error: `EU size ${v.sizeEu} already exists for "${v.colorway.trim()}".`,
        };
      }
      seen.add(key);
      const skuKey = (v.sku ?? "").trim().toLowerCase();
      if (skuKey) {
        if (seenSkus.has(skuKey)) {
          return {
            ok: false,
            status: 422,
            error: `Duplicate variant SKU "${v.sku!.trim()}".`,
          };
        }
        seenSkus.add(skuKey);
      }
    }
    const existingById = new Map((input.existing?.variants ?? []).map((ev) => [ev.id, ev]));
    nextVariants = draftVariants.map((v) => buildVariant(v, v.id ? existingById.get(v.id) : undefined));
  } else if (input.existing) {
    nextVariants = input.existing.variants.map((v, idx) =>
      idx === 0
        ? {
            ...v,
            colorway: input.draft.colorway.trim() || v.colorway,
            sizeEu,
            priceIdr,
            stockAvailable,
            lowStockThreshold,
          }
        : v
    );
  } else {
    nextVariants = [
      {
        id: `var_${generateNonSequentialId(18)}`,
        colorway: input.draft.colorway.trim() || "Core/White",
        sizeEu,
        sizeUs: String(Math.max(4, sizeEu - 33)),
        sizeUk: String(Math.max(3, sizeEu - 34)),
        sizeCm: `${(sizeEu * 0.65).toFixed(1)}`,
        priceIdr,
        stockAvailable,
        stockReserved: 0,
        lowStockThreshold,
      },
    ];
  }

  const candidate = input.existing
    ? {
        ...input.existing,
        skuBaseCode: sku,
        name: input.draft.name.trim(),
        brand: input.draft.brand.trim(),
        brandOrigin: input.draft.brandOrigin,
        gender: input.draft.gender,
        activityCategory: input.draft.activityCategory,
        description: input.draft.description.trim(),
        weightGrams,
        variants: nextVariants,
      }
    : {
        id: `prd_${generateNonSequentialId(18)}`,
        publicIds: generatePublicProductIdPair(),
        seoSlug: slugify(input.draft.name),
        skuBaseCode: sku,
        name: input.draft.name.trim(),
        brand: input.draft.brand.trim(),
        brandOrigin: input.draft.brandOrigin,
        gender: input.draft.gender,
        activityCategory: input.draft.activityCategory,
        description: input.draft.description.trim(),
        weightGrams,
        images: ["/shoes-catalog/nike-air-force-1-low/01-hero.webp"],
        ratingAvg: 0,
        ratingCount: 0,
        variants: nextVariants,
      };

  const parsed = ProductSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; "),
    };
  }

  return {
    ok: true,
    product: parsed.data,
    audit: createAuditEntry(
      "products",
      input.existing ? "PRODUCT_UPDATED" : "PRODUCT_CREATED",
      input.actor,
      sku,
      input.existing ? input.existing.name : "—",
      `${parsed.data.name} (${parsed.data.variants[0]!.stockAvailable} pairs)`
    ),
  };
}

export function archiveProductMock(input: {
  product: Product;
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; product: Product; audit: AuditLogEntry }
  | { ok: false; status: 422; error: string } {
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    input.product.skuBaseCode
  );
  if (!tokenCheck.ok) return tokenCheck;

  const archivedAt = input.product.archivedAt ? null : new Date().toISOString();
  return {
    ok: true,
    product: { ...input.product, archivedAt },
    audit: createAuditEntry(
      "products",
      archivedAt ? "PRODUCT_ARCHIVED" : "PRODUCT_RESTORED",
      input.actor,
      input.product.skuBaseCode,
      input.product.archivedAt ? "archived" : "active",
      archivedAt ? "soft-deleted (archived)" : "restored (active)"
    ),
  };
}

export interface CsvImportRow {
  rowNumber: number;
  skuBaseCode: string;
  name: string;
  brand: string;
  brandOrigin: BrandOrigin;
  gender: Gender;
  colorway: string;
  sizeEu: number;
  priceIdr: number;
  stockAvailable: number;
  lowStockThreshold: number;
}

export interface CsvImportError {
  rowNumber: number;
  column: string;
  message: string;
}

export const CSV_TEMPLATE_HEADER =
  "skuBaseCode,name,brand,brandOrigin,gender,colorway,sizeEu,priceIdr,stockAvailable,lowStockThreshold";

export function parseBulkProductCsv(
  csvText: string,
  existingSkus: string[] = []
): {
  validRows: CsvImportRow[];
  errors: CsvImportError[];
  canCommit: boolean;
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return {
      validRows: [],
      errors: [
        { rowNumber: 1, column: "csv", message: "CSV must include a header and at least 1 data row." },
      ],
      canCommit: false,
    };
  }
  if (lines.length - 1 > 1000) {
    return {
      validRows: [],
      errors: [
        { rowNumber: 1, column: "csv", message: "Maximum 1,000 rows per import batch." },
      ],
      canCommit: false,
    };
  }

  const validRows: CsvImportRow[] = [];
  const errors: CsvImportError[] = [];
  const seenSkus = new Set(existingSkus.map((s) => s.toUpperCase()));
  const batchSkus = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const rowNumber = i + 1;
    const cols = lines[i]!.split(",").map((c) => c.trim());
    if (cols.length < 10) {
      errors.push({
        rowNumber,
        column: "row",
        message: `Expected 10 columns, got ${cols.length}.`,
      });
      continue;
    }

    const [
      skuRaw,
      name,
      brand,
      originRaw,
      genderRaw,
      colorway,
      sizeRaw,
      priceRaw,
      stockRaw,
      lowStockRaw,
    ] = cols;

    const sku = (skuRaw ?? "").toUpperCase();
    const rowErrors: CsvImportError[] = [];

    if (sku.length < 3 || sku.length > 40) {
      rowErrors.push({ rowNumber, column: "skuBaseCode", message: "SKU must be 3–40 characters." });
    } else if (batchSkus.has(sku) || seenSkus.has(sku)) {
      rowErrors.push({ rowNumber, column: "skuBaseCode", message: `Duplicate SKU "${sku}".` });
    }

    if (!name || name.length < 2) {
      rowErrors.push({ rowNumber, column: "name", message: "Product name is required." });
    }
    if (!brand || brand.length < 2) {
      rowErrors.push({ rowNumber, column: "brand", message: "Brand is required." });
    }

    const origin = (originRaw ?? "").toLowerCase();
    if (origin !== "local" && origin !== "imported") {
      rowErrors.push({
        rowNumber,
        column: "brandOrigin",
        message: `Invalid brandOrigin "${originRaw}" (expected local|imported).`,
      });
    }

    const gender = (genderRaw ?? "").toLowerCase();
    if (!["men", "women", "unisex", "kids"].includes(gender)) {
      rowErrors.push({
        rowNumber,
        column: "gender",
        message: `Invalid gender "${genderRaw}" (expected men|women|unisex|kids).`,
      });
    }

    const sizeEu = Number(sizeRaw);
    if (!Number.isFinite(sizeEu) || sizeEu < 35 || sizeEu > 48) {
      rowErrors.push({ rowNumber, column: "sizeEu", message: `Invalid EU size "${sizeRaw}" (35–48).` });
    }

    const priceIdr = Number(priceRaw);
    if (!Number.isInteger(priceIdr) || priceIdr <= 0) {
      rowErrors.push({ rowNumber, column: "priceIdr", message: `Price "${priceRaw}" must be a positive integer IDR.` });
    }

    const stockAvailable = Number(stockRaw);
    if (!Number.isInteger(stockAvailable) || stockAvailable < 0) {
      rowErrors.push({ rowNumber, column: "stockAvailable", message: `Stock "${stockRaw}" must be >= 0.` });
    }

    const lowStockThreshold = Number(lowStockRaw);
    if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0) {
      rowErrors.push({ rowNumber, column: "lowStockThreshold", message: `Low-stock threshold "${lowStockRaw}" must be >= 0.` });
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      batchSkus.add(sku);
      validRows.push({
        rowNumber,
        skuBaseCode: sku,
        name: name!,
        brand: brand!,
        brandOrigin: origin as BrandOrigin,
        gender: gender as Gender,
        colorway: colorway || "Standard",
        sizeEu,
        priceIdr,
        stockAvailable,
        lowStockThreshold,
      });
    }
  }

  return {
    validRows,
    errors,
    canCommit: validRows.length > 0 && errors.length === 0,
  };
}

export function commitBulkCsvMock(input: {
  csvText: string;
  existingSkus: string[];
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; products: Product[]; audit: AuditLogEntry }
  | { ok: false; status: 422; error: string } {
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    "IMPORT-CSV"
  );
  if (!tokenCheck.ok) return tokenCheck;

  const preview = parseBulkProductCsv(input.csvText, input.existingSkus);
  if (!preview.canCommit) {
    return {
      ok: false,
      status: 422,
      error: `Fix ${preview.errors.length} CSV validation error(s) before committing.`,
    };
  }

  const products: Product[] = preview.validRows.map((row) => ({
    id: `prd_${generateNonSequentialId(18)}`,
    publicIds: generatePublicProductIdPair(),
    seoSlug: slugify(row.name),
    skuBaseCode: row.skuBaseCode,
    name: row.name,
    brand: row.brand,
    brandOrigin: row.brandOrigin,
    gender: row.gender,
    activityCategory: "casual_lifestyle",
    description: `${row.brand} ${row.name} imported via verified Bulk CSV batch.`,
    weightGrams: 950,
    images: ["/shoes-catalog/nike-air-force-1-low/01-hero.webp"],
    ratingAvg: 0,
    ratingCount: 0,
    variants: [
      {
        id: `var_${generateNonSequentialId(18)}`,
        colorway: row.colorway,
        sizeEu: row.sizeEu,
        sizeUs: String(Math.max(4, row.sizeEu - 33)),
        sizeUk: String(Math.max(3, row.sizeEu - 34)),
        sizeCm: `${(row.sizeEu * 0.65).toFixed(1)}`,
        priceIdr: row.priceIdr,
        stockAvailable: row.stockAvailable,
        stockReserved: 0,
        lowStockThreshold: row.lowStockThreshold,
      },
    ],
  }));

  return {
    ok: true,
    products,
    audit: createAuditEntry(
      "products",
      "CSV_IMPORT_COMMITTED",
      input.actor,
      `IMPORT-CSV (${products.length} rows)`,
      "0 imported",
      `${products.length} SKU(s) created atomically`
    ),
  };
}

export function saveCourierMock(input: {
  courier: Courier;
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; courier: Courier; audit: AuditLogEntry }
  | { ok: false; status: 422; error: string } {
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    input.courier.courierCode
  );
  if (!tokenCheck.ok) return tokenCheck;
  const parsed = CourierSchema.safeParse(input.courier);
  if (!parsed.success) {
    return { ok: false, status: 422, error: parsed.error.issues[0]?.message ?? "Invalid courier data." };
  }
  return {
    ok: true,
    courier: parsed.data,
    audit: createAuditEntry(
      "orders",
      "COURIER_UPDATED",
      input.actor,
      parsed.data.courierCode,
      "courier config",
      `${parsed.data.courierName} (${parsed.data.isActive ? "active" : "inactive"})`
    ),
  };
}

export function saveCouponMock(input: {
  coupon: Coupon;
  typedConfirmationToken: string;
  actor: OpsStaffMember;
  isNew?: boolean;
}):
  | { ok: true; coupon: Coupon; audit: AuditLogEntry }
  | { ok: false; status: 422; error: string } {
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    input.coupon.code.toUpperCase()
  );
  if (!tokenCheck.ok) return tokenCheck;
  const parsed = CouponSchema.safeParse(input.coupon);
  if (!parsed.success) {
    return { ok: false, status: 422, error: parsed.error.issues[0]?.message ?? "Invalid coupon data." };
  }
  return {
    ok: true,
    coupon: parsed.data,
    audit: createAuditEntry(
      "governance",
      input.isNew ? "COUPON_CREATED" : "COUPON_UPDATED",
      input.actor,
      parsed.data.code,
      input.isNew ? "—" : "previous terms",
      `${parsed.data.isActive ? "active" : "inactive"} · ${parsed.data.termsSummary}`
    ),
  };
}

export function decideReturnRequestMock(input: {
  request: OpsReturn;
  nextStatus: "approved" | "rejected" | "completed";
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; request: OpsReturn; audit: AuditLogEntry }
  | { ok: false; status: 422; error: string } {
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    input.request.code
  );
  if (!tokenCheck.ok) return tokenCheck;

  return {
    ok: true,
    request: { ...input.request, status: input.nextStatus },
    audit: createAuditEntry(
      "orders",
      `RETURN_${input.nextStatus.toUpperCase()}`,
      input.actor,
      input.request.code,
      `status: ${input.request.status}`,
      `status: ${input.nextStatus}`
    ),
  };
}

export function saveFlashSaleMock(input: {
  promo: OpsFlashSale;
  typedConfirmationToken: string;
  actor: OpsStaffMember;
}):
  | { ok: true; promo: OpsFlashSale; audit: AuditLogEntry }
  | { ok: false; status: 403 | 422; error: string } {
  if (input.actor.role === "ordinary_admin") {
    return {
      ok: false,
      status: 403,
      error: "Flash Sales are restricted to Admin Manager and Developer.",
    };
  }
  const tokenCheck = verifyTypedConfirmation(
    input.typedConfirmationToken,
    input.promo.promoSlug
  );
  if (!tokenCheck.ok) return tokenCheck;
  if (Date.parse(input.promo.startsAt) >= Date.parse(input.promo.endsAt)) {
    return {
      ok: false,
      status: 422,
      error: "Flash sale start time must precede end time.",
    };
  }
  return {
    ok: true,
    promo: input.promo,
    audit: createAuditEntry(
      "products",
      "PROMO_UPDATED",
      input.actor,
      input.promo.promoSlug,
      "promo schedule",
      `${input.promo.title} (${input.promo.isActive ? "active" : "scheduled/paused"})`
    ),
  };
}

/** Manager may govern strictly ordinary_admin; Developer governs all roles (self/last-dev guarded separately). */
export function canManageStaffTarget(
  actorRole: StaffRole,
  targetRole: StaffRole
): boolean {
  if (actorRole === "developer") return true;
  if (actorRole === "admin_manager") return targetRole === "ordinary_admin";
  return false;
}

export function mutateStaffAccountMock(input: {
  actor: OpsStaffMember;
  targetEmail: string;
  targetRole: StaffRole;
  action: "create" | "suspend" | "reactivate" | "reset_totp";
  typedConfirmationToken: string;
  fullName?: string;
}):
  | { ok: true; audit: AuditLogEntry; staff?: OpsStaffMember }
  | { ok: false; status: 403 | 422; error: string } {
  if (!canManageStaffTarget(input.actor.role, input.targetRole)) {
    return {
      ok: false,
      status: 403,
      error: `HTTP 403: ${input.actor.role} cannot manage ${input.targetRole} accounts.`,
    };
  }
  const email = input.targetEmail.trim().toLowerCase();
  const tokenCheck = verifyTypedConfirmation(input.typedConfirmationToken, email);
  if (!tokenCheck.ok) return tokenCheck;

  const actionMap = {
    create: "ACCOUNT_CREATED",
    suspend: "ACCOUNT_SUSPENDED",
    reactivate: "ACCOUNT_REACTIVATED",
    reset_totp: "ACCOUNT_TOTP_RESET",
  } as const;

  const createdStaff: OpsStaffMember | undefined =
    input.action === "create"
      ? {
          id: `stf_${input.targetRole === "admin_manager" ? "mgr" : "adm"}_${generateNonSequentialId(16)}`,
          fullName: input.fullName?.trim() || "New Staff Member",
          username: email.split("@")[0] ?? "staff",
          email,
          role: input.targetRole,
          status: "pending_verification",
          emailVerified: false,
          totpEnabled: false,
          idleTimeoutMinutes: ROLE_IDLE_TIMEOUT_MINUTES[input.targetRole],
          presenceStatus: "offline",
          themePreference: "light",
          lastSeenAt: new Date().toISOString(),
          suspended: false,
          activeChatsCount: 0,
        }
      : undefined;

  return {
    ok: true,
    staff: createdStaff,
    audit: createAuditEntry(
      "accounts",
      actionMap[input.action],
      input.actor,
      email,
      input.action === "create" ? "—" : "previous account state",
      `${actionMap[input.action]} (${input.targetRole})`
    ),
  };
}

export function updateFeeConfigMock(input: {
  actor: OpsStaffMember;
  nextConfig: FeeConfig;
  previousConfig: FeeConfig;
  changeReason: string;
  typedConfirmationToken: string;
}):
  | { ok: true; feeConfig: FeeConfig; audit: AuditLogEntry }
  | { ok: false; status: 403 | 422; error: string } {
  if (input.actor.role !== "developer") {
    return {
      ok: false,
      status: 403,
      error: "HTTP 403: Only Developer may update Tax (PPN) and Service Charge config.",
    };
  }
  const parsed = FeeConfigUpdateSchema.safeParse({
    ...input.nextConfig,
    changeReason: input.changeReason,
    typedConfirmationToken: input.typedConfirmationToken,
  });
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; "),
    };
  }
  const { changeReason, typedConfirmationToken: _t, ...feeConfig } = parsed.data;
  void _t;
  return {
    ok: true,
    feeConfig,
    audit: createAuditEntry(
      "governance",
      "FEE_CONFIG_UPDATED",
      input.actor,
      "Tax & Service Charge",
      `PPN ${input.previousConfig.taxRatePercent}% (${input.previousConfig.taxMode}), svc ${input.previousConfig.serviceChargeValue}`,
      `PPN ${feeConfig.taxRatePercent}% (${feeConfig.taxMode}), svc ${feeConfig.serviceChargeValue} · ${changeReason}`
    ),
  };
}

export function validatePiiBreakGlassRequest(input: {
  scope: PiiAccessScope;
  targetCustomerId?: string;
  reason: string;
  durationMinutes: number;
}) {
  return PiiBreakGlassRequestSchema.safeParse(input);
}

export function grantPiiBreakGlassMock(input: {
  actor: OpsStaffMember;
  grantId: string;
  scope: PiiAccessScope;
  durationMinutes: number;
  targetCustomerId?: string;
  typedConfirmationToken: string;
  totpCode: string;
}):
  | { ok: true; grant: ActivePiiGrant; audit: AuditLogEntry }
  | { ok: false; status: 403 | 422; error: string } {
  if (input.actor.role !== "developer") {
    return {
      ok: false,
      status: 403,
      error: "HTTP 403: Only Developer can toggle PII Break-Glass access ON.",
    };
  }
  const parsed = PiiBreakGlassGrantSchema.safeParse({
    grantId: input.grantId,
    scope: input.scope,
    durationMinutes: input.durationMinutes,
    typedConfirmationToken: input.typedConfirmationToken,
    totpCode: input.totpCode,
  });
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; "),
    };
  }

  const now = Date.now();
  const grant: ActivePiiGrant = {
    grantId: parsed.data.grantId,
    scope: parsed.data.scope,
    targetCustomerId: input.targetCustomerId,
    grantedBy: input.actor.fullName,
    grantedAt: new Date(now).toISOString(),
    expiresAtMs: now + parsed.data.durationMinutes * 60 * 1000,
    active: true,
  };

  return {
    ok: true,
    grant,
    audit: createAuditEntry(
      "governance",
      "PII_ACCESS_GRANTED",
      input.actor,
      parsed.data.scope,
      "Manager PII Vault: locked",
      `Granted ${parsed.data.durationMinutes}m read-only (${parsed.data.scope})`
    ),
  };
}

/** Explicit read-only guard matching backend HTTP 405 enforcement (PRD FR-24). */
export function attemptCustomerPiiMutationMock(): {
  ok: false;
  status: 405;
  error: string;
} {
  return {
    ok: false,
    status: 405,
    error: "HTTP 405 Method Not Allowed: Customer PII Vault is strictly read-only.",
  };
}

export function generateSalesReportMock(input: {
  actor: OpsStaffMember;
  startDate: string;
  endDate: string;
  orders: OpsOrder[];
  format: "csv" | "pdf";
}):
  | {
      ok: true;
      orderCount: number;
      grossIdr: number;
      netIdr: number;
      csvContent: string;
      audit: AuditLogEntry;
    }
  | { ok: false; status: 403 | 422; error: string } {
  if (input.actor.role === "ordinary_admin") {
    return {
      ok: false,
      status: 403,
      error: "HTTP 403: Bulk sales reports are restricted to Admin Manager and Developer.",
    };
  }
  const startMs = Date.parse(`${input.startDate}T00:00:00+07:00`);
  const endMs = Date.parse(`${input.endDate}T23:59:59+07:00`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return {
      ok: false,
      status: 422,
      error: "Start date must be on or before end date.",
    };
  }
  const spanDays = (endMs - startMs) / 86_400_000;
  if (spanDays > 366) {
    return {
      ok: false,
      status: 422,
      error: "Sales report date span cannot exceed 365 days.",
    };
  }

  const matching = input.orders.filter((o) => {
    const ms = Date.parse(o.createdAt);
    return ms >= startMs && ms <= endMs;
  });
  const grossIdr = matching.reduce((s, o) => s + o.subtotalIdr, 0);
  const netIdr = matching.reduce(
    (s, o) => s + (o.subtotalIdr - o.discountIdr),
    0
  );
  const csvLines = [
    "lookupCode,status,province,paymentChannel,subtotalIdr,discountIdr,shippingFeeIdr,serviceChargeIdr,taxIdr,totalIdr",
    ...matching.map(
      (o) =>
        `${o.lookupCode},${o.status},${o.province},${o.paymentChannel},${o.subtotalIdr},${o.discountIdr},${o.shippingFeeIdr},${o.serviceChargeIdr},${o.taxIdr},${o.totalIdr}`
    ),
  ];

  return {
    ok: true,
    orderCount: matching.length,
    grossIdr,
    netIdr,
    csvContent: csvLines.join("\n"),
    audit: createAuditEntry(
      "governance",
      "REPORT_GENERATED",
      input.actor,
      `Sales Report (${input.startDate} to ${input.endDate})`,
      "—",
      `Exported ${input.format.toUpperCase()} (${matching.length} orders reconciled)`
    ),
  };
}
