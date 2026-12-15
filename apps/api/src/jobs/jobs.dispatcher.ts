import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createRedis, createWorker, QUEUES } from '@mintiny/events';
import type { Env } from '@mintiny/config';
import type { JobDoc, PrewarmedQuote } from '@mintiny/db';
import { AppError, canTransition, isTerminal } from '@mintiny/core';
import { ENV } from '../config/env';
import { MintsService, type MintBatchItem } from '../mints/mints.service';
import type { CreateQuoteInput } from '../mints/mints.schemas';
import { NotificationsService } from '../notifications/notifications.service';
import { toChainGasPreset } from './jobs.funding';
import {
  appendJobEvent,
  claimJob,
  clearPrewarmedQuotes,
  getJob,
  refreshJobClaim,
  releaseJobClaim,
  setPrewarmedQuotes,
  transitionJob,
} from './job-store';

/** States a dispatcher may still pick up before the mint broadcasts. */
const PRE_SEND_STATUSES: readonly JobDoc['status'][] = [
  'queued',
  'scheduled',
  'warming',
  'waiting',
  'hot',
];

/** Watch mode polls at roughly two requests per second. */
const WATCH_POLL_MS = 500;
/** Backoff for transient failures while watching (rate limits, RPC timeouts). */
const WATCH_BACKOFF_MAX_MS = 30_000;
/** Extend the leader lease while a watch loop holds the job. */
const CLAIM_REFRESH_MS = 60_000;
/** Re-read the job while watching so a cancel stops the loop promptly. */
const WATCH_STATUS_CHECK_MS = 2_000;

interface WalletFailure {
  walletId: string;
  code: string;
  message: string;
}

interface DispatchResult {
  ok: boolean;
  status?: string;
  skipped?: string;
}

/**
 * Interim scheduler dispatcher. Mint execution still lives in the API, so the
 * API consumes the durable `job.schedule` queue and reuses `MintsService`.
 *
 * An `at` job runs through three delayed entries:
 * - `job.prewarm` at T-60s builds quotes and warms the adapter/RPC caches;
 * - `job.hot` at T-2s refreshes quotes and locks the job in;
 * - `job.schedule` at the stage start fires the mint with the prepared quotes.
 *
 * Each phase takes the atomic claim, so duplicate entries and concurrent hosts
 * cannot double-run a phase. The standalone worker owns the sweeper.
 */
