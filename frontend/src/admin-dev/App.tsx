import { useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { AdminShell } from "./components/AdminShell";
import {
  AdminLoginPage,
  AdminTotpSetupPage,
  AdminVerifyEmailPage,
} from "./pages/AdminAuthPages";
import { DashboardPage } from "./pages/DashboardPage";
import { AdminOrderDetailPage, AdminOrdersPage } from "./pages/OrdersPages";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import {
  AdminChatsPage,
  AdminCouponsPage,
  AdminCouriersPage,
  AdminFlashSalesPage,
  AdminProductsPage,
  AdminReturnsPage,
} from "./pages/ProductsAndOpsPages";
import {
  AdminReportsPage,
  AdminStaffPage,
  AuditLogPage,
  DevCustomersVaultPage,
  DevFeesPage,
} from "./pages/GovernancePages";

export function App() {
  const [role, setRole] = useState<StaffRole>("admin_manager");
  const [piiUnlocked, setPiiUnlocked] = useState({
    active: false,
    scope: "single_customer",
    remaining: "59:42",
  });

  const handleGrantPii = (
    scope: "single_customer" | "full_directory",
    minutes: number
  ) => {
    setPiiUnlocked({
      active: true,
      scope,
      remaining: `${minutes - 1}:59`,
    });
  };

  return (
    <Routes>
      <Route path="/admin/login" element={<AdminLoginPage />} />
      <Route path="/admin/verify" element={<AdminVerifyEmailPage />} />
      <Route path="/admin/totp-setup" element={<AdminTotpSetupPage />} />
      <Route
        path="/*"
        element={
          <AdminShell
            role={role}
            onRoleChange={setRole}
            piiUnlocked={piiUnlocked}
            onRevokePii={() =>
              setPiiUnlocked((prev) => ({ ...prev, active: false }))
            }
          >
            <Routes>
              <Route path="/admin/dashboard" element={<DashboardPage role={role} />} />
              <Route path="/admin/orders" element={<AdminOrdersPage role={role} />} />
              <Route path="/admin/orders/:orderToken" element={<AdminOrderDetailPage />} />
              <Route path="/admin/products" element={<AdminProductsPage />} />
              <Route path="/admin/returns" element={<AdminReturnsPage />} />
              <Route path="/admin/coupons" element={<AdminCouponsPage />} />
              <Route path="/admin/couriers" element={<AdminCouriersPage />} />
              <Route path="/admin/chats" element={<AdminChatsPage />} />
              <Route path="/admin/flash-sales" element={<AdminFlashSalesPage role={role} />} />
              <Route path="/admin/analytics" element={<AnalyticsPage role={role} />} />
              <Route path="/admin/reports" element={<AdminReportsPage role={role} />} />
              <Route path="/admin/staff" element={<AdminStaffPage role={role} />} />
              <Route path="/admin/audit/orders" element={<AuditLogPage role={role} scope="orders" />} />
              <Route path="/admin/audit/products" element={<AuditLogPage role={role} scope="products" />} />
              <Route path="/dev/admins" element={<AdminStaffPage role={role} devMode />} />
              <Route path="/dev/fees" element={<DevFeesPage role={role} />} />
              <Route
                path="/dev/customers"
                element={
                  <DevCustomersVaultPage role={role} onGrantPii={handleGrantPii} />
                }
              />
              <Route path="/dev/audit" element={<AuditLogPage role={role} scope="all" />} />
              <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
            </Routes>
          </AdminShell>
        }
      />
    </Routes>
  );
}
