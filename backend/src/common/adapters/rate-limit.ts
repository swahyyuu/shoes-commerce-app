import type { Redis } from "ioredis";
import { randomBytes } from "node:crypto";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface IRateLimitStoreAdapter {
  consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs - windowMs)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = windowMs
  if oldest[2] then
    retryMs = math.max(1000, (tonumber(oldest[2]) + windowMs) - nowMs)
  end
  return {0, 0, math.ceil(retryMs / 1000)}
end

redis.call('ZADD', key, nowMs, member)
redis.call('PEXPIRE', key, windowMs)
return {1, limit - (count + 1), 0}
`;

// shortcut: point REDIS_URL to clustered Redis at Tier 2–3
export class RedisSlidingWindowAdapter implements IRateLimitStoreAdapter {
  constructor(private readonly redis: Redis) {}

  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const nowMs = Date.now();
    const windowMs = windowSeconds * 1000;
    const member = `${nowMs}:${randomBytes(6).toString("hex")}`;
    const raw = (await this.redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      key,
      String(nowMs),
      String(windowMs),
      String(limit),
      member
    )) as [number, number, number];
    return {
      allowed: Number(raw[0]) === 1,
      remaining: Math.max(0, Number(raw[1])),
      retryAfterSeconds: Math.max(0, Number(raw[2])),
    };
  }
}
