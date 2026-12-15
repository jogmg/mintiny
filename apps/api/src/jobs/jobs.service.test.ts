import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  Job: { findOne: vi.fn() },
  Stage: { findById: vi.fn() },
  Drop: { findById: vi.fn() },
  NftCollection: { findById: vi.fn() },
  Wallet: { find: vi.fn() },
}));

const store = vi.hoisted(() => ({
  appendJobEvent: vi.fn(),
  createJobRecord: vi.fn(),
  getOwnedJob: vi.fn(),
  listJobEvents: vi.fn(),
  listOwnedJobs: vi.fn(),
  transitionJob: vi.fn(),
}));

const notifications = vi.hoisted(() => ({ publishJob: vi.fn() }));

const mints = vi.hoisted(() => ({ estimateMintCost: vi.fn() }));

const chains = vi.hoisted(() => ({
  createChainClient: vi.fn(),
  getBalance: vi.fn(),
}));

vi.mock('@mintiny/db', () => db);
vi.mock('./job-store', () => store);
vi.mock('../mints/mints.service', () => ({ MintsService: class {} }));
vi.mock('../notifications/notifications.service', () => ({ NotificationsService: class {} }));
vi.mock('@mintiny/chains', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/chains')>();
  return { ...actual, createChainClient: chains.createChainClient };
});

import { JobsService } from './jobs.service';

function leanChain(value: unknown) {
  return { lean: vi.fn().mockResolvedValue(value) };
}

