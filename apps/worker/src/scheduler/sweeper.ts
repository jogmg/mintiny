import {
  AuditLog,
  Job,
  JobEvent,
  Notification,
  Wallet,
  type JobDoc,
  type WalletDoc,
} from '@mintiny/db';
import { createQueue, createRedis, QUEUES, schedulerJobKeys } from '@mintiny/events';
import type { Env } from '@mintiny/config';
import type { Logger } from 'pino';

/** Re-enqueue jobs that are due within this lead window on every sweep. */
const ENQUEUE_LEAD_MS = 120_000;
/** A job older than this without a dispatcher is treated as missed. */
const OFFLINE_GRACE_MS = 5 * 60_000;
const MAX_SWEEP_JOBS = 200;
/** Imported burn-after-mint keys stay for 24 hours after the last run. */
const EPHEMERAL_WALLET_RETENTION_MS = 24 * 60 * 60 * 1000;
const ACTIVE_JOB_STATUSES = [
  'queued',
  'scheduled',
  'warming',
  'waiting',
  'hot',
  'firing',
  'confirming',
];

const FIRE_KEY = (jobId: string) => schedulerJobKeys(jobId).fire;
const PREWARM_KEY = (jobId: string) => schedulerJobKeys(jobId).prewarm;
const HOT_KEY = (jobId: string) => schedulerJobKeys(jobId).hot;

/**
 * Durable scheduler recovery. BullMQ delayed jobs provide precision; this
 * sweeper is the safety net when Redis is flushed or a job's delayed entry is
 * lost. It restores the prewarm/hot/fire phases, skips live claims, and
 * expires jobs the host was asleep for with `HOST_OFFLINE`.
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
    const deleted = await this.cleanupEphemeralWallets(now);
    if (expired > 0 || enqueued > 0 || deleted > 0) {
      this.logger.info({ expired, enqueued, deleted }, 'scheduler sweep complete');
    }
  }

  /**
   * Delete ephemeral burn-after-mint wallets once their retention window has
   * elapsed. A wallet referenced by an active job is skipped, and the deadline
   * is pushed out to 24 hours after the wallet's latest finished job.
   */
  private async cleanupEphemeralWallets(now: Date): Promise<number> {
    const due = await Wallet.find({
      ephemeral: true,
      ephemeralExpiresAt: { $lte: now },
    })
      .sort({ ephemeralExpiresAt: 1 })
      .limit(MAX_SWEEP_JOBS)
      .lean<WalletDoc[]>();

    let deleted = 0;
    for (const wallet of due) {
      const active = await Job.exists({
        walletIds: wallet._id,
        status: { $in: ACTIVE_JOB_STATUSES },
      });
      if (active) continue;

      const latest = await Job.findOne({
        walletIds: wallet._id,
        finishedAt: { $exists: true },
      })
        .sort({ finishedAt: -1 })
        .select('finishedAt')
        .lean<{ finishedAt?: Date }>();
      const deadline = Math.max(
        wallet.ephemeralExpiresAt?.getTime() ?? 0,
        (latest?.finishedAt?.getTime() ?? 0) + EPHEMERAL_WALLET_RETENTION_MS,
      );
      if (deadline > now.getTime()) {
        await Wallet.updateOne(
          { _id: wallet._id, ephemeral: true },
          { $set: { ephemeralExpiresAt: new Date(deadline) } },
        );
        continue;
      }

      const result = await Wallet.deleteOne({
        _id: wallet._id,
        ephemeral: true,
        ephemeralExpiresAt: { $lte: now },
      });
      if (!result.deletedCount) continue;
      deleted += 1;
      this.logger.info({ walletId: wallet._id }, 'deleted expired ephemeral vault wallet');

      await AuditLog.create({
        actorType: 'system',
        actorId: 'scheduler-sweeper',
        action: 'wallet.ephemeral.deleted',
        targetType: 'wallet',
        targetId: wallet._id,
        metadata: {
          userId: wallet.userId,
          custody: wallet.custody,
          ephemeralExpiresAt: wallet.ephemeralExpiresAt?.toISOString(),
        },
      }).catch((error: unknown) => {
        this.logger.warn(
          { walletId: wallet._id, error: error instanceof Error ? error.message : String(error) },
          'Could not write the ephemeral wallet audit event',
        );
      });
    }
    return deleted;
  }

  private async expireMissed(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - OFFLINE_GRACE_MS);
    const candidates = await Job.find({
      status: { $in: ['queued', 'scheduled', 'warming', 'waiting', 'hot'] },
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
      // A watch job is allowed to keep polling for its full window before the
      // host is considered offline.
      if (job.mode === 'open') {
        const watchSec = job.watchWindowSec > 0 ? job.watchWindowSec : 600;
        const deadline = (job.runAt?.getTime() ?? now.getTime()) + watchSec * 1_000;
        if (deadline + OFFLINE_GRACE_MS > now.getTime()) continue;
      }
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
      status: { $in: ['queued', 'scheduled', 'warming', 'waiting', 'hot'] },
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

    const prewarmMs = this.env.SCHEDULE_PREWARM_SEC * 1_000;
    const hotMs = this.env.SCHEDULE_HOT_LEAD_SEC * 1_000;

    let enqueued = 0;
    for (const job of due) {
      if (!job.runAt) continue;
      const runAt = job.runAt.getTime();
      const isPreSend = job.status === 'queued' || job.status === 'scheduled';

      // Restore the prewarm entry when the job has not been prewarmed yet.
      if (isPreSend && !job.prewarmedAt && prewarmMs > 0) {
        const added = await this.add(
          'job.prewarm',
          PREWARM_KEY(job._id),
          job._id,
          Math.max(0, runAt - prewarmMs - Date.now()),
        );
        if (added) enqueued += 1;
      }

      // Restore the hot entry unless the job already entered the hot path or an
      // open job is already inside its watch loop.
      if (job.status !== 'hot' && !(job.mode === 'open' && job.status === 'waiting')) {
        const added = await this.add(
          'job.hot',
          HOT_KEY(job._id),
          job._id,
          Math.max(0, runAt - hotMs - Date.now()),
        );
        if (added) enqueued += 1;
      }

      // The fire entry is always restored so a flushed Redis cannot lose it.
      const added = await this.add(
        'job.schedule',
        FIRE_KEY(job._id),
        job._id,
        Math.max(0, runAt - Date.now()),
      );
      if (added) enqueued += 1;
    }
    return enqueued;
  }

  private async add(name: string, key: string, jobId: string, delayMs: number): Promise<boolean> {
    try {
      await this.queue.add(
        name,
        { jobId },
        {
          jobId: key,
          delay: delayMs,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2_000 },
          removeOnComplete: true,
          removeOnFail: 1_000,
        },
      );
      return true;
    } catch (error) {
      this.logger.warn(
        { jobId, name, error: error instanceof Error ? error.message : String(error) },
        'Could not re-enqueue a scheduled job phase',
      );
      return false;
    }
  }

  async close(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