@Injectable()
export class JobsDispatcher implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('JobsDispatcher');
  private readonly connection: ReturnType<typeof createRedis>;
  private readonly ownerId = randomUUID();
  private worker?: ReturnType<typeof createWorker>;
  private shuttingDown = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly mints: MintsService,
    private readonly notifications: NotificationsService,
  ) {
    this.connection = createRedis(env.REDIS_URL);
  }

  onModuleInit(): void {
    this.worker = createWorker(
      QUEUES.jobSchedule,
      async (job) => {
        const jobId = String((job.data as { jobId?: string }).jobId ?? '');
        if (job.name === 'job.prewarm') return this.prewarm(jobId);
        if (job.name === 'job.hot') return this.hot(jobId);
        return this.dispatch(jobId);
      },
      this.connection,
      { concurrency: Math.max(1, this.env.MINT_CONCURRENCY) },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.error(
        { jobId: job?.id, error: error instanceof Error ? error.message : String(error) },
        'Scheduler queue job failed',
      );
    });
    this.logger.log('Scheduler dispatcher started');
  }

  /**
   * Prewarm phase: build a quote per wallet ahead of the stage start. Failures
   * are recorded but never fail the job; the fire path retries synchronously.
   */
  async prewarm(jobId: string): Promise<DispatchResult> {
    if (!jobId) return { ok: false, skipped: 'missing-id' };

    const existing = await getJob(jobId);
    if (!existing) return { ok: false, skipped: 'not-found' };
    if (isTerminal(existing.status)) return { ok: true, skipped: 'terminal' };
    if (
      existing.status !== 'queued' &&
      existing.status !== 'scheduled' &&
      existing.status !== 'warming'
    ) {
      return { ok: true, skipped: existing.status };
    }
    if (existing.prewarmedAt) return { ok: true, skipped: 'prewarmed' };

    const job = await claimJob(jobId, this.ownerId);
    if (!job) return { ok: true, skipped: 'claimed' };

    try {
      let current = job;
      if (job.status !== 'warming') {
        current = await transitionJob(jobId, 'warming', {
          type: 'job.warming',
          message: 'Prewarming the scheduled mint',
          patch: { startedAt: new Date() },
        });
        await this.notifications.publishJob(current, 'warming', 'Prewarming the scheduled mint');
      }

      if (!job.stageId) {
        this.logger.warn({ jobId }, 'Skipping prewarm for a job without a mint stage');
        return { ok: true, status: current.status, skipped: 'no-stage' };
      }

      const quotes: PrewarmedQuote[] = [];
      const failures: WalletFailure[] = [];
      for (const walletId of job.walletIds) {
        try {
          const quote = await this.mints.createQuote(job.userId, this.quoteInput(job, walletId), {
            ttlSeconds: this.prewarmTtlSeconds(),
          });
          quotes.push({
            walletId,
            quoteId: quote.quoteId,
            expiresAt: new Date(quote.expiresAt),
          });
        } catch (error) {
          failures.push(this.walletFailure(walletId, error));
        }
      }

      const stored = await setPrewarmedQuotes(jobId, this.ownerId, quotes);
      if (!stored) return { ok: true, skipped: 'claim-lost' };

      const short = failures.filter((failure) => failure.code === 'INSUFFICIENT_FUNDS');
      const message =
        short.length > 0
          ? `${short.length} of ${job.walletIds.length} wallet${job.walletIds.length === 1 ? '' : 's'} cannot cover the mint yet`
          : quotes.length > 0
            ? `Prewarmed ${quotes.length} mint quote${quotes.length === 1 ? '' : 's'}`
            : 'Prewarm finished without a usable quote';
      const data = {
        prepared: quotes.length,
        failed: failures.length,
        ...(short.length > 0 ? { fundingShortfall: short.length } : {}),
        ...(failures.length > 0 ? { walletErrors: failures } : {}),
      };
      await appendJobEvent(
        jobId,
        'job.prewarmed',
        quotes.length > 0 || short.length === 0 ? 'info' : 'warn',
        message,
        data,
      ).catch(() => undefined);
      await this.notifications.publishJob(current, 'warming', message, data);
      if (short.length > 0) {
        // The fire phase is seconds away, so this is the last useful moment to
        // tell the user which wallet is short.
        await this.notifications.publishAlert(current, 'job.funding', message, {
          walletErrors: short,
        });
      }
      return { ok: true, status: 'warming' };
    } catch (error) {
      // Prewarm is best-effort: the fire phase builds quotes itself.
      this.logger.warn(
        { jobId, error: error instanceof Error ? error.message : String(error) },
        'Prewarm failed; the fire path will build quotes',
      );
      return { ok: false, skipped: 'prewarm-error' };
    } finally {
      await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
    }
  }

  /**
   * Hot phase: refresh prewarmed quotes just before the stage start and mark
   * the job `hot`. A failed refresh keeps the earlier quote as a fallback.
   */
  async hot(jobId: string): Promise<DispatchResult> {
    if (!jobId) return { ok: false, skipped: 'missing-id' };

    const existing = await getJob(jobId);
    if (!existing) return { ok: false, skipped: 'not-found' };
    if (isTerminal(existing.status)) return { ok: true, skipped: 'terminal' };
    if (!PRE_SEND_STATUSES.includes(existing.status)) {
      return { ok: true, skipped: existing.status };
    }

    const job = await claimJob(jobId, this.ownerId);
    if (!job) return { ok: true, skipped: 'claimed' };

    try {
      let current = job;
      if (job.status === 'queued' || job.status === 'scheduled') {
        current = await transitionJob(jobId, 'warming', {
          type: 'job.warming',
          message: 'Preparing the scheduled mint',
          patch: { startedAt: new Date() },
        });
        await this.notifications.publishJob(current, 'warming', 'Preparing the scheduled mint');
      }
      if (current.status !== 'hot') {
        current = await transitionJob(jobId, 'hot', {
          type: 'job.hot',
          message: 'Locked in for the stage start',
        });
        await this.notifications.publishJob(current, 'hot', 'Locked in for the stage start');
      }

      if (!job.stageId) {
        this.logger.warn({ jobId }, 'Skipping hot refresh for a job without a mint stage');
        return { ok: true, status: 'hot', skipped: 'no-stage' };
      }

      const stageStart = job.runAt ? job.runAt.getTime() : Date.now();
      const previous = new Map<string, PrewarmedQuote>();
      for (const quote of job.prewarmedQuotes ?? []) previous.set(quote.walletId, quote);

      const quotes: PrewarmedQuote[] = [];
      const failures: WalletFailure[] = [];
      let refreshed = 0;
      for (const walletId of job.walletIds) {
        const cached = previous.get(walletId);
        if (cached && new Date(cached.expiresAt).getTime() > stageStart + 5_000) {
          quotes.push(cached);
          continue;
        }
        try {
          const quote = await this.mints.createQuote(job.userId, this.quoteInput(job, walletId), {
            ttlSeconds: this.hotTtlSeconds(stageStart),
          });
          quotes.push({
            walletId,
            quoteId: quote.quoteId,
            expiresAt: new Date(quote.expiresAt),
          });
          refreshed += 1;
        } catch (error) {
          failures.push(this.walletFailure(walletId, error));
          if (cached) quotes.push(cached);
        }
      }

      const stored = await setPrewarmedQuotes(jobId, this.ownerId, quotes);
      if (!stored) return { ok: true, skipped: 'claim-lost' };

      const message =
        refreshed > 0
          ? `Refreshed ${refreshed} quote${refreshed === 1 ? '' : 's'} for the stage start`
          : 'Quotes locked in for the stage start';
      const data = {
        refreshed,
        prepared: quotes.length,
        failed: failures.length,
        ...(failures.length > 0 ? { walletErrors: failures } : {}),
      };
      await appendJobEvent(
        jobId,
        'job.hot',
        quotes.length > 0 || failures.length === 0 ? 'info' : 'warn',
        message,
        data,
      ).catch(() => undefined);
      await this.notifications.publishJob(current, 'hot', message, data);
      return { ok: true, status: 'hot' };
    } catch (error) {
      // Hot is best-effort: the fire phase refreshes anything still missing.
      this.logger.warn(
        { jobId, error: error instanceof Error ? error.message : String(error) },
        'Hot phase failed; the fire path will refresh quotes',
      );
      return { ok: false, skipped: 'hot-error' };
    } finally {
      await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
    }
  }

  /** Fire phase: execute the mint at the stage start using prewarmed quotes. */
  async dispatch(jobId: string): Promise<DispatchResult> {
    if (!jobId) return { ok: false, skipped: 'missing-id' };

    const existing = await getJob(jobId);
    if (!existing) return { ok: false, skipped: 'not-found' };
    if (isTerminal(existing.status)) return { ok: true, skipped: 'terminal' };
    if (!PRE_SEND_STATUSES.includes(existing.status)) {
      return { ok: true, skipped: existing.status };
    }

    // The atomic claim is the leader lock: a duplicate delayed entry, a sweeper
    // re-enqueue, or a second dispatcher cannot start the same job twice.
    const job = await claimJob(jobId, this.ownerId);
    if (!job) {
      const current = await getJob(jobId);
      if (!current) return { ok: false, skipped: 'not-found' };
      return { ok: true, skipped: isTerminal(current.status) ? 'terminal' : 'claimed' };
    }

    if (job.mode === 'open') {
      try {
        return await this.watchOpen(job);
      } catch (error) {
        await this.fail(jobId, error);
        return { ok: false, status: 'failed' };
      }
    }

    try {
      let current = job;
      if (job.status === 'queued' || job.status === 'scheduled') {
        current = await transitionJob(jobId, 'warming', {
          type: 'job.warming',
          message: 'Preparing the scheduled mint',
          patch: { startedAt: new Date() },
        });
        await this.notifications.publishJob(current, 'warming', 'Preparing the scheduled mint');
      }
      if (job.mode === 'at' && current.status !== 'hot') {
        current = await transitionJob(jobId, 'hot', {
          type: 'job.hot',
          message: 'Locked in for the stage start',
        });
        await this.notifications.publishJob(current, 'hot', 'Locked in for the stage start');
      }

      const firing = await transitionJob(jobId, 'firing', {
        type: 'job.firing',
        message: 'Building and broadcasting the mint',
      });
      await this.notifications.publishJob(firing, 'firing', 'Building and broadcasting the mint');

      if (!job.stageId) {
        throw new AppError('CONFLICT', 'The job has no mint stage');
      }

      const failures: WalletFailure[] = [];
      const quoteIds: string[] = [];
      const prewarmed = new Map<string, PrewarmedQuote>();
      for (const quote of job.prewarmedQuotes ?? []) prewarmed.set(quote.walletId, quote);
      const now = Date.now();
      let reused = 0;
      for (const walletId of job.walletIds) {
        const cached = prewarmed.get(walletId);
        if (cached && new Date(cached.expiresAt).getTime() > now + 2_000) {
          quoteIds.push(cached.quoteId);
          reused += 1;
          continue;
        }
        try {
          const quote = await this.mints.createQuote(job.userId, this.quoteInput(job, walletId));
          quoteIds.push(quote.quoteId);
        } catch (error) {
          failures.push(this.walletFailure(walletId, error));
        }
      }
      if (prewarmed.size > 0) {
        await clearPrewarmedQuotes(jobId).catch(() => undefined);
      }

      if (quoteIds.length > 0) {
        // Keep the claim alive across a long multi-wallet build phase.
        await refreshJobClaim(jobId, this.ownerId).catch(() => false);
      }
      const results = quoteIds.length ? await this.mints.executeQuotes(job.userId, quoteIds) : [];
      return this.complete(job, results, failures, reused);
    } catch (error) {
      await this.fail(jobId, error);
      return { ok: false, status: 'failed' };
    }
  }

  /** Record the batch results and move the job to its terminal status. */
  private async complete(
    job: JobDoc,
    results: MintBatchItem[],
    failures: WalletFailure[],
    reused: number,
  ): Promise<DispatchResult> {
    const jobId = job._id;
    const confirming = await transitionJob(jobId, 'confirming', {
      type: 'job.confirming',
      message: 'Collecting mint results',
      data: {
        submitted: results.length,
        prewarmed: reused,
        failedBeforeSend: failures.length,
      },
    });
    await this.notifications.publishJob(confirming, 'confirming', 'Collecting mint results');

    const successes = results.filter(isSuccessful).length;
    const total = job.walletIds.length;
    const data = {
      successes,
      failures: failures.length + results.filter(isFailed).length,
      results: results.map(summarizeResult),
      ...(failures.length > 0 ? { walletErrors: failures } : {}),
    };

    if (successes === total) {
      const succeeded = await transitionJob(jobId, 'succeeded', {
        type: 'job.succeeded',
        message: 'All wallets minted',
        data,
      });
      await this.notifications.publishJob(succeeded, 'succeeded', 'All wallets minted', data);
      await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
      return { ok: true, status: 'succeeded' };
    }

    if (successes > 0) {
      const partial = await transitionJob(jobId, 'partial', {
        type: 'job.partial',
        level: 'warn',
        message: 'Some wallets minted',
        data,
        patch: { errorCode: 'PARTIAL_MINT', errorMessage: 'Some wallets failed to mint' },
      });
      await this.notifications.publishJob(partial, 'partial', 'Some wallets minted', data);
      await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
      return { ok: true, status: 'partial' };
    }

    const firstFailure =
      failures[0] ??
      results
        .map(firstError)
        .find((value): value is { code: string; message: string } => Boolean(value));
    const failed = await transitionJob(jobId, 'failed', {
      type: 'job.failed',
      level: 'error',
      message: firstFailure?.message ?? 'No wallet minted',
      data,
      patch: {
        errorCode: firstFailure?.code ?? 'MINT_FAILED',
        errorMessage: firstFailure?.message ?? 'No wallet minted',
      },
    });
    await this.notifications.publishJob(
      failed,
      'failed',
      firstFailure?.message ?? 'No wallet minted',
      data,
    );
    await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
    return { ok: true, status: 'failed' };
  }

  /**
   * Open mode (`watch`): poll until the stage accepts a mint quote, then fire.
   * The dispatcher holds the claim for the whole window, refreshing the lease
   * and stopping promptly if the job is cancelled or the claim is lost.
   */
  private async watchOpen(job: JobDoc): Promise<DispatchResult> {
    const jobId = job._id;
    const deadline = this.watchDeadline(job);
    let lastRefresh = Date.now();
    let lastStatusCheck = Date.now();

    try {
      let current = job;
      if (job.status === 'queued' || job.status === 'scheduled') {
        current = await transitionJob(jobId, 'warming', {
          type: 'job.warming',
          message: 'Preparing the watch job',
          patch: { startedAt: new Date() },
        });
        await this.notifications.publishJob(current, 'warming', 'Preparing the watch job');
      }
      if (current.status === 'warming') {
        const data = { deadline: new Date(deadline).toISOString() };
        current = await transitionJob(jobId, 'waiting', {
          type: 'job.watch',
          message: 'Watching for the stage to open',
          data,
        });
        await this.notifications.publishJob(
          current,
          'waiting',
          'Watching for the stage to open',
          data,
        );
      }

      if (!job.stageId) {
        throw new AppError('CONFLICT', 'The job has no mint stage');
      }
      const probeWallet = job.walletIds[0];
      if (!probeWallet) {
        throw new AppError('CONFLICT', 'The job has no wallet to mint with');
      }

      const prewarmed = this.prewarmedMap(job);
      const cachedProbe = this.usableQuote(prewarmed.get(probeWallet));
      let probe: { quoteId: string } | undefined = cachedProbe;
      let attempt = 0;
      let lastError: AppError | undefined;

      while (!probe) {
        const now = Date.now();
        if (this.shuttingDown) {
          return { ok: true, skipped: 'shutdown' };
        }
        if (now >= deadline) {
          await this.failWatch(
            job,
            deadline,
            'DEADLINE_EXCEEDED',
            this.deadlineMessage(lastError),
            {
              ...(lastError ? { lastErrorCode: lastError.code } : {}),
            },
          );
          return { ok: true, status: 'failed', skipped: 'deadline' };
        }
        if (now - lastRefresh >= CLAIM_REFRESH_MS) {
          if (!(await refreshJobClaim(jobId, this.ownerId).catch(() => false))) {
            return { ok: true, skipped: 'claim-lost' };
          }
          lastRefresh = now;
        }
        if (now - lastStatusCheck >= WATCH_STATUS_CHECK_MS) {
          const latest = await getJob(jobId);
          if (!latest || isTerminal(latest.status)) {
            return { ok: true, skipped: latest?.status ?? 'not-found' };
          }
          lastStatusCheck = now;
        }

        try {
          probe = await this.mints.createQuote(job.userId, this.quoteInput(job, probeWallet));
        } catch (error) {
          const safe = this.asWatchError(error);
          if (!this.watchRetryable(safe)) {
            await this.failWatch(job, deadline, safe.code, safe.message);
            return { ok: true, status: 'failed' };
          }
          lastError = safe;
          attempt += 1;
          await this.sleep(this.watchDelay(safe, attempt, deadline));
        }
      }

      const firing = await transitionJob(jobId, 'firing', {
        type: 'job.firing',
        message: 'The stage is open; broadcasting the mint',
        data: { probeWalletId: probeWallet },
      });
      await this.notifications.publishJob(
        firing,
        'firing',
        'The stage is open; broadcasting the mint',
      );

      const failures: WalletFailure[] = [];
      const quoteIds: string[] = [probe.quoteId];
      let reused = cachedProbe ? 1 : 0;
      for (const walletId of job.walletIds.slice(1)) {
        const cached = this.usableQuote(prewarmed.get(walletId));
        if (cached) {
          quoteIds.push(cached.quoteId);
          reused += 1;
          continue;
        }
        try {
          const quote = await this.mints.createQuote(job.userId, this.quoteInput(job, walletId));
          quoteIds.push(quote.quoteId);
        } catch (error) {
          failures.push(this.walletFailure(walletId, error));
        }
      }
      if (prewarmed.size > 0) {
        await clearPrewarmedQuotes(jobId).catch(() => undefined);
      }

      await refreshJobClaim(jobId, this.ownerId).catch(() => false);
      const results = await this.mints.executeQuotes(job.userId, quoteIds);
      return this.complete(job, results, failures, reused);
    } finally {
      await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
    }
  }

  /** Watch windows run from the stage open (or creation when unknown). */
  private watchDeadline(job: JobDoc): number {
    const start = job.runAt ? job.runAt.getTime() : Date.now();
    const windowSec = job.watchWindowSec > 0 ? job.watchWindowSec : 600;
    return start + windowSec * 1_000;
  }

  private prewarmedMap(job: JobDoc): Map<string, PrewarmedQuote> {
    const map = new Map<string, PrewarmedQuote>();
    for (const quote of job.prewarmedQuotes ?? []) map.set(quote.walletId, quote);
    return map;
  }

  private usableQuote(
    quote: PrewarmedQuote | undefined,
    now = Date.now(),
  ): PrewarmedQuote | undefined {
    if (!quote) return undefined;
    return new Date(quote.expiresAt).getTime() > now + 2_000 ? quote : undefined;
  }

  private asWatchError(error: unknown): AppError {
    if (error instanceof AppError) return error;
    return new AppError(
      'INTERNAL_ERROR',
      error instanceof Error ? error.message : 'The watch attempt failed',
      { cause: error },
    );
  }

  /** A closed-style revert keeps polling; fatal errors stop the job. */
  private watchRetryable(error: AppError): boolean {
    if (error.code === 'STAGE_NOT_OPEN' || error.code === 'SIMULATION_REVERTED') return true;
    return error.retryable;
  }

  private watchDelay(error: AppError, attempt: number, deadline: number): number {
    const remaining = Math.max(0, deadline - Date.now());
    if (error.code === 'STAGE_NOT_OPEN' || error.code === 'SIMULATION_REVERTED') {
      return Math.min(remaining, WATCH_POLL_MS + Math.floor(Math.random() * 100));
    }
    const backoff = Math.min(WATCH_BACKOFF_MAX_MS, 1_000 * 2 ** Math.min(attempt - 1, 5));
    return Math.min(remaining, backoff + Math.floor(Math.random() * 250));
  }

  private deadlineMessage(error: AppError | undefined): string {
    const base = 'The watch window ended without a successful mint';
    return error ? `${base}. Last error: ${error.message}` : base;
  }

  private async failWatch(
    job: JobDoc,
    deadline: number,
    code: string,
    message: string,
    data: Record<string, unknown> = {},
  ): Promise<void> {
    const failed = await transitionJob(job._id, 'failed', {
      type: 'job.failed',
      level: 'error',
      message,
      data: { deadline: new Date(deadline).toISOString(), ...data },
      patch: { errorCode: code, errorMessage: message },
    });
    await this.notifications.publishJob(failed, 'failed', message);
  }

  /** Test seam: watch mode backs off between attempts. */
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async fail(jobId: string, error: unknown): Promise<void> {
    const current = await getJob(jobId);
    if (!current || isTerminal(current.status) || !canTransition(current.status, 'failed')) {
      return;
    }
    if (current.claimedBy && current.claimedBy !== this.ownerId) {
      this.logger.warn({ jobId }, 'Skipping failure for a job claimed by another dispatcher');
      return;
    }
    const safe =
      error instanceof AppError
        ? error
        : new AppError('INTERNAL_ERROR', 'Scheduled mint failed before it could broadcast', {
            cause: error,
          });
    this.logger.error({ jobId, code: safe.code, error: safe.message }, 'Scheduled mint failed');
    const failed = await transitionJob(jobId, 'failed', {
      type: 'job.failed',
      level: 'error',
      message: safe.message,
      patch: { errorCode: safe.code, errorMessage: safe.message },
    });
    await this.notifications.publishJob(failed, 'failed', safe.message);
    await releaseJobClaim(jobId, this.ownerId).catch(() => undefined);
  }

  /** Prewarmed quotes must outlive the prewarm lead and the stage start. */
  private prewarmTtlSeconds(): number {
    return Math.max(60, this.env.SCHEDULE_PREWARM_SEC + 30);
  }

  /** Hot quotes only need to survive from T-2s through execution. */
  private hotTtlSeconds(stageStart: number): number {
    const untilStart = Math.max(0, stageStart - Date.now()) / 1_000;
    return Math.ceil(untilStart) + 30;
  }

  private quoteInput(job: JobDoc, walletId: string): CreateQuoteInput {
    return {
      stageId: job.stageId!,
      walletId,
      quantity: job.quantity,
      protection: this.protectionInput(job),
      gasPreset: this.gasInput(job.gasPreset),
    };
  }

  private walletFailure(walletId: string, error: unknown): WalletFailure {
    return {
      walletId,
      code: error instanceof AppError ? error.code : 'MINT_QUOTE_FAILED',
      message:
        error instanceof AppError ? error.message : 'Could not prepare the mint for this wallet',
    };
  }

  private protectionInput(job: JobDoc): CreateQuoteInput['protection'] {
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

  private gasInput(preset: JobDoc['gasPreset']): CreateQuoteInput['gasPreset'] {
    return toChainGasPreset(preset);
  }

  async onApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.worker?.close().catch(() => undefined);
    this.connection.disconnect();
  }
}

function isSuccessful(item: MintBatchItem): boolean {
  return (
    'execution' in item &&
    (item.execution.status === 'confirmed' || item.execution.status === 'sent')
  );
}

function isFailed(item: MintBatchItem): boolean {
  if ('error' in item) return true;
  return item.execution.status === 'failed' || item.execution.status === 'reverted';
}

function firstError(item: MintBatchItem): { code: string; message: string } | undefined {
  if ('error' in item) return item.error;
  if (item.execution.status === 'failed' || item.execution.status === 'reverted') {
    return {
      code: item.execution.errorCode ?? 'MINT_EXECUTION_FAILED',
      message: item.execution.errorMessage ?? 'Mint execution failed',
    };
  }
  return undefined;
}

function summarizeResult(item: MintBatchItem): unknown {
  if ('error' in item) {
    return { quoteId: item.quoteId, status: 'error', code: item.error.code };
  }
  return {
    quoteId: item.quoteId,
    executionId: item.execution.executionId,
    status: item.execution.status,
    ...(item.execution.txHash ? { txHash: item.execution.txHash } : {}),
  };
}
