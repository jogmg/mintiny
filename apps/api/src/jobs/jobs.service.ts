import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  Drop,
  Job,
  NftCollection,
  Stage,
  User,
  Wallet,
  type JobDoc,
  type JobEventDoc,
  type JobStatus,
  type TargetSnapshot,
  type WalletDoc,
} from '@mintiny/db';
import { AppError, canTransition, isTerminal } from '@mintiny/core';
import type { Env } from '@mintiny/config';
import { ENV } from '../config/env';
import { NotificationsService } from '../notifications/notifications.service';
import type { CreateJobInput, ListJobsQuery } from './jobs.schemas';
import { JobsQueue } from './jobs.queue';
import {
  createJobRecord,
  getOwnedJob,
  listJobEvents,
  listOwnedJobs,
  transitionJob,
} from './job-store';

const ACTIVE_JOB_STATUSES: JobStatus[] = [
  'queued',
  'scheduled',
  'warming',
  'waiting',
  'hot',
  'firing',
  'confirming',
];

export interface JobEventView {
  seq: number;
  type: string;
  level: JobEventDoc['level'];
  message?: string;
  data?: unknown;
  createdAt: string;
}

export interface JobView {
  id: string;
  status: JobStatus;
  mode: JobDoc['mode'];
  runAt?: string;
  watchWindowSec: number;
  quantity: number;
  walletIds: string[];
  dropId: string;
  stageId?: string;
  target?: TargetSnapshot;
  protection: { mode: JobDoc['protectionMode']; maxPriceWei?: string; maxTotalWei?: string };
  gasPreset: JobDoc['gasPreset'];
  attempts: number;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  events?: JobEventView[];
}

interface CreateJobExtra {
  retryOf?: string;
  origin?: JobDoc['origin'];
}

