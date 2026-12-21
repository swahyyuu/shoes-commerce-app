import { Redis } from "ioredis";
import type { AppEnv } from "./env.js";

export function createRedisClient(env: AppEnv): Redis {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
  });
}
