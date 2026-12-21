import type { FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";

export interface RealtimeEvent {
  type: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export type RealtimeHandler = (event: RealtimeEvent) => void;

export interface IRealtimeBrokerAdapter {
  publish(channel: string, event: RealtimeEvent): Promise<void>;
  subscribe(channel: string, handler: RealtimeHandler): Promise<() => Promise<void>>;
  activeSubscriptionCount(): number;
  close(): Promise<void>;
}

/**
 * Shared Redis channel conventions enforcing strict per-origin/realm isolation.
 */
export const RealtimeChannels = {
  customerNotifications: (userId: string) => `rt:customer:${userId}:notifications`,
  customerChat: (userId: string) => `rt:chat:customer:${userId}`,
  staffNotifications: (staffId: string) => `rt:staff:${staffId}:notifications`,
  staffRoleNotifications: (role: string) => `rt:staff:role:${role}:notifications`,
  staffChatInbox: () => "rt:chat:staff:inbox",
  staffPresence: () => "rt:staff:presence",
} as const;

export const ACTIVE_RESPONDERS_REDIS_KEY = "presence:active_responders";

// shortcut: point REDIS_URL to ElastiCache/Memorystore at Tier 2–3
export class RedisPubSubSseAdapter implements IRealtimeBrokerAdapter {
  private readonly sub: Redis;
  private readonly listeners = new Map<string, Set<RealtimeHandler>>();
  private readonly pendingSubscribes = new Map<string, Promise<unknown>>();
  private readonly onMessage: (channel: string, message: string) => void;
  private closed = false;

  constructor(private readonly pub: Redis) {
    this.sub = pub.duplicate({
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
    });
    this.onMessage = (channel, message) => {
      const handlers = this.listeners.get(channel);
      if (!handlers || handlers.size === 0) return;
      let parsed: RealtimeEvent;
      try {
        parsed = JSON.parse(message) as RealtimeEvent;
      } catch {
        return;
      }
      for (const handler of [...handlers]) {
        try {
          handler(parsed);
        } catch {
          // Never let a single SSE consumer exception disrupt sibling subscribers.
        }
      }
    };
    this.sub.on("message", this.onMessage);
  }

  async publish(channel: string, event: RealtimeEvent): Promise<void> {
    if (this.closed) return;
    await this.pub.publish(channel, JSON.stringify(event));
  }

  async subscribe(channel: string, handler: RealtimeHandler): Promise<() => Promise<void>> {
    if (this.closed) {
      return async () => undefined;
    }
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
      // Track in-flight SUBSCRIBE so concurrent callers wait for Redis confirmation
      const pending = this.sub.subscribe(channel);
      this.pendingSubscribes.set(channel, pending);
      try {
        await pending;
      } catch (err) {
        if (this.listeners.get(channel) === set && set.size === 0) {
          this.listeners.delete(channel);
        }
        throw err;
      } finally {
        if (this.pendingSubscribes.get(channel) === pending) {
          this.pendingSubscribes.delete(channel);
        }
      }
    } else {
      const pending = this.pendingSubscribes.get(channel);
      if (pending) await pending;
    }
    if (this.closed) {
      return async () => undefined;
    }
    set.add(handler);

    let unsubscribed = false;
    return async () => {
      if (unsubscribed) return;
      unsubscribed = true;
      const current = this.listeners.get(channel);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.listeners.delete(channel);
        if (!this.closed) {
          await this.sub.unsubscribe(channel).catch(() => undefined);
        }
      }
    };
  }

  activeSubscriptionCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    this.sub.off("message", this.onMessage);
    this.sub.disconnect();
  }
}

export interface StreamSseOptions {
  req: FastifyRequest;
  reply: FastifyReply;
  broker: IRealtimeBrokerAdapter;
  channels: string[];
  allowedOrigins: string[];
  keepaliveMs?: number;
}

/**
 * Hijacks Fastify reply to stream Server-Sent Events with keepalive pings
 * and guaranteed Redis unsubscribe cleanup on client disconnect.
 */
export async function streamSse(options: StreamSseOptions): Promise<void> {
  const { req, reply, broker, channels, allowedOrigins, keepaliveMs = 15_000 } = options;

  reply.hijack();
  const res = reply.raw;
  const origin = req.headers.origin;
  const headers: Record<string, string> = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff",
  };
  if (origin && allowedOrigins.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }

  const unsubscribers: Array<() => Promise<void>> = [];
  let cleaned = false;
  let ready = false;
  const pendingEvents: RealtimeEvent[] = [];

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(keepalive);
    pendingEvents.length = 0;
    req.raw.off("close", cleanup);
    req.raw.off("aborted", cleanup);
    res.off("close", cleanup);
    for (const unsub of unsubscribers) {
      void unsub();
    }
    if (!res.writableEnded) {
      res.end();
    }
  };

  const sendEvent = (evt: RealtimeEvent) => {
    if (cleaned || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    res.write(`event: ${evt.type}\n`);
    res.write(`data: ${JSON.stringify(evt)}\n\n`);
  };

  const keepalive = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    if (!ready) return;
    res.write(": ping\n\n");
  }, keepaliveMs);
  keepalive.unref?.();

  req.raw.on("close", cleanup);
  req.raw.on("aborted", cleanup);
  res.on("close", cleanup);

  // Subscribe to all channels before flushing headers / ": connected" so callers never miss immediate events.
  for (const ch of channels) {
    if (cleaned) break;
    const unsub = await broker.subscribe(ch, (evt) => {
      if (!ready) {
        if (!cleaned) pendingEvents.push(evt);
        return;
      }
      sendEvent(evt);
    });
    if (cleaned) {
      void unsub();
    } else {
      unsubscribers.push(unsub);
    }
  }

  if (cleaned || res.writableEnded || res.destroyed) {
    cleanup();
    return;
  }

  res.writeHead(200, headers);
  res.flushHeaders?.();
  res.write(": connected\n\n");
  ready = true;
  for (const evt of pendingEvents.splice(0)) {
    sendEvent(evt);
  }
}
