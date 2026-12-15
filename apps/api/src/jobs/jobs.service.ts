import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  Drop,
  Job,
  NftCollection,
  Stage,
  Wallet,
  type JobDoc,
  type JobEventDoc,
  type JobFundingSnapshot,
  type JobStatus,
  type NftCollectionDoc,
  type StageDoc,
  type TargetSnapshot,
  type WalletDoc,
} from '@mintiny/db';
import { AppError, canTransition, isTerminal } from '@mintiny/core';
import {
  createChainClient,
  isChainKey,
  nativeCurrencyFor,
  readNativeBalance,
  type RpcConfig,
} from '@mintiny/chains';
import type { Env } from '@mintiny/config';
import { ENV } from '../config/env';
import { MintsService } from '../mints/mints.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AssessFundingInput, CreateJobInput, ListJobsQuery } from './jobs.schemas';
import { JobsQueue } from './jobs.queue';
import {
  assessWalletFunding,
  summarizeFunding,
  toChainGasPreset,
  type JobFundingView,
} from './jobs.funding';
import {
  appendJobEvent,
  createJobRecord,
  getOwnedJob,
  listJobEvents,
  listOwnedJobs,
  transitionJob,
} from './job-store';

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
  funding?: JobFundingView;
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
    private readonly mints: MintsService,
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
    // A now-mode job is about to build its quote, which checks funding itself;
    // only scheduled and watch jobs need the slower pre-flight assessment.
    const funding =
      input.mode === 'now'
        ? undefined
        : await this.buildFunding(userId, stage, collection, wallets, input);

    if (funding && input.requireFunded && funding.shortWalletIds.length > 0) {
      const first = funding.wallets.find((wallet) => wallet.status === 'short');
      throw new AppError(
        'INSUFFICIENT_FUNDS',
        first ? `${funding.summary}: ${first.message}` : funding.summary,
        { details: { funding } },
      );
    }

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
      ...(funding ? { funding: this.fundingSnapshot(funding) } : {}),
      priority: 0,
      origin: extra.origin ?? 'web',
      ...(extra.retryOf ? { retryOf: extra.retryOf } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });

    let result = job;
    if (funding && funding.shortWalletIds.length > 0) {
      await appendJobEvent(job._id, 'job.funding', 'warn', funding.summary, {
        funding,
      }).catch(() => undefined);
    }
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

    if (result.status === 'scheduled' || result.status === 'queued') {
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

  /** Read-only funding preview; nothing is persisted. */
  async assessFunding(userId: string, input: AssessFundingInput): Promise<JobFundingView> {
    const { stage, collection } = await this.resolveTarget(input.stageId);
    const wallets = await this.resolveWallets(userId, input.walletIds, collection.chain);
    return this.buildFunding(userId, stage, collection, wallets, input);
  }

  /**
   * Compare every selected wallet with the mint cost.
   *
   * The payment leg always comes from the stage price. Gas is added only when a
   * live quote can be built for the stage; otherwise the assessment is limited
   * to the price (and a zero balance is still reported as short, because it can
   * never pay for gas). Reads are best-effort and bounded so a slow RPC cannot
   * stall job creation.
   */
  private async buildFunding(
    userId: string,
    stage: StageDoc,
    collection: NftCollectionDoc,
    wallets: WalletDoc[],
    input: Pick<AssessFundingInput, 'quantity' | 'gasPreset' | 'protection'>,
  ): Promise<JobFundingView> {
    const chain = collection.chain;
    if (!isChainKey(chain)) {
      throw new AppError('UNSUPPORTED_PLATFORM', `Unsupported chain "${chain}"`);
    }

    const currency = nativeCurrencyFor(chain);
    let priceWei = this.quantityPrice(stage, input.quantity);
    let gasWei: bigint | undefined;

    const estimate = await settleWithin(
      this.mints.estimateMintCost(userId, {
        stageId: stage._id,
        walletId: wallets[0]._id,
        quantity: input.quantity,
        gasPreset: toChainGasPreset(input.gasPreset),
        ...(input.protection ? { protection: input.protection } : {}),
      }),
    );
    if (estimate) {
      priceWei = estimate.valueWei;
      gasWei = estimate.gasWei;
    }

    const client = createChainClient(chain, this.env as unknown as RpcConfig, {
      timeoutMs: this.env.RPC_TIMEOUT_MS,
      retryCount: 1,
    });
    const balances =
      (await settleWithin(
        Promise.all(
          wallets.map((wallet) => readNativeBalance(client, wallet.address as `0x${string}`)),
        ),
      )) ?? [];

    const views = wallets.map((wallet, index) =>
      assessWalletFunding({
        walletId: wallet._id,
        address: wallet.address,
        chain,
        priceWei,
        balanceWei: balances[index],
        ...(gasWei !== undefined ? { gasWei } : {}),
      }),
    );

    return {
      checkedAt: new Date().toISOString(),
      chain,
      symbol: currency.symbol,
      decimals: currency.decimals,
      gasKnown: gasWei !== undefined,
      summary: summarizeFunding(views, gasWei !== undefined),
      shortWalletIds: views
        .filter((wallet) => wallet.status === 'short')
        .map((wallet) => wallet.walletId),
      wallets: views,
    };
  }

  private fundingSnapshot(funding: JobFundingView): JobFundingSnapshot {
    return {
      ...funding,
      checkedAt: new Date(funding.checkedAt),
      wallets: funding.wallets.map((wallet) => ({ ...wallet })),
    };
  }

  private quantityPrice(stage: StageDoc, quantity: number): bigint {
    try {
      return BigInt(stage.priceWei || '0') * BigInt(Math.max(1, quantity));
    } catch {
      return 0n;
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
      ...(job.funding
        ? {
            funding: {
              ...job.funding,
              checkedAt: job.funding.checkedAt.toISOString(),
            },
          }
        : {}),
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

/** Funding reads are advisory, so they must not stall scheduling. */
const FUNDING_CHECK_TIMEOUT_MS = 4_000;

/**
 * Resolve with `undefined` when a best-effort task takes too long. Both the
 * cost estimate and the balance reads swallow their own failures, so a timed
 * out task cannot surface as an unhandled rejection.
 */
async function settleWithin<T>(
  task: Promise<T>,
  ms: number = FUNDING_CHECK_TIMEOUT_MS,
): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
