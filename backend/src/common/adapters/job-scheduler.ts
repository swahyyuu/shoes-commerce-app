import type { Pool, PoolClient } from "pg";

export interface JobRunOutcome {
  ran: boolean;
  skippedLocked: boolean;
  result?: unknown;
}

export interface JobDefinition {
  name: string;
  lockKey: number;
  intervalMs: number;
  handler: (client: PoolClient) => Promise<unknown>;
}

export interface IJobSchedulerAdapter {
  registerJob(def: JobDefinition): void;
  runJobOnce(name: string): Promise<JobRunOutcome>;
  start(): void;
  stop(): Promise<void>;
}

// shortcut: migrate to K8s CronJobs or BullMQ at Tier 2–3
export class AdvisoryLockedCronAdapter implements IJobSchedulerAdapter {
  private readonly jobs = new Map<string, JobDefinition>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<Promise<unknown>>();
  private stopped = false;

  constructor(
    private readonly pool: Pool,
    private readonly onError?: (jobName: string, err: unknown) => void
  ) {}

  registerJob(def: JobDefinition): void {
    this.jobs.set(def.name, def);
  }

  async runJobOnce(name: string): Promise<JobRunOutcome> {
    const def = this.jobs.get(name);
    if (!def) {
      throw new Error(`Unknown worker job: ${name}`);
    }

    const client = await this.pool.connect();
    let lockAcquired = false;
    try {
      const lockRes = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [def.lockKey]
      );
      lockAcquired = Boolean(lockRes.rows[0]?.locked);
      if (!lockAcquired) {
        return { ran: false, skippedLocked: true };
      }

      const result = await def.handler(client);
      return { ran: true, skippedLocked: false, result };
    } finally {
      if (lockAcquired) {
        await client.query("SELECT pg_advisory_unlock($1)", [def.lockKey]).catch(() => undefined);
      }
      client.release();
    }
  }

  start(): void {
    this.stopped = false;
    for (const def of this.jobs.values()) {
      if (this.timers.has(def.name)) continue;
      const tick = () => {
        if (this.stopped) return;
        const p = this.runJobOnce(def.name)
          .catch((err) => {
            this.onError?.(def.name, err);
          })
          .finally(() => {
            this.inFlight.delete(p);
          });
        this.inFlight.add(p);
      };
      const timer = setInterval(tick, def.intervalMs);
      timer.unref?.();
      this.timers.set(def.name, timer);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
    if (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }
}
