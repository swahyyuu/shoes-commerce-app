import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ChunkErrorBoundary } from "@common/components/ChunkErrorBoundary";
import { OpsProvider } from "./context/OpsContext";
import { AdminShell } from "./components/AdminShell";
import {
  OpsPageSkeleton,
  pickOpsSkeletonVariant,
} from "./components/OpsPageSkeleton";
import { RequireStaffRole } from "./components/RequireStaffRole";

const AdminLoginPage = lazy(() =>
  import("./pages/AdminAuthPages").then((m) => ({ default: m.AdminLoginPage }))
);
const AdminVerifyEmailPage = lazy(() =>
  import("./pages/AdminAuthPages").then((m) => ({
    default: m.AdminVerifyEmailPage,
  }))
);
const AdminTotpSetupPage = lazy(() =>
  import("./pages/AdminAuthPages").then((m) => ({
    default: m.AdminTotpSetupPage,
  }))
);
const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const AdminOrdersPage = lazy(() =>
  import("./pages/OrdersPages").then((m) => ({ default: m.AdminOrdersPage }))
);
const AdminOrderDetailPage = lazy(() =>
  import("./pages/OrdersPages").then((m) => ({
    default: m.AdminOrderDetailPage,
  }))
);
const AdminProductsPage = lazy(() =>
  import("./pages/AdminProductsPage").then((m) => ({
    default: m.AdminProductsPage,
  }))
);
const AdminProductNewPage = lazy(() =>
  import("./pages/AdminProductNewPage").then((m) => ({
    default: m.AdminProductNewPage,
  }))
);
const AdminProductAttributesPage = lazy(() =>
  import("./pages/AdminProductAttributesPage").then((m) => ({
    default: m.AdminProductAttributesPage,
  }))
);
const AdminReturnsPage = lazy(() =>
  import("./pages/AdminReturnsPage").then((m) => ({
    default: m.AdminReturnsPage,
  }))
);
const AdminReturnDetailPage = lazy(() =>
  import("./pages/AdminReturnsPage").then((m) => ({
    default: m.AdminReturnDetailPage,
  }))
);
const AdminCouponsPage = lazy(() =>
  import("./pages/PromosAndCouriersPages").then((m) => ({
    default: m.AdminCouponsPage,
  }))
);
const AdminCouriersPage = lazy(() =>
  import("./pages/PromosAndCouriersPages").then((m) => ({
    default: m.AdminCouriersPage,
  }))
);
const AdminPaymentsPage = lazy(() =>
  import("./pages/AdminPaymentsPage").then((m) => ({
    default: m.AdminPaymentsPage,
  }))
);
const AdminChatsPage = lazy(() =>
  import("./pages/AdminChatsPage").then((m) => ({
    default: m.AdminChatsPage,
  }))
);
const AdminTicketsPage = lazy(() =>
  import("./pages/AdminTicketsPage").then((m) => ({
    default: m.AdminTicketsPage,
  }))
);
const AdminTicketDetailPage = lazy(() =>
  import("./pages/AdminTicketsPage").then((m) => ({
    default: m.AdminTicketDetailPage,
  }))
);
const AdminFlashSalesOverviewPage = lazy(() =>
  import("./pages/AdminFlashSalesPages").then((m) => ({
    default: m.AdminFlashSalesOverviewPage,
  }))
);
const AdminFlashSaleBuilderPage = lazy(() =>
  import("./pages/AdminFlashSalesPages").then((m) => ({
    default: m.AdminFlashSaleBuilderPage,
  }))
);
const AdminFlashSaleDetailPage = lazy(() =>
  import("./pages/AdminFlashSalesPages").then((m) => ({
    default: m.AdminFlashSaleDetailPage,
  }))
);
const AnalyticsPage = lazy(() =>
  import("./pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage }))
);
const AdminReportsPage = lazy(() =>
  import("./pages/AdminReportsPage").then((m) => ({
    default: m.AdminReportsPage,
  }))
);
const AdminStaffPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({ default: m.AdminStaffPage }))
);
const AdminStaffNewPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({ default: m.AdminStaffNewPage }))
);
const AdminSettingsPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({ default: m.AdminSettingsPage }))
);
const PiiRequestsPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({ default: m.PiiRequestsPage }))
);
const AuditLogPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({ default: m.AuditLogPage }))
);
const DevFeesPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({ default: m.DevFeesPage }))
);
const DevCustomersVaultPage = lazy(() =>
  import("./pages/GovernancePages").then((m) => ({
    default: m.DevCustomersVaultPage,
  }))
);
const AuditActionDetailPage = lazy(() =>
  import("./pages/AuditActionDetailPage").then((m) => ({
    default: m.AuditActionDetailPage,
  }))
);