function job(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'job_1',
    userId: 'user_1',
    walletIds: ['wallet_1'],
    dropId: 'drop_1',
    stageId: 'stage_1',
    mode: 'now',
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

function input(overrides: Record<string, unknown> = {}) {
  return {
    mode: 'now',
    stageId: 'stage_1',
    walletIds: ['wallet_1'],
    quantity: 1,
    gasPreset: 'standard',
    ...overrides,
  } as never;
}

/** A scheduled job input; funding is only assessed for non-now modes. */
function scheduledInput(overrides: Record<string, unknown> = {}) {
  return input({
    mode: 'at',
    runAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    ...overrides,
  });
}

const env = () =>
  ({
    WATCH_WINDOW_SEC: 600,
    SCHEDULE_HORIZON_DAYS: 30,
    SCHEDULE_PREWARM_SEC: 60,
    SCHEDULE_HOT_LEAD_SEC: 2,
  }) as never;

function queue() {
  return {
    enqueue: vi.fn(),
    enqueuePrewarm: vi.fn().mockResolvedValue(undefined),
    enqueueHot: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn(),
  };
}

function serviceFor(queueMock = queue()) {
  return {
    service: new JobsService(env(), queueMock as never, notifications as never, mints as never),
    queue: queueMock,
  };
}

function setupTarget(options: { custody?: string; chainScope?: string[]; startTime?: Date } = {}) {
  db.Stage.findById.mockResolvedValue({
    _id: 'stage_1',
    dropId: 'drop_1',
    index: 0,
    type: 'public',
    label: 'Public',
    priceWei: '1000',
    currency: { symbol: 'ETH', decimals: 18 },
    ...(options.startTime ? { startTime: options.startTime } : {}),
  });
  db.Drop.findById.mockResolvedValue({ _id: 'drop_1', collectionId: 'collection_1' });
  db.NftCollection.findById.mockResolvedValue({
    _id: 'collection_1',
    chain: 'base',
    contract: '0x1111111111111111111111111111111111111111',
    name: 'Test collection',
    slug: 'test-collection',
  });
  db.Wallet.find.mockReturnValue(
    leanChain([
      {
        _id: 'wallet_1',
        userId: 'user_1',
        custody: options.custody ?? 'generated',
        chainScope: options.chainScope ?? [],
        address: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
      },
    ]),
  );
  db.Job.findOne.mockReturnValue(leanChain(null));
  store.createJobRecord.mockResolvedValue(job({ status: 'queued' }));
  store.transitionJob.mockImplementation(async (_id: string, to: string) => job({ status: to }));
}

describe('JobsService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    store.appendJobEvent.mockResolvedValue(undefined);
    mints.estimateMintCost.mockResolvedValue(undefined);
    chains.createChainClient.mockReturnValue({ getBalance: chains.getBalance } as never);
    chains.getBalance.mockResolvedValue(10n ** 18n);
  });

  describe('createJob', () => {
    it('persists, enqueues, and schedules a now job', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();

      const result = await service.createJob('user_1', input());

      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user_1',
          walletIds: ['wallet_1'],
          dropId: 'drop_1',
          stageId: 'stage_1',
          mode: 'now',
          quantity: 1,
          protectionMode: 'auto',
          gasPreset: 'standard',
          origin: 'web',
        }),
      );
      expect(queueMock.enqueue).toHaveBeenCalledWith('job_1', expect.any(Date));
      expect(store.transitionJob).toHaveBeenCalledWith(
        'job_1',
        'scheduled',
        expect.objectContaining({ type: 'job.scheduled' }),
      );
      expect(notifications.publishJob).toHaveBeenCalledWith(
        expect.objectContaining({ _id: 'job_1' }),
        'scheduled',
        expect.any(String),
        expect.anything(),
      );
      expect(result.status).toBe('scheduled');
    });

    it('maps max-unit protection onto the persisted job', async () => {
      setupTarget();
      const { service } = serviceFor();

      await service.createJob(
        'user_1',
        input({ protection: { mode: 'max-unit', maxUnitWei: '1000' } }),
      );

      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({ protectionMode: 'max-unit', maxPriceWei: '1000' }),
      );
    });

    it('enqueues an at job with its exact run time', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();
      const runAt = new Date(Date.now() + 60 * 60_000);

      await service.createJob('user_1', input({ mode: 'at', runAt: runAt.toISOString() }));

      expect(queueMock.enqueue).toHaveBeenCalledWith('job_1', runAt);
    });

    it('schedules the prewarm and hot phases ahead of an at job', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();
      const runAt = new Date(Date.now() + 60 * 60_000);

      await service.createJob('user_1', input({ mode: 'at', runAt: runAt.toISOString() }));

      expect(queueMock.enqueuePrewarm).toHaveBeenCalledWith(
        'job_1',
        new Date(runAt.getTime() - 60_000),
      );
      expect(queueMock.enqueueHot).toHaveBeenCalledWith('job_1', new Date(runAt.getTime() - 2_000));
    });

    it('does not schedule lead phases for a now job', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();

      await service.createJob('user_1', input());

      expect(queueMock.enqueue).toHaveBeenCalled();
      expect(queueMock.enqueuePrewarm).not.toHaveBeenCalled();
      expect(queueMock.enqueueHot).not.toHaveBeenCalled();
    });

    it('still schedules lead phases when the fire entry cannot be queued', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();
      queueMock.enqueue.mockRejectedValue(new Error('Custom Id cannot contain :'));
      const runAt = new Date(Date.now() + 60 * 60_000);

      const result = await service.createJob(
        'user_1',
        input({ mode: 'at', runAt: runAt.toISOString() }),
      );

      expect(result.status).toBe('queued');
      expect(queueMock.enqueuePrewarm).toHaveBeenCalledWith(
        'job_1',
        new Date(runAt.getTime() - 60_000),
      );
      expect(queueMock.enqueueHot).toHaveBeenCalledWith('job_1', new Date(runAt.getTime() - 2_000));
    });

    it('keeps the fire entry when a lead phase cannot be queued', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();
      queueMock.enqueuePrewarm.mockRejectedValue(new Error('redis unavailable'));
      const runAt = new Date(Date.now() + 60 * 60_000);

      const result = await service.createJob(
        'user_1',
        input({ mode: 'at', runAt: runAt.toISOString() }),
      );

      expect(result.status).toBe('scheduled');
      expect(queueMock.enqueue).toHaveBeenCalled();
    });

    it('creates an open job at the known stage start with lead phases', async () => {
      const startTime = new Date(Date.now() + 60 * 60_000);
      setupTarget({ startTime });
      const { service, queue: queueMock } = serviceFor();

      await service.createJob('user_1', input({ mode: 'open', watchWindowSec: 120 }));

      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'open', watchWindowSec: 120 }),
      );
      expect(queueMock.enqueue).toHaveBeenCalledWith('job_1', startTime);
      expect(queueMock.enqueuePrewarm).toHaveBeenCalledWith(
        'job_1',
        new Date(startTime.getTime() - 60_000),
      );
      expect(queueMock.enqueueHot).toHaveBeenCalledWith(
        'job_1',
        new Date(startTime.getTime() - 2_000),
      );
    });

    it('watches immediately when the stage has no start time', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();

      await service.createJob('user_1', input({ mode: 'open' }));

      expect(queueMock.enqueue).toHaveBeenCalledTimes(1);
      const runAt = queueMock.enqueue.mock.calls[0]?.[1] as Date;
      expect(Math.abs(runAt.getTime() - Date.now())).toBeLessThan(5_000);
      expect(queueMock.enqueuePrewarm).not.toHaveBeenCalled();
      expect(queueMock.enqueueHot).not.toHaveBeenCalled();
      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'open', watchWindowSec: 600 }),
      );
    });

    it('rejects an open job whose stage starts beyond the horizon', async () => {
      setupTarget({ startTime: new Date(Date.now() + 31 * 24 * 60 * 60_000) });
      const { service, queue: queueMock } = serviceFor();

      await expect(service.createJob('user_1', input({ mode: 'open' }))).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      expect(store.createJobRecord).not.toHaveBeenCalled();
      expect(queueMock.enqueue).not.toHaveBeenCalled();
    });

    it('rejects a run time in the past', async () => {
      setupTarget();
      const { service } = serviceFor();

      await expect(
        service.createJob(
          'user_1',
          input({ mode: 'at', runAt: new Date(Date.now() - 10_000).toISOString() }),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(store.createJobRecord).not.toHaveBeenCalled();
    });

    it('rejects a run time beyond the scheduling horizon', async () => {
      setupTarget();
      const { service } = serviceFor();

      await expect(
        service.createJob(
          'user_1',
          input({ mode: 'at', runAt: new Date(Date.now() + 31 * 24 * 60 * 60_000).toISOString() }),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('rejects external wallets because they must mint manually', async () => {
      setupTarget({ custody: 'external' });
      const { service, queue: queueMock } = serviceFor();

      await expect(service.createJob('user_1', input())).rejects.toMatchObject({
        code: 'UNSUPPORTED_PLATFORM',
      });
      expect(queueMock.enqueue).not.toHaveBeenCalled();
    });

    it('rejects a wallet that is not enabled for the target chain', async () => {
      setupTarget({ chainScope: ['ethereum'] });
      const { service } = serviceFor();

      await expect(service.createJob('user_1', input())).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('returns the existing job for an idempotency key without enqueueing twice', async () => {
      const existing = job({ idempotencyKey: 'user_1:request-1' });
      db.Job.findOne.mockReturnValue(leanChain(existing));
      const { service, queue: queueMock } = serviceFor();

      const result = await service.createJob('user_1', input({ idempotencyKey: 'request-1' }));

      expect(result.id).toBe('job_1');
      expect(queueMock.enqueue).not.toHaveBeenCalled();
      expect(db.Stage.findById).not.toHaveBeenCalled();
    });

    it('leaves the job queued for the sweeper when the queue is unavailable', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();
      queueMock.enqueue.mockRejectedValue(new Error('redis unavailable'));

      const result = await service.createJob('user_1', input());

      expect(result.status).toBe('queued');
      expect(store.transitionJob).not.toHaveBeenCalled();
      expect(notifications.publishJob).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'queued' }),
        'queued',
        expect.any(String),
        expect.anything(),
      );
    });
  });

  describe('funding', () => {
    it('stores a funding snapshot and warns when a wallet is short', async () => {
      setupTarget();
      chains.getBalance.mockResolvedValue(1n);
      const { service } = serviceFor();

      await service.createJob('user_1', scheduledInput());

      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          funding: expect.objectContaining({
            chain: 'base',
            symbol: 'ETH',
            gasKnown: false,
            shortWalletIds: ['wallet_1'],
            wallets: [expect.objectContaining({ walletId: 'wallet_1', status: 'short' })],
          }),
        }),
      );
      expect(store.appendJobEvent).toHaveBeenCalledWith(
        'job_1',
        'job.funding',
        'warn',
        expect.stringContaining('needs funds'),
        expect.anything(),
      );
    });

    it('rejects a short wallet when requireFunded is set', async () => {
      setupTarget();
      chains.getBalance.mockResolvedValue(0n);
      const { service, queue: queueMock } = serviceFor();

      await expect(
        service.createJob('user_1', scheduledInput({ requireFunded: true })),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
      expect(store.createJobRecord).not.toHaveBeenCalled();
      expect(queueMock.enqueue).not.toHaveBeenCalled();
    });

    it('treats a failed balance read as unknown and never blocks', async () => {
      setupTarget();
      chains.getBalance.mockRejectedValue(new Error('rpc unavailable'));
      const { service } = serviceFor();

      await service.createJob('user_1', scheduledInput({ requireFunded: true }));

      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          funding: expect.objectContaining({
            gasKnown: false,
            shortWalletIds: [],
            summary: expect.stringContaining('could not be checked'),
            wallets: [expect.objectContaining({ status: 'unknown' })],
          }),
        }),
      );
    });

    it('adds estimated gas to the required balance when the stage can quote', async () => {
      setupTarget();
      mints.estimateMintCost.mockResolvedValue({ valueWei: 1_000n, gasWei: 500n });
      chains.getBalance.mockResolvedValue(1_200n);
      const { service } = serviceFor();

      await service.createJob('user_1', scheduledInput());

      expect(store.createJobRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          funding: expect.objectContaining({
            gasKnown: true,
            shortWalletIds: ['wallet_1'],
            wallets: [
              expect.objectContaining({
                status: 'short',
                priceWei: '1000',
                gasWei: '500',
                requiredWei: '1500',
              }),
            ],
          }),
        }),
      );
    });

    it('previews funding without persisting a job', async () => {
      setupTarget();
      const { service, queue: queueMock } = serviceFor();

      const funding = await service.assessFunding('user_1', {
        stageId: 'stage_1',
        walletIds: ['wallet_1'],
        quantity: 1,
        gasPreset: 'standard',
      } as never);

      expect(funding).toMatchObject({
        chain: 'base',
        gasKnown: false,
        shortWalletIds: [],
        wallets: [{ walletId: 'wallet_1', status: 'ok' }],
      });
      expect(store.createJobRecord).not.toHaveBeenCalled();
      expect(queueMock.enqueue).not.toHaveBeenCalled();
    });
    it('skips the assessment for a now job so the mint is not delayed', async () => {
      setupTarget();
      const { service } = serviceFor();

      await service.createJob('user_1', input());

      expect(mints.estimateMintCost).not.toHaveBeenCalled();
      expect(store.createJobRecord.mock.calls[0][0]).not.toHaveProperty('funding');
      expect(store.appendJobEvent).not.toHaveBeenCalledWith(
        'job_1',
        'job.funding',
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('queries', () => {
    it('lists owned jobs', async () => {
      store.listOwnedJobs.mockResolvedValue([job()]);
      const { service } = serviceFor();

      const result = await service.listJobs('user_1', { limit: 50 } as never);

      expect(result[0]).toMatchObject({ id: 'job_1', status: 'scheduled' });
      expect(store.listOwnedJobs).toHaveBeenCalledWith('user_1', { limit: 50 });
    });

    it('returns a job with its event history', async () => {
      store.getOwnedJob.mockResolvedValue(job());
      store.listJobEvents.mockResolvedValue([
        {
          seq: 1,
          type: 'job.created',
          level: 'info',
          message: 'Job created',
          createdAt: new Date(),
        },
      ]);
      const { service } = serviceFor();

      const result = await service.getJob('user_1', 'job_1');

      expect(result.events).toHaveLength(1);
      expect(result.events?.[0]).toMatchObject({ seq: 1, type: 'job.created' });
    });
  });

  describe('cancelJob', () => {
    it('removes the queued entry and cancels the job', async () => {
      store.getOwnedJob.mockResolvedValue(job({ status: 'scheduled' }));
      store.transitionJob.mockResolvedValue(job({ status: 'cancelled' }));
      const { service, queue: queueMock } = serviceFor();

      const result = await service.cancelJob('user_1', 'job_1');

      expect(queueMock.remove).toHaveBeenCalledWith('job_1');
      expect(notifications.publishJob).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'cancelled' }),
        'cancelled',
        expect.any(String),
      );
      expect(result.status).toBe('cancelled');
    });

    it('rejects cancelling a finished job', async () => {
      store.getOwnedJob.mockResolvedValue(job({ status: 'succeeded' }));
      const { service, queue: queueMock } = serviceFor();

      await expect(service.cancelJob('user_1', 'job_1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(queueMock.remove).not.toHaveBeenCalled();
    });

    it('rejects cancelling a job that is already firing', async () => {
      store.getOwnedJob.mockResolvedValue(job({ status: 'firing' }));
      const { service, queue: queueMock } = serviceFor();

      await expect(service.cancelJob('user_1', 'job_1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(queueMock.remove).not.toHaveBeenCalled();
    });
  });

  describe('retryJob', () => {
    it('creates a new now-job linked to the failed job', async () => {
      store.getOwnedJob.mockResolvedValue(
        job({
          status: 'failed',
          protectionMode: 'max-unit',
          maxPriceWei: '1000',
          gasPreset: 'calm',
          origin: 'api',
        }),
      );
      const { service } = serviceFor();
      const createSpy = vi.spyOn(service, 'createJob').mockResolvedValue(job());

      await service.retryJob('user_1', 'job_1');

      expect(createSpy).toHaveBeenCalledWith(
        'user_1',
        expect.objectContaining({
          mode: 'now',
          stageId: 'stage_1',
          walletIds: ['wallet_1'],
          quantity: 1,
          protection: { mode: 'max-unit', maxUnitWei: '1000' },
          gasPreset: 'calm',
        }),
        expect.objectContaining({ retryOf: 'job_1', origin: 'api' }),
      );
    });

    it('rejects retrying a job that has not failed', async () => {
      store.getOwnedJob.mockResolvedValue(job({ status: 'succeeded' }));
      const { service } = serviceFor();

      await expect(service.retryJob('user_1', 'job_1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('rejects retrying a job without a mint stage', async () => {
      store.getOwnedJob.mockResolvedValue(job({ status: 'failed', stageId: undefined }));
      const { service } = serviceFor();

      await expect(service.retryJob('user_1', 'job_1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });
  });
});
