import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  Notification: {
    create: vi.fn(),
    find: vi.fn(),
    countDocuments: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateMany: vi.fn(),
  },
  emitToUser: vi.fn(),
}));

vi.mock('@mintiny/db', () => ({ Notification: mocks.Notification }));
vi.mock('../events/events.gateway', () => ({ EventsGateway: class {} }));

import { NotificationsService } from './notifications.service';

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
    targetSnapshot: { name: 'Test collection', chain: 'base' },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function notificationDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'notification_1',
    userId: 'user_1',
    channel: 'in-app',
    template: 'job.succeeded',
    payload: { jobId: 'job_1', status: 'succeeded', message: 'All wallets minted' },
    status: 'sent',
    attempts: 0,
    sentAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function service() {
  return new NotificationsService({ emitToUser: mocks.emitToUser } as never);
}

describe('NotificationsService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.Notification.create.mockImplementation(async (input: Record<string, unknown>) =>
      notificationDoc(input),
    );
  });

  it('publishes a job update and persists a terminal notification', async () => {
    await service().publishJob(job(), 'succeeded', 'All wallets minted', { successes: 1 });

    expect(mocks.emitToUser).toHaveBeenCalledTimes(2);
    expect(mocks.emitToUser).toHaveBeenNthCalledWith(
      1,
      'user_1',
      expect.objectContaining({
        type: 'job.updated',
        job: expect.objectContaining({ id: 'job_1', status: 'succeeded' }),
      }),
    );
    expect(mocks.Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user_1',
        channel: 'in-app',
        template: 'job.succeeded',
        status: 'sent',
        sentAt: expect.any(Date),
        payload: expect.objectContaining({ jobId: 'job_1', status: 'succeeded' }),
      }),
    );
    expect(mocks.emitToUser).toHaveBeenNthCalledWith(
      2,
      'user_1',
      expect.objectContaining({
        type: 'notification',
        notification: expect.objectContaining({ title: 'Mint confirmed' }),
      }),
    );
  });

  it('emits intermediate job updates without creating notifications', async () => {
    await service().publishJob(job(), 'firing', 'Building and broadcasting the mint');

    expect(mocks.emitToUser).toHaveBeenCalledTimes(1);
    expect(mocks.Notification.create).not.toHaveBeenCalled();
  });

  it('keeps the job update when the notification write fails', async () => {
    mocks.Notification.create.mockRejectedValue(new Error('mongo unavailable'));

    await expect(service().publishJob(job(), 'failed', 'RPC error')).resolves.toBeUndefined();
    expect(mocks.emitToUser).toHaveBeenCalledTimes(1);
  });

  it('scopes the list to the owner and optional unread filter', async () => {
    mocks.Notification.find.mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue([notificationDoc()]),
        }),
      }),
    });

    const result = await service().list('user_1', { unread: true, limit: 20 });

    expect(mocks.Notification.find).toHaveBeenCalledWith({
      userId: 'user_1',
      readAt: { $exists: false },
    });
    expect(result[0]).toMatchObject({ id: 'notification_1', title: 'Mint confirmed' });
  });

  it('counts unread notifications for the owner', async () => {
    mocks.Notification.countDocuments.mockResolvedValue(3);

    expect(await service().unreadCount('user_1')).toBe(3);
    expect(mocks.Notification.countDocuments).toHaveBeenCalledWith({
      userId: 'user_1',
      readAt: { $exists: false },
    });
  });

  it('marks one notification as read and scopes it to the owner', async () => {
    mocks.Notification.findOneAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue(notificationDoc({ readAt: new Date() })),
    });

    const result = await service().markRead('user_1', 'notification_1');

    expect(mocks.Notification.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'notification_1', userId: 'user_1' },
      { $set: { readAt: expect.any(Date) } },
      { new: true },
    );
    expect(result.readAt).toBeDefined();
  });

  it('rejects marking a notification the user does not own', async () => {
    mocks.Notification.findOneAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });

    await expect(service().markRead('user_1', 'notification_x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('marks every unread notification as read', async () => {
    mocks.Notification.updateMany.mockResolvedValue({ modifiedCount: 4 });

    expect(await service().markAllRead('user_1')).toEqual({ updated: 4 });
    expect(mocks.Notification.updateMany).toHaveBeenCalledWith(
      { userId: 'user_1', readAt: { $exists: false } },
      { $set: { readAt: expect.any(Date) } },
    );
  });
});
