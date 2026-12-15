import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createQueue, createRedis, QUEUES, schedulerJobKeys } from '@mintiny/events';
import type { Env } from '@mintiny/config';
import { ENV } from '../config/env';

/**
 * BullMQ producer for the durable scheduler queue. Jobs are keyed by their
 * MongoDB id so the API dispatcher and the worker sweeper can re-enqueue the
 * same job without creating duplicates. An `at` job gets three delayed entries:
 * prewarm (T-60s), hot (T-2s), and fire (stage start).
 */
@Injectable()
export class JobsQueue implements OnApplicationShutdown {
  private readonly logger = new Logger('JobsQueue');
  private readonly connection: ReturnType<typeof createRedis>;
  private readonly queue: ReturnType<typeof createQueue>;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.connection = createRedis(env.REDIS_URL);
    this.queue = createQueue(QUEUES.jobSchedule, this.connection);
  }

  static jobKey(jobId: string): string {
    return schedulerJobKeys(jobId).fire;
  }

  static prewarmKey(jobId: string): string {
    return schedulerJobKeys(jobId).prewarm;
  }

  static hotKey(jobId: string): string {
    return schedulerJobKeys(jobId).hot;
  }

  async enqueue(jobId: string, runAt: Date): Promise<void> {
    await this.add('job.schedule', JobsQueue.jobKey(jobId), jobId, runAt);
  }

  /** Build quotes ahead of the stage start so the hot path only has to send. */
  async enqueuePrewarm(jobId: string, at: Date): Promise<void> {
    await this.add('job.prewarm', JobsQueue.prewarmKey(jobId), jobId, at);
  }

  /** Refresh quotes and lock the job in just before the stage start. */
  async enqueueHot(jobId: string, at: Date): Promise<void> {
    await this.add('job.hot', JobsQueue.hotKey(jobId), jobId, at);
  }

  async remove(jobId: string): Promise<void> {
    const keys = schedulerJobKeys(jobId);
    for (const key of [keys.fire, keys.prewarm, keys.hot]) {
      try {
        const existing = await this.queue.getJob(key);
        if (existing) await existing.remove();
      } catch (error) {
        // A job that is already active cannot be removed; the dispatcher checks
        // the terminal state and skips it.
        this.logger.warn(
          { jobId, key, error: error instanceof Error ? error.message : String(error) },
          'Could not remove a queued scheduler job',
        );
      }
    }
  }

  private async add(name: string, key: string, jobId: string, at: Date): Promise<void> {
    const delay = Math.max(0, at.getTime() - Date.now());
    await this.queue.add(
      name,
      { jobId },
      {
        jobId: key,
        delay,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: true,
        removeOnFail: 1_000,
      },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