export function App() {
  const location = useLocation();
  // Keep AdminChatsPage mounted across /admin/chats tab routes so focus/reply state survives tab switches.
  const suspenseKey = location.pathname.startsWith("/admin/chats")
    ? "/admin/chats"
    : location.pathname;
  return (
    <OpsProvider>
      <Routes>
        <Route
          path="/admin/login"
          element={
            <ChunkErrorBoundary resetKey={location.pathname} portalLabel="Operations">
              <Suspense fallback={<OpsPageSkeleton variant="auth" />}>
                <AdminLoginPage />
              </Suspense>
            </ChunkErrorBoundary>
          }
        />
        <Route
          path="/admin/verify"
          element={
            <ChunkErrorBoundary resetKey={location.pathname} portalLabel="Operations">
              <Suspense fallback={<OpsPageSkeleton variant="auth" />}>
                <AdminVerifyEmailPage />
              </Suspense>
            </ChunkErrorBoundary>
          }
        />
        <Route
          path="/admin/totp-setup"
          element={
            <ChunkErrorBoundary resetKey={location.pathname} portalLabel="Operations">
              <Suspense fallback={<OpsPageSkeleton variant="auth" />}>
                <AdminTotpSetupPage />
              </Suspense>
            </ChunkErrorBoundary>
          }
        />

        <Route
          path="/*"
          element={
            <RequireStaffRole
              allowedRoles={["ordinary_admin", "admin_manager", "developer"]}
            >
              <AdminShell>
                <ChunkErrorBoundary resetKey={location.pathname} portalLabel="Operations">
                  <Suspense
                    key={suspenseKey}
                    fallback={
                      <OpsPageSkeleton variant={pickOpsSkeletonVariant(location.pathname)} />
                    }
                  >
                    <Routes>
                    <Route path="/admin/dashboard" element={<DashboardPage />} />
                    <Route path="/admin/orders" element={<AdminOrdersPage />} />
                    <Route
                      path="/admin/orders/:orderToken"
                      element={<AdminOrderDetailPage />}
                    />
                    <Route path="/admin/products" element={<AdminProductsPage />} />
                    <Route
                      path="/admin/products/new"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Product Creation Restricted"
                          message="Adding or editing products is restricted to Admin Manager and Developer."
                        >
                          <AdminProductNewPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/products/attributes"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Taxonomy Management Restricted"
                          message="Catalog attributes management is restricted to Admin Manager and Developer."
                        >
                          <AdminProductAttributesPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route path="/admin/returns" element={<AdminReturnsPage />} />
                    <Route path="/admin/returns/:returnCode" element={<AdminReturnDetailPage />} />
                    <Route path="/admin/coupons" element={<AdminCouponsPage />} />
                    <Route path="/admin/couriers" element={<AdminCouriersPage />} />
                    <Route path="/admin/payments" element={<AdminPaymentsPage />} />
                    <Route path="/admin/chats" element={<AdminChatsPage section="general" />} />
                    <Route path="/admin/chats/general" element={<AdminChatsPage section="general" />} />
                    <Route path="/admin/chats/focus" element={<AdminChatsPage section="focus" />} />
                    <Route path="/admin/tickets" element={<AdminTicketsPage />} />
                    <Route path="/admin/tickets/:ticketCode" element={<AdminTicketDetailPage />} />

                    {/* Manager & Developer Only */}
                    <Route
                      path="/admin/flash-sales"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Flash Sales Restricted"
                          message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
                        >
                          <AdminFlashSalesOverviewPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/flash-sales/new"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Flash Sales Restricted"
                          message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
                        >
                          <AdminFlashSaleBuilderPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/flash-sales/:slug"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Flash Sales Restricted"
                          message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
                        >
                          <AdminFlashSaleDetailPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/analytics"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Manager Analytics Restricted"
                          message="Full E-Commerce Analytics (/admin/analytics) is restricted to Admin Manager and Developer roles."
                        >
                          <AnalyticsPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/reports"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Sales Reports Restricted"
                          message="Bulk CSV/PDF Sales Reports (/admin/reports) are blocked for Basic Admin to prevent bulk scraping."
                        >
                          <AdminReportsPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/staff"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Staff Management Restricted"
                          message="Basic Admin account governance is restricted to Admin Manager and Developer."
                        >
                          <AdminStaffPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/staff/new"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Staff Provisioning Restricted"
                          message="Adding staff accounts is restricted to Admin Manager and Developer."
                        >
                          <AdminStaffNewPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/staff/history/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Staff History Detail Restricted"
                          message="Staff Account Change History action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="staff_history" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/pii-requests"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="PII Requests Restricted"
                          message="Break-Glass PII access requests are restricted to Admin Manager and Developer."
                        >
                          <PiiRequestsPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/settings"
                      element={
                        <RequireStaffRole
                          allowedRoles={["admin_manager", "developer"]}
                          title="Settings Restricted"
                          message="Centralized operational Settings (/admin/settings) are restricted to Admin Manager and Developer."
                        >
                          <AdminSettingsPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/audit/chats"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/admin/audit/chats)"
                          message="Chat Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="chats" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/audit/chats/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/admin/audit/chats)"
                          message="Chat Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="chat" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/audit/orders"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/admin/audit/orders)"
                          message="Orders Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="orders" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/audit/orders/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/admin/audit/orders)"
                          message="Order Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="order" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/audit/products"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/admin/audit/products)"
                          message="Products Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="products" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/admin/audit/products/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/admin/audit/products)"
                          message="Product Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="product" />
                        </RequireStaffRole>
                      }
                    />

                    {/* Developer Only */}
                    <Route
                      path="/dev/admins"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/admins)"
                          message="Managing Admin Manager accounts is strictly restricted to the Developer role."
                        >
                          <AdminStaffPage devMode />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/admins/new"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/admins/new)"
                          message="Provisioning Admin Manager or Developer accounts is strictly restricted to Developer."
                        >
                          <AdminStaffNewPage devMode />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/admins/history/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/admins/history)"
                          message="Admin History action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="admins_history" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/fees"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Governance Only (/dev/fees)"
                          message="Tax (PPN) and Service Charge configuration is strictly restricted to the Developer role."
                        >
                          <DevFeesPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Full Audit Trail Restricted (/dev/audit)"
                          message="The full append-only Audit Trail (including Admin Account Audit History) is Developer-only."
                        >
                          <AuditLogPage scope="all" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/flash-sales"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/flash-sales)"
                          message="Flash Sale Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="flash_sales" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/flash-sales/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/flash-sales)"
                          message="Flash Sale Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="flash_sale" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/coupons"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/coupons)"
                          message="Coupon Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="coupons" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/coupons/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/coupons)"
                          message="Coupon Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="coupon" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/tickets"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/tickets)"
                          message="Support Ticket Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="tickets" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/tickets/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/tickets)"
                          message="Support Ticket Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="support_ticket" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/returns"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/returns)"
                          message="Return Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="returns" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/returns/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/returns)"
                          message="Return Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="return" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/couriers"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/couriers)"
                          message="Courier Audit History is strictly restricted to the Developer role."
                        >
                          <AuditLogPage scope="couriers" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/couriers/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/couriers)"
                          message="Courier Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="courier" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/chats"
                      element={<Navigate to="/admin/audit/chats" replace />}
                    />
                    <Route
                      path="/dev/audit/chats/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Developer Only (/dev/audit/chats)"
                          message="Chat Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="chat" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/audit/:eventId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          title="Full Audit Detail Restricted (/dev/audit)"
                          message="Full Audit action details are strictly restricted to the Developer role."
                        >
                          <AuditActionDetailPage scope="full" />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/customers"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          allowManagerWithPiiGrant
                          title="Customer PII Vault Restricted (/dev/customers)"
                          message="Read-only Customer PII Vault requires Developer role or an active Triple-Confirmed Manager break-glass grant."
                        >
                          <DevCustomersVaultPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route
                      path="/dev/customers/:customerId"
                      element={
                        <RequireStaffRole
                          allowedRoles={["developer"]}
                          allowManagerWithPiiGrant
                          title="Customer PII Vault Restricted (/dev/customers)"
                          message="Read-only Customer PII Vault requires Developer role or an active Triple-Confirmed Manager break-glass grant."
                        >
                          <DevCustomersVaultPage />
                        </RequireStaffRole>
                      }
                    />
                    <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
                    </Routes>
                  </Suspense>
                </ChunkErrorBoundary>
              </AdminShell>
            </RequireStaffRole>
          }
        />
      </Routes>
    </OpsProvider>
  );
}
