import type { StaffRole } from "@aus/shared/contracts/common";

/**
 * Minimal live HTTP + SSE client for admin-dev-api (/api/ops/*).
 * Activated when VITE_USE_MOCKS=false. Always sends HttpOnly aus_staff cookies via credentials: "include".
 */
const DEFAULT_OPS_BASE = "/api/ops";

export function getOpsApiBase(): string {
  const configured = import.meta.env.VITE_OPS_API_BASE_URL;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_OPS_BASE).replace(/\/$/, "");
}

async function opsJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getOpsApiBase()}${path}`, {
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

export interface LiveStaffProfile {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  status: "pending_verification" | "active" | "suspended";
  emailVerified: boolean;
  totpEnabled: boolean;
  themePreference: "light" | "dark" | "system";
  presenceStatus: "online" | "idle" | "offline";
  idleTimeoutMinutes: number;
  lastSeenAt: string | null;
}

export interface LiveOpsNotification {
  id: string;
  eventType: string;
  title: string;
  body: string;
  linkPath: string | null;
  isRead: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveOpsChatThreadSummary {
  id: string;
  customerId: string;
  customerName: string;
  topic: string;
  productId: string | null;
  orderLookupCode: string | null;
  assignedStaffId: string | null;
  status: string;
  lastMessage: string | null;
  lastSenderName: string | null;
  lastSenderType: string | null;
  lastMessageAt: string;
  lastMessageAtWib: string;
}

export interface LiveOpsChatMessage {
  id: string;
  threadId?: string;
  senderType: "customer" | "staff";
  senderDisplayName: string;
  senderRoleLabel: string | null;
  body: string;
  createdAt: string;
  createdAtWib: string;
}

export const opsLiveApi = {
  getMe: () => opsJson<{ sessionId: string; staff: LiveStaffProfile }>("/auth/me"),
  login: (email: string, password: string, code: string) =>
    opsJson<{ sessionId: string; expiresAt: string; staff: LiveStaffProfile }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, code }),
    }),
  heartbeat: (status: "online" | "idle" = "online") =>
    opsJson<{ status: string; presenceStatus: string }>("/auth/heartbeat", {
      method: "POST",
      body: JSON.stringify({ status }),
    }),
  logout: () => opsJson<{ loggedOut: boolean }>("/auth/logout", { method: "POST" }),
  getNotifications: () =>
    opsJson<{ unreadCount: number; notifications: LiveOpsNotification[] }>("/notifications"),
  markNotificationRead: (notificationId: string) =>
    opsJson<{ updated: boolean }>("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ mode: "single", notificationId }),
    }),
  markAllNotificationsRead: () =>
    opsJson<{ updated: boolean }>("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ mode: "all" }),
    }),
  listChats: () => opsJson<{ threads: LiveOpsChatThreadSummary[] }>("/chats"),
  getChatThread: (threadId: string) =>
    opsJson<{ thread: LiveOpsChatThreadSummary; messages: LiveOpsChatMessage[] }>(
      `/chats/${encodeURIComponent(threadId)}`
    ),
  replyToChat: (threadId: string, body: string) =>
    opsJson<{ message: LiveOpsChatMessage }>(`/chats/${encodeURIComponent(threadId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
};

/**
 * Opens an authenticated EventSource to /api/ops/events/stream with clean teardown.
 */
export function openOpsEventStream(handlers: {
  onNotification?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
  onChatMessage?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
  onPresence?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
}): () => void {
  const es = new EventSource(`${getOpsApiBase()}/events/stream`, { withCredentials: true });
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
  const onPres = (e: Event) => {
    const data = parse(e);
    if (data) handlers.onPresence?.(data);
  };
  es.addEventListener("notification", onNotif);
  es.addEventListener("chat_message", onChat);
  es.addEventListener("presence", onPres);
  return () => {
    es.removeEventListener("notification", onNotif);
    es.removeEventListener("chat_message", onChat);
    es.removeEventListener("presence", onPres);
    es.close();
  };
}
