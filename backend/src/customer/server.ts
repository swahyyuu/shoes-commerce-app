import { createLogger, getEnv } from "../common/index.js";
import { buildCustomerApp } from "./app.js";

const logger = createLogger({ service: "customer-api" });

async function main() {
  const env = getEnv();
  const instance = await buildCustomerApp({ env });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ event: "SHUTDOWN_STARTED", signal });
    const timer = setTimeout(() => {
      logger.error({ event: "SHUTDOWN_FORCED" });
      process.exit(1);
    }, 15_000);
    timer.unref();
    await instance.close();
    clearTimeout(timer);
    logger.info({ event: "SHUTDOWN_COMPLETE" });
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await instance.app.listen({ host: "127.0.0.1", port: env.CUSTOMER_API_PORT });
  logger.info({
    event: "CUSTOMER_API_LISTENING",
    host: "127.0.0.1",
    port: env.CUSTOMER_API_PORT,
  });
}

main().catch((err) => {
  logger.error({
    event: "CUSTOMER_API_BOOT_FAILED",
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
