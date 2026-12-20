export interface DailyAnalyticsPoint {
  dateIso: string; // UTC midnight-safe YYYY-MM-DD in WIB
  grossRevenueIdr: number;
  netRevenueIdr: number;
  ordersCount: number;
  impressionsCount: number;
  uniqueVisitors: number;
  returnsCount: number;
}

export interface ProvincialSalesPoint {
  province: string;
  ordersCount: number;
  netRevenueIdr: number;
}

export const INDONESIAN_PROVINCES = [
  "DKI Jakarta",
  "Jawa Barat",
  "Jawa Timur",
  "Jawa Tengah",
  "Banten",
  "Bali",
  "DI Yogyakarta",
  "Sumatera Utara",
  "Sulawesi Selatan",
  "Kalimantan Timur",
] as const;

export const SEED_PROVINCIAL_SALES: ProvincialSalesPoint[] = [
  { province: "DKI Jakarta", ordersCount: 148, netRevenueIdr: 142800000 },
  { province: "Jawa Barat", ordersCount: 112, netRevenueIdr: 98450000 },
  { province: "Jawa Timur", ordersCount: 79, netRevenueIdr: 68120000 },
  { province: "Banten", ordersCount: 64, netRevenueIdr: 57900000 },
  { province: "Jawa Tengah", ordersCount: 51, netRevenueIdr: 41600000 },
  { province: "Bali", ordersCount: 38, netRevenueIdr: 39250000 },
  { province: "DI Yogyakarta", ordersCount: 34, netRevenueIdr: 25800000 },
  { province: "Sumatera Utara", ordersCount: 27, netRevenueIdr: 23100000 },
  { province: "Sulawesi Selatan", ordersCount: 22, netRevenueIdr: 18900000 },
  { province: "Kalimantan Timur", ordersCount: 19, netRevenueIdr: 16400000 },
];

// Deterministic 30-day series ending 20 Dec 2026 (zero Math.random)
export const SEED_ANALYTICS_30_DAYS: DailyAnalyticsPoint[] = Array.from(
  { length: 30 },
  (_, i) => {
    const dayOffset = 29 - i;
    const date = new Date(Date.UTC(2026, 11, 20 - dayOffset, 5, 0, 0));
    const dateIso = date.toISOString().slice(0, 10);
    const wave = (i * 7) % 11;
    const weekendBoost = date.getUTCDay() === 0 || date.getUTCDay() === 6 ? 1.25 : 1;
    const ordersCount = Math.round((14 + wave + i * 0.35) * weekendBoost);
    const avgOrderIdr = 840000 + ((i * 37000) % 190000);
    const grossRevenueIdr = ordersCount * avgOrderIdr;
    const discountLeak = Math.round(grossRevenueIdr * 0.06);
    const impressionsCount = ordersCount * (38 + (i % 9));
    return {
      dateIso,
      grossRevenueIdr,
      netRevenueIdr: grossRevenueIdr - discountLeak,
      ordersCount,
      impressionsCount,
      uniqueVisitors: Math.round(impressionsCount * 0.62),
      returnsCount: i % 5 === 0 ? 1 : 0,
    };
  }
);
