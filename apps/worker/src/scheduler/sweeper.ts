import { Job, JobEvent, Notification, type JobDoc } from '@mintiny/db';
import { createQueue, createRedis, QUEUES } from '@mintiny/events';
import type { Env } from '@mintiny/config';
import type { Logger } from 'pino';

/** Re-enqueue jobs that are due within this lead window on every sweep. */
const ENQUEUE_LEAD_MS = 120_000;
/** A job older than this without a dispatcher is treated as missed. */
const OFFLINE_GRACE_MS = 5 * 60_000;
const MAX_SWEEP_JOBS = 200;

/**
 * Durable scheduler recovery. BullMQ delayed jobs provide precision; this
 * sweeper is the safety net when Redis is flushed or a job's delayed entry is
 * lost. It also expires jobs the host was asleep for, with `HOST_OFFLINE`.
 */
export class SchedulerSweeper {
  private readonly connection: ReturnType<typeof createRedis>;
  private readonly queue: ReturnType<typeof createQueue>;

  constructor(
    private readonly env: Env,
    private readonly logger: Logger,
  ) {
    this.connection = createRedis(env.REDIS_URL);
    this.queue = createQueue(QUEUES.jobSchedule, this.connection);
  }

  async sweep(): Promise<void> {
    const now = new Date();
    const expired = await this.expireMissed(now);
    const enqueued = await this.enqueueDue(now);
    if (expired > 0 || enqueued > 0) {
      this.logger.info({ expired, enqueued }, 'scheduler sweep complete');
    }
  }

  private async expireMissed(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - OFFLINE_GRACE_MS);
    const candidates = await Job.find({
      status: { $in: ['queued', 'scheduled', 'warming'] },
      runAt: { $lt: cutoff },
      $or: [
        { claimExpiresAt: { $exists: false } },
        { claimExpiresAt: null },
        { claimExpiresAt: { $lte: now } },
      ],
    })
      .limit(MAX_SWEEP_JOBS)
      .lean<JobDoc[]>();

    let expired = 0;
    for (const job of candidates) {
      const updated = await Job.findOneAndUpdate(
        {
          _id: job._id,
          status: job.status,
          $or: [
            { claimExpiresAt: { $exists: false } },
            { claimExpiresAt: null },
            { claimExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            status: 'expired',
            errorCode: 'HOST_OFFLINE',
            errorMessage: 'The scheduler host was offline before the job could start',
            finishedAt: now,
          },
          $inc: { eventSeq: 1 },
          $unset: { claimedBy: '', claimExpiresAt: '' },
        },
        { new: true },
      ).lean<JobDoc>();
      if (!updated) continue;

      await JobEvent.create({
        jobId: job._id,
        seq: updated.eventSeq,
        type: 'job.expired',
        level: 'error',
        message: 'The scheduler host was offline before the job could start',
        data: { runAt: job.runAt?.toISOString() },
      });
      await Notification.create({
        userId: job.userId,
        channel: 'in-app',
        template: 'job.expired',
        payload: {
          jobId: job._id,
          status: 'expired',
          message: 'The scheduler host was offline before the job could start',
          ...(job.runAt ? { runAt: job.runAt.toISOString() } : {}),
          ...(job.targetSnapshot ? { targetSnapshot: job.targetSnapshot } : {}),
        },
        status: 'sent',
        attempts: 0,
        sentAt: now,
      }).catch((error: unknown) => {
        this.logger.warn(
          { jobId: job._id, error: error instanceof Error ? error.message : String(error) },
          'Could not persist the expiry notification',
        );
      });
      expired += 1;
    }
    return expired;
  }

  private async enqueueDue(now: Date): Promise<number> {
    const horizon = new Date(now.getTime() + ENQUEUE_LEAD_MS);
    const due = await Job.find({
      status: { $in: ['queued', 'scheduled'] },
      runAt: { $lte: horizon },
      $or: [
        { claimExpiresAt: { $exists: false } },
        { claimExpiresAt: null },
        { claimExpiresAt: { $lte: now } },
      ],
    })
      .sort({ runAt: 1 })
      .limit(MAX_SWEEP_JOBS)
      .lean<JobDoc[]>();

    let enqueued = 0;
    for (const job of due) {
      if (!job.runAt) continue;
      const delay = Math.max(0, job.runAt.getTime() - Date.now());
      try {
        await this.queue.add(
          'job.schedule',
          { jobId: job._id },
          {
            jobId: `job:${job._id}`,
            delay,
            attempts: 5,
            backoff: { type: 'exponential', delay: 2_000 },
            removeOnComplete: true,
            removeOnFail: 1_000,
          },
        );
        enqueued += 1;
      } catch (error) {
        this.logger.warn(
          { jobId: job._id, error: error instanceof Error ? error.message : String(error) },
          'Could not re-enqueue a scheduled job',
        );
      }
    }
    return enqueued;
  }

  async close(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
