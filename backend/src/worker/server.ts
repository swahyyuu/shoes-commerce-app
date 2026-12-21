import {
  AdvisoryLockedCronAdapter,
  createLogger,
  createRedisClient,
  createRolePool,
  MailpitAndSandboxOtpAdapter,
  parseEnv,
  RedisPubSubSseAdapter,
} from "../common/index.js";
import { registerWorkerJobs } from "./jobs.js";

async function startWorker() {
  const env = parseEnv(process.env);
  const logger = createLogger({ service: "worker" });
  const pool = createRolePool("worker", env, { max: 6 });
  const redis = createRedisClient(env);
  const realtimeBroker = new RedisPubSubSseAdapter(redis);
  const notifications = new MailpitAndSandboxOtpAdapter(env, pool);

  const scheduler = new AdvisoryLockedCronAdapter(pool, (jobName, err) => {
    logger.error({
      event: "WORKER_JOB_FAILED",
      jobName,
      errMsg: err instanceof Error ? err.message : String(err),
    });
  });

  registerWorkerJobs({
    scheduler,
    env,
    pool,
    realtimeBroker,
    notifications,
    logger,
  });

  scheduler.start();
  const roleRes = await pool.query<{ role: string }>("SELECT current_user AS role");
  logger.info({
    event: "WORKER_STARTED",
    dbRole: roleRes.rows[0]?.role ?? "unknown",
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ event: "SHUTDOWN_START", signal });
    const forceTimer = setTimeout(() => process.exit(1), 15_000);
    forceTimer.unref();
    await scheduler.stop();
    await realtimeBroker.close();
    redis.disconnect();
    await pool.end();
    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

startWorker().catch((err) => {
  process.stderr.write(`Fatal worker startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
