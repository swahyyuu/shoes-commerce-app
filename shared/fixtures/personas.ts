import type { StaffRole, ThemePreference } from "../contracts/common.js";

export interface SeedStaffPersona {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  status: "active" | "pending_verification";
  emailVerified: boolean;
  totpEnabled: boolean;
  idleTimeoutMinutes: 15 | 30;
  presenceStatus: "online" | "idle" | "offline";
  themePreference: ThemePreference;
  lastSeenAt: string;
}

export interface SeedCustomerPersona {
  id: string;
  fullName: string;
  emailMasked: string;
  phoneMasked: string;
  email: string;
  phone: string;
  termsVersion: string;
  termsAcceptedAt: string;
  themePreference: ThemePreference;
  isDormant30Days: boolean;
  lastActiveAt: string;
  createdAt: string;
}

export const SEED_STAFF_PERSONAS: SeedStaffPersona[] = [
  {
    id: "stf_dev_K9mP2xLqR7vN4wTz",
    fullName: "Dimas Pratama",
    email: "dev@aus.local",
    role: "developer",
    status: "active",
    emailVerified: true,
    totpEnabled: true,
    idleTimeoutMinutes: 15,
    presenceStatus: "online",
    themePreference: "dark",
    lastSeenAt: "2026-12-20T12:45:00.000Z",
  },
  {
    id: "stf_mgr_B4nQ8yWrM3kP6vCx",
    fullName: "Rina Putri",
    email: "manager@aus.local",
    role: "admin_manager",
    status: "active",
    emailVerified: true,
    totpEnabled: true,
    idleTimeoutMinutes: 30,
    presenceStatus: "online",
    themePreference: "light",
    lastSeenAt: "2026-12-20T12:58:00.000Z",
  },
  {
    id: "stf_adm_H7cV5jNsT2mL9qKp",
    fullName: "Budi Santoso",
    email: "staff1@aus.local",
    role: "ordinary_admin",
    status: "active",
    emailVerified: true,
    totpEnabled: true,
    idleTimeoutMinutes: 30,
    presenceStatus: "online",
    themePreference: "light",
    lastSeenAt: "2026-12-20T12:59:00.000Z",
  },
  {
    id: "stf_adm_W3zF6dRyX8hJ2bVn",
    fullName: "Andi Wijaya",
    email: "staff2@aus.local",
    role: "ordinary_admin",
    status: "pending_verification",
    emailVerified: false,
    totpEnabled: false,
    idleTimeoutMinutes: 30,
    presenceStatus: "offline",
    themePreference: "system",
    lastSeenAt: "2026-12-19T08:00:00.000Z",
  },
];

export const SEED_CUSTOMER_PERSONAS: SeedCustomerPersona[] = [
  {
    id: "cst_act_M8pK4tYqL2xN7wRz",
    fullName: "Budi Hartono",
    email: "budi@aus.local",
    emailMasked: "b***@aus.local",
    phone: "+6281234564821",
    phoneMasked: "+628****4821",
    termsVersion: "v1.0",
    termsAcceptedAt: "2026-09-10T04:15:00.000Z",
    themePreference: "light",
    isDormant30Days: false,
    lastActiveAt: "2026-12-20T11:30:00.000Z",
    createdAt: "2026-09-10T04:15:00.000Z",
  },
  {
    id: "cst_drm_Q5vR9nJxP6mK3wHt",
    fullName: "Sari Kusuma",
    email: "sari@aus.local",
    emailMasked: "s***@aus.local",
    phone: "+6285789017732",
    phoneMasked: "+628****7732",
    termsVersion: "v1.0",
    termsAcceptedAt: "2026-08-01T07:20:00.000Z",
    themePreference: "system",
    isDormant30Days: true,
    // 45 days inactive to exercise the 30-day dormant Email OTP double-verification gate (FR-04)
    lastActiveAt: "2026-11-05T09:00:00.000Z",
    createdAt: "2026-08-01T07:20:00.000Z",
  },
];
