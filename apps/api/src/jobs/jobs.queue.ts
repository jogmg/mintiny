import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createQueue, createRedis, QUEUES } from '@mintiny/events';
import type { Env } from '@mintiny/config';
import { ENV } from '../config/env';

/**
 * BullMQ producer for the durable scheduler queue. Jobs are keyed by their
 * MongoDB id so the API dispatcher and the worker sweeper can re-enqueue the
 * same job without creating duplicates.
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
    return `job:${jobId}`;
  }

  async enqueue(jobId: string, runAt: Date): Promise<void> {
    const delay = Math.max(0, runAt.getTime() - Date.now());
    await this.queue.add(
      'job.schedule',
      { jobId },
      {
        jobId: JobsQueue.jobKey(jobId),
        delay,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: true,
        removeOnFail: 1_000,
      },
    );
  }

  async remove(jobId: string): Promise<void> {
    try {
      const existing = await this.queue.getJob(JobsQueue.jobKey(jobId));
      if (existing) await existing.remove();
    } catch (error) {
      // A job that is already active cannot be removed; the dispatcher checks
      // the terminal state and skips it.
      this.logger.warn(
        { jobId, error: error instanceof Error ? error.message : String(error) },
        'Could not remove the queued scheduler job',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