@Injectable()
export class JobsService {
  private readonly logger = new Logger('JobsService');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly queue: JobsQueue,
    private readonly notifications: NotificationsService,
  ) {}

  async createJob(
    userId: string,
    input: CreateJobInput,
    extra: CreateJobExtra = {},
  ): Promise<JobView> {
    const idempotencyKey = input.idempotencyKey ? `${userId}:${input.idempotencyKey}` : undefined;
    if (idempotencyKey) {
      const existing = await Job.findOne({ userId, idempotencyKey }).lean<JobDoc>();
      if (existing) return this.view(existing);
    }

    const { stage, drop, collection } = await this.resolveTarget(input.stageId);
    const runAt = this.resolveRunAt(input, stage);
    const wallets = await this.resolveWallets(userId, input.walletIds, collection.chain);
    await this.enforceActiveJobLimit(userId);

    const protection =
      input.protection?.mode === 'max-unit'
        ? { mode: 'max-unit' as const, maxPriceWei: input.protection.maxUnitWei }
        : input.protection?.mode === 'max-total'
          ? { mode: 'max-total' as const, maxTotalWei: input.protection.maxTotalWei }
          : { mode: (input.protection?.mode ?? 'auto') as JobDoc['protectionMode'] };

    const targetSnapshot: TargetSnapshot = {
      ...(collection.name ? { name: collection.name } : {}),
      ...(collection.image ? { image: collection.image } : {}),
      chain: collection.chain,
      contract: collection.contract,
      ...(collection.slug ? { slug: collection.slug } : {}),
      stageLabel: stage.label,
    };

    const job = await createJobRecord({
      userId,
      walletIds: wallets.map((wallet) => wallet._id),
      dropId: drop._id,
      stageId: stage._id,
      targetSnapshot,
      mode: input.mode,
      runAt,
      watchWindowSec: input.watchWindowSec ?? this.env.WATCH_WINDOW_SEC,
      quantity: input.quantity,
      ...(protection.maxPriceWei ? { maxPriceWei: protection.maxPriceWei } : {}),
      ...(protection.maxTotalWei ? { maxTotalWei: protection.maxTotalWei } : {}),
      protectionMode: protection.mode,
      gasPreset: input.gasPreset,
      priority: 0,
      origin: extra.origin ?? 'web',
      ...(extra.retryOf ? { retryOf: extra.retryOf } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });

    let result = job;
    try {
      await this.queue.enqueue(job._id, runAt);
      result = await transitionJob(job._id, 'scheduled', {
        type: 'job.scheduled',
        message: 'Job queued for its target time',
        data: { runAt: runAt.toISOString() },
      });
    } catch (error) {
      // The job is persisted in `queued`; the worker sweeper re-enqueues it.
      this.logger.warn(
        { jobId: job._id, error: error instanceof Error ? error.message : String(error) },
        'Could not enqueue the scheduled job; leaving it for the sweeper',
      );
    }

    if (result.status === 'scheduled') {
      await this.enqueueLeadPhases(job._id, runAt);
    }

    await this.notifications.publishJob(
      result,
      result.status,
      result.status === 'scheduled'
        ? 'Job queued for its target time'
        : 'Job created; waiting for the scheduler',
      { runAt: runAt.toISOString() },
    );
    return this.view(result);
  }

  async listJobs(userId: string, query: ListJobsQuery): Promise<JobView[]> {
    const jobs = await listOwnedJobs(userId, {
      ...(query.status ? { status: query.status } : {}),
      limit: query.limit,
    });
    return jobs.map((job) => this.view(job));
  }

  async getJob(userId: string, jobId: string): Promise<JobView> {
    const job = await getOwnedJob(userId, jobId);
    const events = await listJobEvents(job._id);
    return this.view(job, events);
  }

  async cancelJob(userId: string, jobId: string): Promise<JobView> {
    const job = await getOwnedJob(userId, jobId);
    if (isTerminal(job.status)) {
      throw new AppError('CONFLICT', 'The job has already finished');
    }
    if (!canTransition(job.status, 'cancelled')) {
      throw new AppError('CONFLICT', `A job in ${job.status} cannot be cancelled`);
    }

    await this.queue.remove(job._id);
    const cancelled = await transitionJob(job._id, 'cancelled', {
      type: 'job.cancelled',
      message: 'Cancelled by the user',
    });
    await this.notifications.publishJob(cancelled, 'cancelled', 'Cancelled by the user');
    return this.view(cancelled);
  }

  async retryJob(userId: string, jobId: string): Promise<JobView> {
    const job = await getOwnedJob(userId, jobId);
    if (job.status !== 'failed' && job.status !== 'partial' && job.status !== 'expired') {
      throw new AppError('CONFLICT', 'Only failed, partial, or expired jobs can be retried');
    }
    if (!job.stageId) {
      throw new AppError('CONFLICT', 'This job has no mint stage to retry');
    }

    return this.createJob(
      userId,
      {
        mode: 'now',
        stageId: job.stageId,
        walletIds: job.walletIds,
        quantity: job.quantity,
        protection: this.protectionInput(job),
        gasPreset: job.gasPreset,
        ...(job.idempotencyKey ? { idempotencyKey: `${job._id}:retry` } : {}),
      },
      { retryOf: job._id, origin: job.origin },
    );
  }

  /**
   * Schedule the best-effort lead phases. The fire entry is the durable one;
   * if prewarm or hot cannot be queued (for example Redis hiccups), the fire
   * path still builds quotes synchronously.
   */
  private async enqueueLeadPhases(jobId: string, runAt: Date): Promise<void> {
    const now = Date.now();
    const prewarmAt = new Date(runAt.getTime() - this.env.SCHEDULE_PREWARM_SEC * 1_000);
    const hotAt = new Date(runAt.getTime() - this.env.SCHEDULE_HOT_LEAD_SEC * 1_000);

    if (prewarmAt.getTime() > now) {
      await this.queue.enqueuePrewarm(jobId, prewarmAt).catch((error: unknown) => {
        this.logger.warn(
          { jobId, error: error instanceof Error ? error.message : String(error) },
          'Could not enqueue the prewarm phase; the fire path will build quotes',
        );
      });
    }
    if (hotAt.getTime() > now) {
      await this.queue.enqueueHot(jobId, hotAt).catch((error: unknown) => {
        this.logger.warn(
          { jobId, error: error instanceof Error ? error.message : String(error) },
          'Could not enqueue the hot phase; the fire path will refresh quotes',
        );
      });
    }
  }

  private resolveRunAt(input: CreateJobInput, stage: { startTime?: Date }): Date {
    const now = Date.now();
    if (input.mode === 'now') return new Date(now);

    if (input.mode === 'open') {
      // Watch jobs start at the known stage open. When the stage has no start
      // time or is already open, the dispatcher polls immediately and the watch
      // window runs from now.
      const start = stage.startTime?.getTime();
      if (start && start > now + 2_000) {
        this.assertWithinHorizon(start, now);
        return new Date(start);
      }
      return new Date(now);
    }

    const runAt = new Date(input.runAt as string);
    if (Number.isNaN(runAt.getTime())) {
      throw AppError.validation('runAt is not a valid date');
    }
    if (runAt.getTime() < now - 2_000) {
      throw AppError.validation('A scheduled job cannot be created in the past');
    }
    this.assertWithinHorizon(runAt.getTime(), now);
    return runAt;
  }

  private assertWithinHorizon(timestamp: number, now: number): void {
    const horizon = now + this.env.SCHEDULE_HORIZON_DAYS * 24 * 60 * 60 * 1_000;
    if (timestamp > horizon) {
      throw AppError.validation(
        `A scheduled job must be within ${this.env.SCHEDULE_HORIZON_DAYS} days`,
      );
    }
  }

  private async resolveTarget(stageId: string) {
    const stage = await Stage.findById(stageId);
    if (!stage) throw new AppError('NOT_FOUND', 'Mint stage not found');
    const drop = await Drop.findById(stage.dropId);
    if (!drop) throw new AppError('NOT_FOUND', 'Mint drop not found');
    const collection = await NftCollection.findById(drop.collectionId);
    if (!collection) throw new AppError('NOT_FOUND', 'Mint collection not found');
    return { stage, drop, collection };
  }

  private async resolveWallets(
    userId: string,
    walletIds: string[],
    chain: string,
  ): Promise<WalletDoc[]> {
    const wallets = await Wallet.find({ _id: { $in: walletIds }, userId }).lean<WalletDoc[]>();
    if (wallets.length !== walletIds.length) {
      throw new AppError('NOT_FOUND', 'One or more wallets were not found');
    }

    for (const wallet of wallets) {
      if (wallet.custody !== 'generated' && wallet.custody !== 'imported') {
        throw new AppError(
          'UNSUPPORTED_PLATFORM',
          'Scheduled jobs require vault-custodied wallets; external wallets must mint manually',
        );
      }
      if (wallet.chainScope.length > 0 && !wallet.chainScope.includes(chain)) {
        throw new AppError('FORBIDDEN', `Wallet "${wallet._id}" is not enabled for ${chain}`);
      }
    }
    return wallets;
  }

  private async enforceActiveJobLimit(userId: string): Promise<void> {
    const user = await User.findById(userId).lean();
    if (!user) throw new AppError('NOT_FOUND', 'User not found');
    if (user.plan !== 'free') return;

    const active = await Job.countDocuments({
      userId,
      status: { $in: ACTIVE_JOB_STATUSES },
    });
    if (active >= this.env.MAX_ACTIVE_JOBS_FREE) {
      throw new AppError(
        'RATE_LIMITED',
        `The free plan allows ${this.env.MAX_ACTIVE_JOBS_FREE} active jobs at a time`,
      );
    }
  }

  private protectionInput(job: JobDoc): CreateJobInput['protection'] {
    switch (job.protectionMode) {
      case 'max-unit':
        return job.maxPriceWei
          ? { mode: 'max-unit', maxUnitWei: job.maxPriceWei }
          : { mode: 'auto' };
      case 'max-total':
        return job.maxTotalWei
          ? { mode: 'max-total', maxTotalWei: job.maxTotalWei }
          : { mode: 'auto' };
      case 'free':
        return { mode: 'free' };
      case 'off':
        return { mode: 'off' };
      default:
        return { mode: 'auto' };
    }
  }

  private view(job: JobDoc, events?: JobEventDoc[]): JobView {
    return {
      id: job._id,
      status: job.status,
      mode: job.mode,
      ...(job.runAt ? { runAt: job.runAt.toISOString() } : {}),
      watchWindowSec: job.watchWindowSec,
      quantity: job.quantity,
      walletIds: job.walletIds,
      dropId: job.dropId,
      ...(job.stageId ? { stageId: job.stageId } : {}),
      ...(job.targetSnapshot ? { target: job.targetSnapshot } : {}),
      protection: {
        mode: job.protectionMode,
        ...(job.maxPriceWei ? { maxPriceWei: job.maxPriceWei } : {}),
        ...(job.maxTotalWei ? { maxTotalWei: job.maxTotalWei } : {}),
      },
      gasPreset: job.gasPreset,
      attempts: job.attempts,
      ...(job.errorCode ? { errorCode: job.errorCode } : {}),
      ...(job.errorMessage ? { errorMessage: job.errorMessage } : {}),
      createdAt: job.createdAt.toISOString(),
      ...(job.startedAt ? { startedAt: job.startedAt.toISOString() } : {}),
      ...(job.finishedAt ? { finishedAt: job.finishedAt.toISOString() } : {}),
      ...(events
        ? {
            events: events.map((event) => ({
              seq: event.seq,
              type: event.type,
              level: event.level,
              ...(event.message ? { message: event.message } : {}),
              ...(event.data !== undefined ? { data: event.data } : {}),
              createdAt: event.createdAt.toISOString(),
            })),
          }
        : {}),
    };
  }
}
