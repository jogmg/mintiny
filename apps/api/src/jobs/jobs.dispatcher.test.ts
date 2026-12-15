import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@mintiny/core';

const store = vi.hoisted(() => ({
  appendJobEvent: vi.fn().mockResolvedValue(undefined),
  getJob: vi.fn(),
  claimJob: vi.fn(),
  refreshJobClaim: vi.fn(),
  releaseJobClaim: vi.fn(),
  setPrewarmedQuotes: vi.fn(),
  clearPrewarmedQuotes: vi.fn(),
  transitionJob: vi.fn(),
}));

const events = vi.hoisted(() => ({
  createRedis: vi.fn(() => ({ disconnect: vi.fn() })),
  createWorker: vi.fn(() => ({ on: vi.fn(), close: vi.fn() })),
  QUEUES: { jobSchedule: 'job.schedule' },
}));

const mints = vi.hoisted(() => ({ createQuote: vi.fn(), executeQuotes: vi.fn() }));
const notifications = vi.hoisted(() => ({ publishJob: vi.fn(), publishAlert: vi.fn() }));

vi.mock('./job-store', () => store);
vi.mock('@mintiny/events', () => events);
vi.mock('../mints/mints.service', () => ({ MintsService: class {} }));
vi.mock('../notifications/notifications.service', () => ({ NotificationsService: class {} }));

import { JobsDispatcher } from './jobs.dispatcher';

