import { lazy, Suspense, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ProductCardSkeleton } from "@common/components/States";
import { CustomerShell } from "./components/CustomerShell";
import { RequireCustomerAuth } from "./components/RequireCustomerAuth";
import { CustomerProvider, useCustomer } from "./context/CustomerContext";

const HomePage = lazy(() =>
  import("./pages/HomePage").then((m) => ({ default: m.HomePage }))
);
const CatalogPage = lazy(() =>
  import("./pages/CatalogPage").then((m) => ({ default: m.CatalogPage }))
);
const ProductDetailPage = lazy(() =>
  import("./pages/ProductDetailPage").then((m) => ({
    default: m.ProductDetailPage,
  }))
);
const RegisterPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.RegisterPage }))
);
const LoginPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.LoginPage }))
);
const VerifyOtpPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.VerifyOtpPage }))
);
const CartPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({ default: m.CartPage }))
);
const CheckoutPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({ default: m.CheckoutPage }))
);
const SandboxPaymentPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({
    default: m.SandboxPaymentPage,
  }))
);
const OrdersPage = lazy(() =>
  import("./pages/OrdersPages").then((m) => ({ default: m.OrdersPage }))
);
const OrderDetailPage = lazy(() =>
  import("./pages/OrdersPages").then((m) => ({ default: m.OrderDetailPage }))
);
const HelpPage = lazy(() =>
  import("./pages/UtilityPages").then((m) => ({ default: m.HelpPage }))
);
const ChatPage = lazy(() =>
  import("./pages/UtilityPages").then((m) => ({ default: m.ChatPage }))
);
const WishlistPage = lazy(() =>
  import("./pages/UtilityPages").then((m) => ({ default: m.WishlistPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/UtilityPages").then((m) => ({ default: m.SettingsPage }))
);

function RouteSkeleton() {
  return (
    <div
      role="status"
      className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-6 space-y-6"
      aria-busy="true"
      aria-label="Loading page"
    >
      <div className="h-9 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {[0, 1, 2, 3].map((i) => (
          <ProductCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

function CustomerRoutes() {
  const { wishlist, toggleWishlist, addToCart } = useCustomer();
  const [chatOpen, setChatOpen] = useState(false);
  const [chatContextProduct, setChatContextProduct] = useState<string | null>(
    null
  );

  return (
    <CustomerShell
      chatOpen={chatOpen}
      onChatOpenChange={setChatOpen}
      chatContextProduct={chatContextProduct}
    >
      <Suspense fallback={<RouteSkeleton />}>
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                wishlist={wishlist}
                onToggleWishlist={toggleWishlist}
              />
            }
          />
          <Route
            path="/catalog"
            element={
              <CatalogPage
                wishlist={wishlist}
                onToggleWishlist={toggleWishlist}
              />
            }
          />
          <Route
            path="/search"
            element={
              <CatalogPage
                wishlist={wishlist}
                onToggleWishlist={toggleWishlist}
              />
            }
          />
          <Route
            path="/:origin/:slugWithIds"
            element={
              <ProductDetailPage
                wishlist={wishlist}
                onToggleWishlist={toggleWishlist}
                onAddToCart={addToCart}
                onAskStaff={(name) => {
                  setChatContextProduct(name);
                  setChatOpen(true);
                }}
              />
            }
          />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/verify-otp" element={<VerifyOtpPage />} />
          <Route path="/help" element={<HelpPage />} />

          {/* Protected Customer Routes (Zero-Flash RequireCustomerAuth) */}
          <Route
            path="/cart"
            element={
              <RequireCustomerAuth>
                <CartPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/checkout"
            element={
              <RequireCustomerAuth>
                <CheckoutPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/pay/:orderToken"
            element={
              <RequireCustomerAuth>
                <SandboxPaymentPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/orders"
            element={
              <RequireCustomerAuth>
                <OrdersPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/orders/:orderToken"
            element={
              <RequireCustomerAuth>
                <OrderDetailPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireCustomerAuth>
                <Navigate to="/settings/profile" replace />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/settings/*"
            element={
              <RequireCustomerAuth>
                <SettingsPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/chat"
            element={
              <RequireCustomerAuth>
                <ChatPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/wishlist"
            element={
              <RequireCustomerAuth>
                <WishlistPage
                  wishlist={wishlist}
                  onToggleWishlist={toggleWishlist}
                />
              </RequireCustomerAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </CustomerShell>
  );
}

export function App() {
  return (
    <CustomerProvider>
      <CustomerRoutes />
    </CustomerProvider>
  );
}
