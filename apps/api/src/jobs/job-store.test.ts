import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  Job: {
    create: vi.fn(),
    findById: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  JobEvent: { create: vi.fn(), find: vi.fn() },
}));

vi.mock('@mintiny/db', () => mocks);

import {
  appendJobEvent,
  createJobRecord,
  getOwnedJob,
  listOwnedJobs,
  transitionJob,
} from './job-store';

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
    status: 'queued',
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

const recordInput = {
  userId: 'user_1',
  walletIds: ['wallet_1'],
  dropId: 'drop_1',
  stageId: 'stage_1',
  mode: 'now' as const,
  runAt: new Date(),
  watchWindowSec: 600,
  quantity: 1,
  protectionMode: 'auto' as const,
  gasPreset: 'standard' as const,
  priority: 0,
  origin: 'web' as const,
};

describe('job store', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('persists a queued job and emits job.created', async () => {
    mocks.Job.create.mockImplementation(async (input: Record<string, unknown>) => job(input));
    mocks.Job.findOneAndUpdate.mockReturnValue(leanChain(job({ eventSeq: 1 })));

    const created = await createJobRecord(recordInput);

    expect(created.status).toBe('queued');
    expect(mocks.Job.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'queued', attempts: 0, eventSeq: 0, userId: 'user_1' }),
    );
    expect(mocks.JobEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'job_1', seq: 1, type: 'job.created', level: 'info' }),
    );
  });

  it('appends events with the atomically incremented sequence', async () => {
    mocks.Job.findOneAndUpdate.mockReturnValue(leanChain(job({ eventSeq: 4 })));

    await appendJobEvent('job_1', 'job.note', 'warn', 'note', { detail: true });

    expect(mocks.JobEvent.create).toHaveBeenCalledWith({
      jobId: 'job_1',
      seq: 4,
      type: 'job.note',
      level: 'warn',
      message: 'note',
      data: { detail: true },
    });
  });

  it('does not write an event when the job no longer exists', async () => {
    mocks.Job.findOneAndUpdate.mockReturnValue(leanChain(null));

    await appendJobEvent('job_1', 'job.note');

    expect(mocks.JobEvent.create).not.toHaveBeenCalled();
  });

  it('applies legal transitions and marks terminal jobs finished', async () => {
    mocks.Job.findById.mockReturnValue(leanChain(job({ status: 'scheduled' })));
    mocks.Job.findOneAndUpdate
      .mockReturnValueOnce(leanChain(job({ status: 'cancelled', finishedAt: new Date() })))
      .mockReturnValueOnce(leanChain(job({ status: 'cancelled', eventSeq: 2 })));

    const updated = await transitionJob('job_1', 'cancelled');

    expect(updated.status).toBe('cancelled');
    expect(mocks.Job.findOneAndUpdate).toHaveBeenNthCalledWith(
      1,
      { _id: 'job_1', status: 'scheduled' },
      { $set: expect.objectContaining({ status: 'cancelled', finishedAt: expect.any(Date) }) },
      { new: true },
    );
    expect(mocks.JobEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'job_1', seq: 2, type: 'job.cancelled' }),
    );
  });

  it('rejects an illegal transition before touching the job', async () => {
    mocks.Job.findById.mockReturnValue(leanChain(job({ status: 'scheduled' })));

    await expect(transitionJob('job_1', 'succeeded')).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(mocks.Job.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects the transition when the job changed concurrently', async () => {
    mocks.Job.findById.mockReturnValue(leanChain(job({ status: 'scheduled' })));
    mocks.Job.findOneAndUpdate.mockReturnValue(leanChain(null));

    await expect(transitionJob('job_1', 'cancelled')).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('concurrently'),
    });
    expect(mocks.JobEvent.create).not.toHaveBeenCalled();
  });

  it('scopes ownership and status filters when listing jobs', async () => {
    mocks.Job.find.mockReturnValue({
      sort: vi.fn().mockReturnValue({ limit: vi.fn().mockReturnValue(leanChain([job()])) }),
    });

    const jobs = await listOwnedJobs('user_1', { status: 'failed', limit: 10 });

    expect(jobs).toHaveLength(1);
    expect(mocks.Job.find).toHaveBeenCalledWith({ userId: 'user_1', status: 'failed' });
  });

  it('rejects fetching a job the user does not own', async () => {
    mocks.Job.findOne.mockReturnValue(leanChain(null));

    await expect(getOwnedJob('user_1', 'job_1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.Job.findOne).toHaveBeenCalledWith({ _id: 'job_1', userId: 'user_1' });
  });
});
