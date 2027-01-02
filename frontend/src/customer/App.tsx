import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ChunkErrorBoundary } from "@common/components/ChunkErrorBoundary";
import { CustomerShell } from "./components/CustomerShell";
import { RequireCustomerAuth } from "./components/RequireCustomerAuth";
import { SessionTimeoutModal } from "./components/SessionTimeoutModal";
import {
  StorefrontSkeleton,
  pickStorefrontSkeletonVariant,
} from "./components/StorefrontSkeleton";
import { WishlistToast } from "./components/WishlistToast";
import { CustomerProvider, useCustomer, type ChatProductContext } from "./context/CustomerContext";
import { useCustomerSessionTimeout } from "./hooks/useCustomerSessionTimeout";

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
const TermsPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.TermsPage }))
);
const PrivacyPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.PrivacyPage }))
);
const CartPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({ default: m.CartPage }))
);
const CheckoutPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({ default: m.CheckoutPage }))
);
const OrderConfirmationPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({
    default: m.OrderConfirmationPage,
  }))
);
const SandboxPaymentPage = lazy(() =>
  import("./pages/CartCheckoutPages").then((m) => ({
    default: m.SandboxPaymentPage,
  }))
);
const OrdersPage = lazy(() =>
  import("./pages/OrdersPages").then((m) => ({ default: m.OrdersPage }))
);
const NotificationsPage = lazy(() =>
  import("./pages/NotificationsPage").then((m) => ({ default: m.NotificationsPage }))
);
const OrderDetailPage = lazy(() =>
  import("./pages/OrdersPages").then((m) => ({ default: m.OrderDetailPage }))
);
const HelpPage = lazy(() =>
  import("./pages/UtilityPages").then((m) => ({ default: m.HelpPage }))
);
const SupportPage = lazy(() =>
  import("./pages/SupportPage").then((m) => ({ default: m.SupportPage }))
);
const AccountSupportPage = lazy(() =>
  import("./pages/SupportTicketPages").then((m) => ({ default: m.AccountSupportPage }))
);
const SupportTicketNewPage = lazy(() =>
  import("./pages/SupportTicketPages").then((m) => ({ default: m.SupportTicketNewPage }))
);
const SupportTicketDetailPage = lazy(() =>
  import("./pages/SupportTicketPages").then((m) => ({ default: m.SupportTicketDetailPage }))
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
const PromoLandingPage = lazy(() =>
  import("./pages/PromoLandingPage").then((m) => ({ default: m.PromoLandingPage }))
);

function CustomerRoutes() {
  const { wishlist, toggleWishlist, wishlistToast, dismissWishlistToast, addToCart } =
    useCustomer();
  const sessionTimeout = useCustomerSessionTimeout();
  const location = useLocation();
  const [chatOpen, setChatOpen] = useState(false);
  const [chatContextProduct, setChatContextProduct] = useState<ChatProductContext | null>(
    null
  );

  useEffect(() => {
    setChatContextProduct(null);
  }, [location.pathname]);

  const handleChatOpenChange = (nextOpen: boolean) => {
    setChatOpen(nextOpen);
    if (!nextOpen) {
      setChatContextProduct(null);
    }
  };

  return (
    <CustomerShell
      chatOpen={chatOpen}
      onChatOpenChange={handleChatOpenChange}
      chatContextProduct={chatContextProduct}
    >
      <ChunkErrorBoundary resetKey={location.pathname} portalLabel="Storefront">
        <Suspense
          key={location.pathname}
          fallback={
            <StorefrontSkeleton variant={pickStorefrontSkeletonVariant(location.pathname)} />
          }
        >
          <div key={location.pathname} className="route-fade-in">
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
                  onChatAdmin={(prod) => {
                    setChatContextProduct(prod);
                    setChatOpen(true);
                  }}
                />
              }
            />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/verify-otp" element={<VerifyOtpPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/support" element={<SupportPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="/promo/:slug" element={<PromoLandingPage />} />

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
            path="/checkout/confirmation/:orderToken"
            element={
              <RequireCustomerAuth>
                <OrderConfirmationPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/orders/:orderToken/confirmation"
            element={
              <RequireCustomerAuth>
                <OrderConfirmationPage />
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
            path="/account/support"
            element={
              <RequireCustomerAuth>
                <AccountSupportPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/account/support/new"
            element={
              <RequireCustomerAuth>
                <SupportTicketNewPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/account/support/tickets/:ticketId"
            element={
              <RequireCustomerAuth>
                <SupportTicketDetailPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/account/orders"
            element={
              <RequireCustomerAuth>
                <OrdersPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/account/orders/:orderCode"
            element={
              <RequireCustomerAuth>
                <OrderDetailPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/account/notifications"
            element={
              <RequireCustomerAuth>
                <NotificationsPage />
              </RequireCustomerAuth>
            }
          />
          <Route
            path="/account"
            element={
              <RequireCustomerAuth>
                <Navigate to="/settings/profile" replace />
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
          </div>
        </Suspense>
      </ChunkErrorBoundary>
      <SessionTimeoutModal
        open={sessionTimeout.warningOpen}
        secondsLeft={sessionTimeout.secondsLeft}
        refreshing={sessionTimeout.refreshing}
        capWarning={sessionTimeout.capWarning}
        onStaySignedIn={sessionTimeout.handleStaySignedIn}
        onLogOut={sessionTimeout.handleLogOut}
      />
      <WishlistToast
        message={wishlistToast?.text ?? null}
        onDismiss={dismissWishlistToast}
      />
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
