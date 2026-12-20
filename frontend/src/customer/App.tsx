import { useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { CustomerShell } from "./components/CustomerShell";
import { HomePage } from "./pages/HomePage";
import { CatalogPage } from "./pages/CatalogPage";
import { ProductDetailPage } from "./pages/ProductDetailPage";
import { LoginPage, RegisterPage, VerifyOtpPage } from "./pages/AuthPages";
import {
  CartPage,
  CheckoutPage,
  SandboxPaymentPage,
  type CartItem,
} from "./pages/CartCheckoutPages";
import { OrderDetailPage, OrdersPage } from "./pages/OrdersPages";
import {
  ChatPage,
  HelpPage,
  SettingsPage,
  WishlistPage,
} from "./pages/UtilityPages";
import { SEED_PRODUCTS } from "./data/mockData";

export function App() {
  const [wishlist, setWishlist] = useState<string[]>([
    SEED_PRODUCTS[0]!.id,
    SEED_PRODUCTS[8]!.id,
  ]);
  const [cart, setCart] = useState<CartItem[]>([
    {
      productId: SEED_PRODUCTS[0]!.id,
      variantId: SEED_PRODUCTS[0]!.variants[3]!.id,
      qty: 1,
      note: "",
    },
    {
      productId: SEED_PRODUCTS[1]!.id,
      variantId: SEED_PRODUCTS[1]!.variants[1]!.id,
      qty: 1,
      note: "Double box please",
    },
  ]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatContextProduct, setChatContextProduct] = useState<string | null>(null);

  const toggleWishlist = (productId: string) => {
    setWishlist((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const addToCart = (productId: string, variantId: string) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.variantId === variantId);
      if (existing) {
        return prev.map((i) =>
          i.variantId === variantId ? { ...i, qty: i.qty + 1 } : i
        );
      }
      return [...prev, { productId, variantId, qty: 1, note: "" }];
    });
  };

  const updateQty = (variantId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) =>
          i.variantId === variantId ? { ...i, qty: Math.max(0, i.qty + delta) } : i
        )
        .filter((i) => i.qty > 0)
    );
  };

  const removeFromCart = (variantId: string) => {
    setCart((prev) => prev.filter((i) => i.variantId !== variantId));
  };

  const updateNote = (variantId: string, note: string) => {
    setCart((prev) =>
      prev.map((i) => (i.variantId === variantId ? { ...i, note } : i))
    );
  };

  const cartCount = cart.reduce((sum, i) => sum + i.qty, 0);

  return (
    <CustomerShell
      cartCount={cartCount}
      wishlistCount={wishlist.length}
      chatOpen={chatOpen}
      onChatOpenChange={setChatOpen}
      chatContextProduct={chatContextProduct}
    >
      <Routes>
        <Route
          path="/"
          element={
            <HomePage wishlist={wishlist} onToggleWishlist={toggleWishlist} />
          }
        />
        <Route
          path="/catalog"
          element={
            <CatalogPage wishlist={wishlist} onToggleWishlist={toggleWishlist} />
          }
        />
        <Route
          path="/search"
          element={
            <CatalogPage wishlist={wishlist} onToggleWishlist={toggleWishlist} />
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
        <Route
          path="/cart"
          element={
            <CartPage
              cart={cart}
              onUpdateQty={updateQty}
              onRemove={removeFromCart}
              onUpdateNote={updateNote}
            />
          }
        />
        <Route path="/checkout" element={<CheckoutPage cart={cart} />} />
        <Route path="/pay/:orderToken" element={<SandboxPaymentPage />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/orders/:orderToken" element={<OrderDetailPage />} />
        <Route path="/settings/*" element={<SettingsPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route
          path="/wishlist"
          element={
            <WishlistPage
              wishlist={wishlist}
              onToggleWishlist={toggleWishlist}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </CustomerShell>
  );
}
