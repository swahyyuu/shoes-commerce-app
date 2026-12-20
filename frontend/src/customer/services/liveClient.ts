/**
 * Minimal live HTTP + SSE client for customer-api (/api/store/*).
 * Activated when VITE_USE_MOCKS=false. Always sends HttpOnly aus_cust cookies via credentials: "include".
 */
const DEFAULT_BASE = "/api/store";

export function getCustomerApiBase(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_BASE).replace(/\/$/, "");
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getCustomerApiBase()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
    const error = new Error(errBody?.message ?? `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    error.status = res.status;
    error.code = errBody?.error;
    throw error;
  }
  return (await res.json()) as T;
}

export interface LiveCustomerProfile {
  id: string;
  fullName: string;
  emailMasked: string;
  phoneMasked: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  termsVersion: string;
  themePreference: "light" | "dark" | "system";
  lastActiveAt: string;
}

export interface LiveCustomerNotification {
  id: string;
  eventType: string;
  title: string;
  body: string;
  linkPath: string | null;
  isRead: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveCustomerChatMessage {
  id: string;
  threadId?: string;
  senderType: "customer" | "staff";
  senderDisplayName: string;
  senderRoleLabel: "Staff" | "Manager" | null;
  body: string;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveCustomerChatThread {
  id: string;
  topic: string;
  productId: string | null;
  orderLookupCode: string | null;
  status: string;
  lastMessageAt: string;
  lastMessageAtWib: string;
}

export const customerLiveApi = {
  getMe: () => apiJson<LiveCustomerProfile>("/me"),
  loginWithPin: (email: string, pin: string) =>
    apiJson<{ user?: LiveCustomerProfile; status?: string; challengeId?: string; emailMasked?: string }>(
      "/auth/pin/login",
      {
        method: "POST",
        body: JSON.stringify({ email, pin }),
      }
    ),
  logout: () => apiJson<{ loggedOut: boolean }>("/auth/logout", { method: "POST" }),
  getNotifications: () =>
    apiJson<{ unreadCount: number; notifications: LiveCustomerNotification[] }>("/notifications"),
  markNotificationRead: (notificationId: string) =>
    apiJson<{ updated: boolean }>("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ mode: "single", notificationId }),
    }),
  markAllNotificationsRead: () =>
    apiJson<{ updated: boolean }>("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ mode: "all" }),
    }),
  listChats: () =>
    apiJson<{
      activeResponders: Array<{ displayName: string; roleLabel: "Staff" | "Manager" }>;
      threads: LiveCustomerChatThread[];
    }>("/chats"),
  getChatThread: (threadId: string) =>
    apiJson<{
      activeResponders: Array<{ displayName: string; roleLabel: "Staff" | "Manager" }>;
      thread: LiveCustomerChatThread;
      messages: LiveCustomerChatMessage[];
    }>(`/chats/${encodeURIComponent(threadId)}`),
  createChat: (body: string, topic: "product_inquiry" | "order_support" | "general_help" = "general_help") =>
    apiJson<{ thread: LiveCustomerChatThread; message: LiveCustomerChatMessage }>("/chats", {
      method: "POST",
      body: JSON.stringify({ topic, body }),
    }),
  sendChatMessage: (threadId: string, body: string) =>
    apiJson<{ message: LiveCustomerChatMessage }>(`/chats/${encodeURIComponent(threadId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
};

/**
 * Opens an authenticated EventSource to /api/store/events/stream with clean teardown.
 */
export function openCustomerEventStream(handlers: {
  onNotification?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
  onChatMessage?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
}): () => void {
  const es = new EventSource(`${getCustomerApiBase()}/events/stream`, { withCredentials: true });
  const parse = (e: Event) => {
    try {
      return JSON.parse((e as MessageEvent<string>).data) as {
        type: string;
        payload: Record<string, unknown>;
        occurredAt: string;
      };
    } catch {
      return null;
    }
  };
  const onNotif = (e: Event) => {
    const data = parse(e);
    if (data) handlers.onNotification?.(data);
  };
  const onChat = (e: Event) => {
    const data = parse(e);
    if (data) handlers.onChatMessage?.(data);
  };
  es.addEventListener("notification", onNotif);
  es.addEventListener("chat_message", onChat);
  return () => {
    es.removeEventListener("notification", onNotif);
    es.removeEventListener("chat_message", onChat);
    es.close();
  };
}