function job(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'job_1',
    userId: 'user_1',
    walletIds: ['wallet_1'],
    dropId: 'drop_1',
    stageId: 'stage_1',
    mode: 'at',
    status: 'scheduled',
    runAt: new Date(),
    watchWindowSec: 600,
    quantity: 1,
    protectionMode: 'auto',
    gasPreset: 'standard',
    priority: 0,
    attempts: 0,
    eventSeq: 0,
    origin: 'web',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setup(jobOverrides: Record<string, unknown> = {}) {
  const dispatcher = new JobsDispatcher(
    {
      REDIS_URL: 'redis://localhost:6379',
      MINT_CONCURRENCY: 1,
      SCHEDULE_PREWARM_SEC: 60,
      SCHEDULE_HOT_LEAD_SEC: 2,
    } as never,
    mints as never,
    notifications as never,
  );
  store.getJob.mockResolvedValue(job(jobOverrides));
  store.claimJob.mockImplementation(async () => job(jobOverrides));
  store.refreshJobClaim.mockResolvedValue(true);
  store.releaseJobClaim.mockResolvedValue(undefined);
  store.setPrewarmedQuotes.mockResolvedValue(true);
  store.clearPrewarmedQuotes.mockResolvedValue(undefined);
  const transitions: string[] = [];
  store.transitionJob.mockImplementation(async (_id: string, to: string) => {
    transitions.push(to);
    return job({ ...jobOverrides, status: to });
  });
  return { dispatcher, transitions };
}

function allowWatchLoop(dispatcher: JobsDispatcher) {
  vi.spyOn(
    dispatcher as unknown as { sleep: (ms: number) => Promise<void> },
    'sleep',
  ).mockResolvedValue();
}

describe('JobsDispatcher', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    store.appendJobEvent.mockResolvedValue(undefined);
    events.createRedis.mockReturnValue({ disconnect: vi.fn() } as never);
    events.createWorker.mockReturnValue({ on: vi.fn(), close: vi.fn() } as never);
  });

  it('skips a missing job id without touching the store', async () => {
    const { dispatcher } = setup();

    const result = await dispatcher.dispatch('');

    expect(result).toEqual({ ok: false, skipped: 'missing-id' });
    expect(store.getJob).not.toHaveBeenCalled();
  });

  it('skips an unknown job', async () => {
    const { dispatcher } = setup();
    store.getJob.mockResolvedValue(null);

    expect(await dispatcher.dispatch('job_1')).toEqual({ ok: false, skipped: 'not-found' });
  });

  it('skips a terminal job', async () => {
    const { dispatcher } = setup({ status: 'succeeded' });

    expect(await dispatcher.dispatch('job_1')).toEqual({ ok: true, skipped: 'terminal' });
    expect(store.transitionJob).not.toHaveBeenCalled();
  });

  it('skips a job already beyond the pre-send states', async () => {
    const { dispatcher } = setup({ status: 'confirming' });

    expect(await dispatcher.dispatch('job_1')).toEqual({ ok: true, skipped: 'confirming' });
  });

  it('skips a job another dispatcher currently owns', async () => {
    const { dispatcher, transitions } = setup();
    store.claimJob.mockResolvedValue(null);
    store.getJob.mockResolvedValue(job({ status: 'scheduled', claimedBy: 'dispatcher_2' }));

    expect(await dispatcher.dispatch('job_1')).toEqual({ ok: true, skipped: 'claimed' });
    expect(transitions).toEqual([]);
    expect(mints.createQuote).not.toHaveBeenCalled();
  });

  it('skips a job that finished while the claim was attempted', async () => {
    const { dispatcher } = setup();
    store.claimJob.mockResolvedValue(null);
    store.getJob.mockResolvedValue(job({ status: 'cancelled' }));

    expect(await dispatcher.dispatch('job_1')).toEqual({ ok: true, skipped: 'terminal' });
  });

  it('does not fail a job that another dispatcher has claimed', async () => {
    const { dispatcher } = setup();
    store.transitionJob.mockRejectedValue(new Error('database unavailable'));
    store.getJob.mockResolvedValue(job({ status: 'warming', claimedBy: 'dispatcher_2' }));

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: false, status: 'failed' });
    expect(store.transitionJob).toHaveBeenCalledTimes(1);
    expect(notifications.publishJob).not.toHaveBeenCalled();
  });

  it('runs a job end to end and marks it succeeded when every wallet confirms', async () => {
    const { dispatcher, transitions } = setup();
    mints.createQuote.mockResolvedValue({ quoteId: 'quote_1' });
    mints.executeQuotes.mockResolvedValue([
      {
        quoteId: 'quote_1',
        execution: {
          executionId: 'execution_1',
          quoteId: 'quote_1',
          walletId: 'wallet_1',
          chain: 'base',
          status: 'confirmed',
          txHash: `0x${'a'.repeat(64)}`,
        },
      },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'succeeded' });
    expect(store.claimJob).toHaveBeenCalledWith('job_1', expect.any(String));
    expect(transitions).toEqual(['warming', 'hot', 'firing', 'confirming', 'succeeded']);
    expect(mints.createQuote).toHaveBeenCalledWith(
      'user_1',
      expect.objectContaining({
        stageId: 'stage_1',
        walletId: 'wallet_1',
        quantity: 1,
        protection: { mode: 'auto' },
        gasPreset: 'standard',
      }),
    );
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_1']);
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'succeeded',
      expect.objectContaining({
        type: 'job.succeeded',
        data: expect.objectContaining({ successes: 1, failures: 0 }),
      }),
    );
    expect(notifications.publishJob).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'succeeded' }),
      'succeeded',
      'All wallets minted',
      expect.objectContaining({ successes: 1 }),
    );
  });

  it('does not re-enter warming when the job is already warming', async () => {
    const { dispatcher, transitions } = setup({ status: 'warming' });
    mints.createQuote.mockResolvedValue({ quoteId: 'quote_1' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
    ]);

    await dispatcher.dispatch('job_1');

    expect(transitions).toEqual(['hot', 'firing', 'confirming', 'succeeded']);
  });

  it('maps job gas and protection settings onto the quote request', async () => {
    const { dispatcher } = setup({
      protectionMode: 'max-total',
      maxTotalWei: '5000',
      gasPreset: 'calm',
    });
    mints.createQuote.mockResolvedValue({ quoteId: 'quote_1' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
    ]);

    await dispatcher.dispatch('job_1');

    expect(mints.createQuote).toHaveBeenCalledWith(
      'user_1',
      expect.objectContaining({
        protection: { mode: 'max-total', maxTotalWei: '5000' },
        gasPreset: 'low',
      }),
    );
  });

  it('marks the job partial when some wallets confirm', async () => {
    const { dispatcher } = setup({ walletIds: ['wallet_1', 'wallet_2'] });
    mints.createQuote
      .mockResolvedValueOnce({ quoteId: 'quote_1' })
      .mockResolvedValueOnce({ quoteId: 'quote_2' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
      {
        quoteId: 'quote_2',
        execution: {
          status: 'failed',
          errorCode: 'MINT_REVERTED',
          errorMessage: 'Execution reverted',
        },
      },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'partial' });
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'partial',
      expect.objectContaining({
        patch: { errorCode: 'PARTIAL_MINT', errorMessage: 'Some wallets failed to mint' },
      }),
    );
  });

  it('records a quote failure per wallet while other wallets continue', async () => {
    const { dispatcher } = setup({ walletIds: ['wallet_1', 'wallet_2'] });
    mints.createQuote
      .mockRejectedValueOnce(new AppError('SIMULATION_REVERTED', 'Mint would revert'))
      .mockResolvedValueOnce({ quoteId: 'quote_2' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_2', execution: { status: 'confirmed' } },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'partial' });
    expect(mints.createQuote).toHaveBeenCalledTimes(2);
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_2']);
  });

  it('marks the job failed and carries the first wallet error when all wallets fail', async () => {
    const { dispatcher } = setup();
    mints.createQuote.mockResolvedValue({ quoteId: 'quote_1' });
    mints.executeQuotes.mockResolvedValue([
      {
        quoteId: 'quote_1',
        execution: {
          status: 'reverted',
          errorCode: 'MINT_REVERTED',
          errorMessage: 'Execution reverted',
        },
      },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'failed' });
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'failed',
      expect.objectContaining({
        patch: { errorCode: 'MINT_REVERTED', errorMessage: 'Execution reverted' },
      }),
    );
  });

  it('fails the job without calling executeQuotes when no quote could be prepared', async () => {
    const { dispatcher } = setup();
    mints.createQuote.mockRejectedValue(new AppError('SIMULATION_REVERTED', 'Mint would revert'));

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'failed' });
    expect(mints.executeQuotes).not.toHaveBeenCalled();
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'failed',
      expect.objectContaining({
        patch: expect.objectContaining({ errorCode: 'SIMULATION_REVERTED' }),
      }),
    );
  });

  it('fails the job when an unexpected error interrupts the transition', async () => {
    const { dispatcher } = setup();
    let calls = 0;
    store.transitionJob.mockImplementation(async (_id: string, to: string) => {
      calls += 1;
      if (calls === 1) throw new Error('database unavailable');
      return job({ status: to });
    });

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: false, status: 'failed' });
    expect(store.getJob).toHaveBeenCalledTimes(2);
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'failed',
      expect.objectContaining({ patch: expect.objectContaining({ errorCode: 'INTERNAL_ERROR' }) }),
    );
  });

  it('prewarms quotes and stores them for the fire phase', async () => {
    const { dispatcher, transitions } = setup();
    mints.createQuote.mockResolvedValue({
      quoteId: 'quote_1',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
    });

    const result = await dispatcher.prewarm('job_1');

    expect(result).toEqual({ ok: true, status: 'warming' });
    expect(transitions).toEqual(['warming']);
    expect(mints.createQuote).toHaveBeenCalledWith(
      'user_1',
      expect.objectContaining({ stageId: 'stage_1', walletId: 'wallet_1' }),
      { ttlSeconds: 90 },
    );
    expect(store.setPrewarmedQuotes).toHaveBeenCalledWith('job_1', expect.any(String), [
      expect.objectContaining({ walletId: 'wallet_1', quoteId: 'quote_1' }),
    ]);
    expect(mints.executeQuotes).not.toHaveBeenCalled();
    expect(store.releaseJobClaim).toHaveBeenCalled();
  });

  it('skips prewarm when the job already carries quotes', async () => {
    const { dispatcher, transitions } = setup({ prewarmedAt: new Date() });

    expect(await dispatcher.prewarm('job_1')).toEqual({ ok: true, skipped: 'prewarmed' });
    expect(transitions).toEqual([]);
    expect(mints.createQuote).not.toHaveBeenCalled();
  });

  it('keeps the job alive when prewarm cannot build any quote', async () => {
    const { dispatcher, transitions } = setup();
    mints.createQuote.mockRejectedValue(new AppError('SIMULATION_REVERTED', 'Mint would revert'));

    const result = await dispatcher.prewarm('job_1');

    expect(result).toEqual({ ok: true, status: 'warming' });
    expect(transitions).toEqual(['warming']);
    expect(transitions).not.toContain('failed');
    expect(store.setPrewarmedQuotes).toHaveBeenCalledWith('job_1', expect.any(String), []);
    expect(store.releaseJobClaim).toHaveBeenCalled();
  });

  it('alerts the user when prewarm finds a wallet that cannot cover the mint', async () => {
    const { dispatcher, transitions } = setup();
    mints.createQuote.mockRejectedValue(
      new AppError('INSUFFICIENT_FUNDS', 'Wallet needs 0.001 ETH for the mint and gas'),
    );

    const result = await dispatcher.prewarm('job_1');

    expect(result).toEqual({ ok: true, status: 'warming' });
    expect(transitions).toEqual(['warming']);
    expect(store.appendJobEvent).toHaveBeenCalledWith(
      'job_1',
      'job.prewarmed',
      'warn',
      expect.stringContaining('cannot cover'),
      expect.objectContaining({ fundingShortfall: 1 }),
    );
    expect(notifications.publishAlert).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'job_1' }),
      'job.funding',
      expect.stringContaining('cannot cover'),
      expect.objectContaining({
        walletErrors: [expect.objectContaining({ code: 'INSUFFICIENT_FUNDS' })],
      }),
    );
  });

  it('enters the hot path without re-quoting while the prewarm is valid', async () => {
    const { dispatcher, transitions } = setup({
      status: 'warming',
      runAt: new Date(Date.now() + 2_000),
      prewarmedQuotes: [
        { walletId: 'wallet_1', quoteId: 'quote_1', expiresAt: new Date(Date.now() + 30_000) },
      ],
    });

    const result = await dispatcher.hot('job_1');

    expect(result).toEqual({ ok: true, status: 'hot' });
    expect(transitions).toEqual(['hot']);
    expect(mints.createQuote).not.toHaveBeenCalled();
    expect(store.setPrewarmedQuotes).toHaveBeenCalledWith('job_1', expect.any(String), [
      expect.objectContaining({ quoteId: 'quote_1' }),
    ]);
    expect(store.releaseJobClaim).toHaveBeenCalled();
  });

  it('refreshes an expired prewarmed quote during the hot phase', async () => {
    const { dispatcher } = setup({
      status: 'warming',
      runAt: new Date(Date.now() + 2_000),
      prewarmedQuotes: [
        { walletId: 'wallet_1', quoteId: 'quote_old', expiresAt: new Date(Date.now() - 1_000) },
      ],
    });
    mints.createQuote.mockResolvedValue({
      quoteId: 'quote_new',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    expect(await dispatcher.hot('job_1')).toEqual({ ok: true, status: 'hot' });
    expect(mints.createQuote).toHaveBeenCalledWith(
      'user_1',
      expect.objectContaining({ walletId: 'wallet_1' }),
      { ttlSeconds: expect.any(Number) },
    );
    expect(store.setPrewarmedQuotes).toHaveBeenCalledWith('job_1', expect.any(String), [
      expect.objectContaining({ quoteId: 'quote_new' }),
    ]);
  });

  it('keeps the earlier quote when the hot refresh fails', async () => {
    const { dispatcher } = setup({
      status: 'warming',
      runAt: new Date(Date.now() + 2_000),
      prewarmedQuotes: [
        { walletId: 'wallet_1', quoteId: 'quote_old', expiresAt: new Date(Date.now() - 1_000) },
      ],
    });
    mints.createQuote.mockRejectedValue(new AppError('SIMULATION_REVERTED', 'Mint would revert'));

    expect(await dispatcher.hot('job_1')).toEqual({ ok: true, status: 'hot' });
    expect(store.setPrewarmedQuotes).toHaveBeenCalledWith('job_1', expect.any(String), [
      expect.objectContaining({ quoteId: 'quote_old' }),
    ]);
  });

  it('fires with prewarmed quotes without building new ones', async () => {
    const { dispatcher, transitions } = setup({
      status: 'hot',
      prewarmedQuotes: [
        { walletId: 'wallet_1', quoteId: 'quote_1', expiresAt: new Date(Date.now() + 30_000) },
      ],
    });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'succeeded' });
    expect(transitions).toEqual(['firing', 'confirming', 'succeeded']);
    expect(mints.createQuote).not.toHaveBeenCalled();
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_1']);
    expect(store.clearPrewarmedQuotes).toHaveBeenCalledWith('job_1');
  });

  it('rebuilds a quote when the prewarmed one expired before firing', async () => {
    const { dispatcher } = setup({
      prewarmedQuotes: [
        { walletId: 'wallet_1', quoteId: 'quote_old', expiresAt: new Date(Date.now() - 1_000) },
      ],
    });
    mints.createQuote.mockResolvedValue({ quoteId: 'quote_new' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_new', execution: { status: 'confirmed' } },
    ]);

    await dispatcher.dispatch('job_1');

    expect(mints.createQuote).toHaveBeenCalledWith(
      'user_1',
      expect.objectContaining({ walletId: 'wallet_1' }),
    );
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_new']);
    expect(store.clearPrewarmedQuotes).toHaveBeenCalledWith('job_1');
  });

  it('polls an open job until the stage opens and then fires', async () => {
    const { dispatcher, transitions } = setup({
      mode: 'open',
      status: 'scheduled',
      runAt: new Date(),
    });
    allowWatchLoop(dispatcher);
    mints.createQuote
      .mockRejectedValueOnce(new AppError('STAGE_NOT_OPEN', 'The stage has not opened yet'))
      .mockResolvedValueOnce({ quoteId: 'quote_1' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'succeeded' });
    expect(transitions).toEqual(['warming', 'waiting', 'firing', 'confirming', 'succeeded']);
    expect(mints.createQuote).toHaveBeenCalledTimes(2);
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_1']);
    expect(notifications.publishJob).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'waiting' }),
      'waiting',
      'Watching for the stage to open',
      expect.objectContaining({ deadline: expect.any(String) }),
    );
  });

  it('fires an open job with a valid prewarmed probe quote without polling', async () => {
    const { dispatcher, transitions } = setup({
      mode: 'open',
      status: 'hot',
      prewarmedQuotes: [
        { walletId: 'wallet_1', quoteId: 'quote_1', expiresAt: new Date(Date.now() + 30_000) },
      ],
    });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'succeeded' });
    expect(transitions).toEqual(['firing', 'confirming', 'succeeded']);
    expect(mints.createQuote).not.toHaveBeenCalled();
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_1']);
    expect(store.clearPrewarmedQuotes).toHaveBeenCalledWith('job_1');
  });

  it('fans an open job out from the probe wallet after it opens', async () => {
    const { dispatcher } = setup({
      mode: 'open',
      status: 'waiting',
      runAt: new Date(),
      walletIds: ['wallet_1', 'wallet_2'],
    });
    mints.createQuote
      .mockResolvedValueOnce({ quoteId: 'quote_1' })
      .mockResolvedValueOnce({ quoteId: 'quote_2' });
    mints.executeQuotes.mockResolvedValue([
      { quoteId: 'quote_1', execution: { status: 'confirmed' } },
      { quoteId: 'quote_2', execution: { status: 'confirmed' } },
    ]);

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'succeeded' });
    expect(mints.executeQuotes).toHaveBeenCalledWith('user_1', ['quote_1', 'quote_2']);
  });

  it('fails an open job with DEADLINE_EXCEEDED when the watch window elapses', async () => {
    const { dispatcher, transitions } = setup({
      mode: 'open',
      status: 'scheduled',
      runAt: new Date(Date.now() - 601_000),
      watchWindowSec: 600,
    });

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'failed', skipped: 'deadline' });
    expect(transitions).toEqual(['warming', 'waiting', 'failed']);
    expect(mints.createQuote).not.toHaveBeenCalled();
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'failed',
      expect.objectContaining({
        patch: expect.objectContaining({ errorCode: 'DEADLINE_EXCEEDED' }),
      }),
    );
    expect(notifications.publishJob).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed' }),
      'failed',
      expect.stringContaining('watch window ended'),
    );
  });

  it('stops a watch loop when the dispatcher is shutting down', async () => {
    const { dispatcher, transitions } = setup({
      mode: 'open',
      status: 'waiting',
      runAt: new Date(),
    });
    (dispatcher as unknown as { shuttingDown: boolean }).shuttingDown = true;

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, skipped: 'shutdown' });
    expect(transitions).toEqual([]);
    expect(mints.createQuote).not.toHaveBeenCalled();
  });

  it('stops an open job immediately on a fatal incompatibility', async () => {
    const { dispatcher, transitions } = setup({
      mode: 'open',
      status: 'waiting',
      runAt: new Date(),
    });
    mints.createQuote.mockRejectedValue(new AppError('PRICE_ABOVE_LIMIT', 'The price was raised'));

    const result = await dispatcher.dispatch('job_1');

    expect(result).toEqual({ ok: true, status: 'failed' });
    expect(transitions).toEqual(['failed']);
    expect(mints.createQuote).toHaveBeenCalledTimes(1);
    expect(store.transitionJob).toHaveBeenLastCalledWith(
      'job_1',
      'failed',
      expect.objectContaining({
        patch: expect.objectContaining({ errorCode: 'PRICE_ABOVE_LIMIT' }),
      }),
    );
  });

  it('routes queue entries to the matching scheduler phase', async () => {
    const { dispatcher } = setup();
    const prewarmSpy = vi.spyOn(dispatcher, 'prewarm').mockResolvedValue({ ok: true });
    const hotSpy = vi.spyOn(dispatcher, 'hot').mockResolvedValue({ ok: true });
    const dispatchSpy = vi.spyOn(dispatcher, 'dispatch').mockResolvedValue({ ok: true });

    dispatcher.onModuleInit();
    const processor = events.createWorker.mock.calls[0]?.[1] as (job: unknown) => Promise<unknown>;

    await processor({ name: 'job.prewarm', data: { jobId: 'job_1' } });
    await processor({ name: 'job.hot', data: { jobId: 'job_2' } });
    await processor({ name: 'job.schedule', data: { jobId: 'job_3' } });

    expect(prewarmSpy).toHaveBeenCalledWith('job_1');
    expect(hotSpy).toHaveBeenCalledWith('job_2');
    expect(dispatchSpy).toHaveBeenCalledWith('job_3');
  });

  it('starts the BullMQ worker on init and closes it on shutdown', async () => {
    const { dispatcher } = setup();
    const close = vi.fn().mockResolvedValue(undefined);
    events.createWorker.mockReturnValue({ on: vi.fn(), close });

    dispatcher.onModuleInit();
    await dispatcher.onApplicationShutdown();

    expect(events.createWorker).toHaveBeenCalledWith(
      'job.schedule',
      expect.any(Function),
      expect.anything(),
      expect.objectContaining({ concurrency: 1 }),
    );
    expect(close).toHaveBeenCalled();
  });
});
