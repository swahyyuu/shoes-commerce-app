import type { Pool } from "pg";
import type { Courier } from "@aus/shared/contracts/checkout";
import { formatDateWib, formatIdr } from "@aus/shared/utils/format";
import { generateLookupCode } from "../crypto.js";

export interface ShippingRecipientContact {
  name: string;
  email: string;
  phone: string;
  address: string;
  district?: string;
  city: string;
  province: string;
  postalCode: string;
  lat?: number;
  lng?: number;
}

export interface ShippingLabelItem {
  productName: string;
  brand: string;
  colorway: string;
  sizeEu: number;
  quantity: number;
  unitPriceIdr: number;
  itemNote: string;
}

export interface ShippingLabelInput {
  orderId: string;
  lookupCode: string;
  orderCreatedAt: Date | string;
  courierName: string;
  courierTier: string;
  trackingUrlTemplate: string | null;
  awbTrackingNumber: string | null;
  totalPaymentIdr: number;
  recipient: ShippingRecipientContact;
  items: ShippingLabelItem[];
}

export interface ShippingLabel {
  orderId: string;
  lookupCode: string;
  awb: string;
  isSandboxAwbPreview: boolean;
  courierName: string;
  courierTier: string;
  trackingUrl: string | null;
  orderDateWib: string;
  printedAtWib: string;
  totalFormattedIdr: string;
  sender: {
    name: string;
    originCity: string;
  };
  recipient: ShippingRecipientContact;
  items: ShippingLabelItem[];
}

export interface IShippingCourierAdapter {
  listCouriers(opts?: { activeOnly?: boolean }): Promise<Courier[]>;
  generateShippingLabel(input: ShippingLabelInput): Promise<ShippingLabel>;
}

interface CourierRow {
  id: string;
  courier_code: string;
  courier_name: string;
  is_active: boolean;
  storefront_status: "pending_approval" | "live" | "paused";
  deleted_at: Date | null;
  unpublished_changes_json: Record<string, unknown> | null;
  approved_by_staff_id: string | null;
  approved_at: Date | null;
  updated_at: Date | null;
  tracking_url_template: string | null;
}

interface CourierTierRow {
  id: string;
  courier_id: string;
  tier_name: string;
  pricing_mode: "flat_idr" | "per_kg_idr";
  base_rate_idr: string | number;
  eta_min_days: number;
  eta_max_days: number;
  is_active: boolean;
}

// shortcut: swap to RajaOngkir/Biteship live courier API in V2
export class EditableDbCourierAdapter implements IShippingCourierAdapter {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async listCouriers(opts: { activeOnly?: boolean } = {}): Promise<Courier[]> {
    const activeOnly = opts.activeOnly ?? false;
    const crrRes = await this.pool.query<CourierRow>(
      activeOnly
        ? "SELECT * FROM commerce.couriers WHERE storefront_status = 'live' AND is_active = TRUE AND deleted_at IS NULL ORDER BY courier_name ASC"
        : "SELECT * FROM commerce.couriers ORDER BY courier_name ASC"
    );
    if (crrRes.rows.length === 0) return [];

    const courierIds = crrRes.rows.map((r) => r.id);
    const tierRes = await this.pool.query<CourierTierRow>(
      activeOnly
        ? `SELECT * FROM commerce.courier_service_tiers
           WHERE courier_id = ANY($1::text[]) AND is_active = TRUE
           ORDER BY base_rate_idr ASC`
        : `SELECT * FROM commerce.courier_service_tiers
           WHERE courier_id = ANY($1::text[])
           ORDER BY base_rate_idr ASC`,
      [courierIds]
    );

    const tiersByCourier = new Map<string, Courier["serviceTiers"]>();
    for (const t of tierRes.rows) {
      const list = tiersByCourier.get(t.courier_id) ?? [];
      list.push({
        id: t.id,
        tierName: t.tier_name,
        pricingMode: t.pricing_mode,
        baseRateIdr: Number(t.base_rate_idr),
        etaMinDays: t.eta_min_days,
        etaMaxDays: t.eta_max_days,
        isActive: t.is_active,
      });
      tiersByCourier.set(t.courier_id, list);
    }

    return crrRes.rows.map((c) => ({
      id: c.id,
      courierCode: c.courier_code,
      courierName: c.courier_name,
      isActive: c.is_active,
      storefrontStatus: c.storefront_status ?? (c.is_active ? "live" : "paused"),
      deletedAt: c.deleted_at ? new Date(c.deleted_at).toISOString() : null,
      unpublishedChanges: c.unpublished_changes_json ?? null,
      approvedByStaffId: c.approved_by_staff_id ?? null,
      approvedAt: c.approved_at ? new Date(c.approved_at).toISOString() : null,
      updatedAt: c.updated_at ? new Date(c.updated_at).toISOString() : null,
      ...(c.tracking_url_template ? { trackingUrlTemplate: c.tracking_url_template } : {}),
      serviceTiers: tiersByCourier.get(c.id) ?? [],
    }));
  }

  async generateShippingLabel(input: ShippingLabelInput): Promise<ShippingLabel> {
    let template = input.trackingUrlTemplate;
    if (!template) {
      const lookup = await this.pool.query<{ tracking_url_template: string | null }>(
        "SELECT tracking_url_template FROM commerce.couriers WHERE LOWER(courier_name) = LOWER($1) LIMIT 1",
        [input.courierName]
      );
      template = lookup.rows[0]?.tracking_url_template ?? null;
    }

    const hasRealAwb = Boolean(input.awbTrackingNumber && input.awbTrackingNumber.trim().length > 0);
    const awb = hasRealAwb
      ? input.awbTrackingNumber!.trim()
      : generateLookupCode("SBXAWB", 8).replace("-", "");
    const trackingUrl = template ? template.replace("{awb}", encodeURIComponent(awb)) : null;

    return {
      orderId: input.orderId,
      lookupCode: input.lookupCode,
      awb,
      isSandboxAwbPreview: !hasRealAwb,
      courierName: input.courierName,
      courierTier: input.courierTier,
      trackingUrl,
      orderDateWib: formatDateWib(input.orderCreatedAt, false),
      printedAtWib: formatDateWib(new Date(), true),
      totalFormattedIdr: formatIdr(input.totalPaymentIdr),
      sender: {
        name: "Alpha Universal Sneakers Fulfillment Hub",
        originCity: "Jakarta Selatan, DKI Jakarta",
      },
      recipient: input.recipient,
      items: input.items,
    };
  }
}
