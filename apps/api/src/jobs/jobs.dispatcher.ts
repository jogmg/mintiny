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
import type { JobDoc } from '@mintiny/db';
import { AppError, canTransition, isTerminal } from '@mintiny/core';
import { ENV } from '../config/env';
import { MintsService, type MintBatchItem } from '../mints/mints.service';
import type { CreateQuoteInput } from '../mints/mints.schemas';
import { NotificationsService } from '../notifications/notifications.service';
import { claimJob, getJob, refreshJobClaim, releaseJobClaim, transitionJob } from './job-store';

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
 * The standalone worker owns the sweeper that re-enqueues missed jobs.
 */
@Injectable()
export class JobsDispatcher implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('JobsDispatcher');
  private readonly connection: ReturnType<typeof createRedis>;
  private readonly ownerId = randomUUID();
  private worker?: ReturnType<typeof createWorker>;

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
      async (job) => this.dispatch(String((job.data as { jobId?: string }).jobId ?? '')),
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

  async dispatch(jobId: string): Promise<DispatchResult> {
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

    // The atomic claim is the leader lock: a duplicate delayed entry, a sweeper
    // re-enqueue, or a second dispatcher cannot start the same job twice.
    const job = await claimJob(jobId, this.ownerId);
    if (!job) {
      const current = await getJob(jobId);
      if (!current) return { ok: false, skipped: 'not-found' };
      return { ok: true, skipped: isTerminal(current.status) ? 'terminal' : 'claimed' };
    }

    try {
      if (job.status !== 'warming') {
        const warming = await transitionJob(jobId, 'warming', {
          type: 'job.warming',
          message: 'Preparing the scheduled mint',
          patch: { startedAt: new Date() },
        });
        await this.notifications.publishJob(warming, 'warming', 'Preparing the scheduled mint');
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
      for (const walletId of job.walletIds) {
        try {
          const quote = await this.mints.createQuote(job.userId, {
            stageId: job.stageId,
            walletId,
            quantity: job.quantity,
            protection: this.protectionInput(job),
            gasPreset: this.gasInput(job.gasPreset),
          });
          quoteIds.push(quote.quoteId);
        } catch (error) {
          failures.push(this.walletFailure(walletId, error));
        }
      }

      if (quoteIds.length > 0) {
        // Keep the claim alive across a long multi-wallet build phase.
        await refreshJobClaim(jobId, this.ownerId).catch(() => false);
      }
      const results = quoteIds.length ? await this.mints.executeQuotes(job.userId, quoteIds) : [];

      const confirming = await transitionJob(jobId, 'confirming', {
        type: 'job.confirming',
        message: 'Collecting mint results',
        data: { submitted: quoteIds.length, failedBeforeSend: failures.length },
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
    } catch (error) {
      await this.fail(jobId, error);
      return { ok: false, status: 'failed' };
    }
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
    if (preset === 'calm') return 'low';
    if (preset === 'aggressive') return 'fast';
    return preset;
  }

  async onApplicationShutdown(): Promise<void> {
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
