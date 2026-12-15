import { Injectable, Logger } from '@nestjs/common';
import {
  Notification,
  type JobDoc,
  type JobStatus,
  type NotificationDoc,
  type TargetSnapshot,
} from '@mintiny/db';
import { AppError } from '@mintiny/core';
import { EventsGateway } from '../events/events.gateway';
import type { ListNotificationsQuery } from './notifications.schemas';

/** Job states that produce a persisted in-app notification. */
const NOTIFIABLE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'scheduled',
  'succeeded',
  'partial',
  'failed',
  'cancelled',
  'expired',
]);

export interface JobNotificationPayload {
  jobId: string;
  status: JobStatus;
  message?: string;
  runAt?: string;
  targetSnapshot?: TargetSnapshot;
  data?: unknown;
}

export interface NotificationView {
  id: string;
  channel: NotificationDoc['channel'];
  template: string;
  title: string;
  body: string;
  status: string;
  payload?: unknown;
  readAt?: string;
  sentAt?: string;
  createdAt: string;
}

function plain<T>(value: T): T {
  const candidate = value as { toObject?: () => T };
  return typeof candidate.toObject === 'function' ? candidate.toObject() : value;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('NotificationsService');

  constructor(private readonly events: EventsGateway) {}

  /**
   * Emit a live job update and, for user-facing states, persist an in-app
   * notification. Delivery failures are logged but never break the job itself.
   */
  async publishJob(
    job: JobDoc,
    status: JobStatus,
    message?: string,
    data?: unknown,
  ): Promise<void> {
    try {
      this.events.emitToUser(job.userId, {
        type: 'job.updated',
        job: {
          id: job._id,
          status,
          mode: job.mode,
          runAt: job.runAt?.toISOString(),
          dropId: job.dropId,
          stageId: job.stageId,
          walletIds: job.walletIds,
          quantity: job.quantity,
          errorCode: job.errorCode,
          errorMessage: job.errorMessage,
        },
        message,
        ts: Date.now(),
      });
    } catch (error) {
      this.logger.warn(
        { jobId: job._id, error: error instanceof Error ? error.message : String(error) },
        'Could not emit the job update',
      );
    }

    if (!NOTIFIABLE_JOB_STATUSES.has(status)) return;

    const payload: JobNotificationPayload = {
      jobId: job._id,
      status,
      ...(message ? { message } : {}),
      ...(job.runAt ? { runAt: job.runAt.toISOString() } : {}),
      ...(job.targetSnapshot ? { targetSnapshot: job.targetSnapshot } : {}),
      ...(data !== undefined ? { data } : {}),
    };

    try {
      await this.persist(job, `job.${status}`, payload);
    } catch (error) {
      this.logger.warn(
        { jobId: job._id, status, error: error instanceof Error ? error.message : String(error) },
        'Could not persist the in-app notification',
      );
    }
  }

  /**
   * Persist a one-off alert about a job without changing its status, such as a
   * funding shortfall found during prewarm. The live frame is not re-emitted
   * because the caller already published the phase update.
   */
  async publishAlert(
    job: JobDoc,
    template: string,
    message: string,
    data?: unknown,
  ): Promise<void> {
    const payload: JobNotificationPayload = {
      jobId: job._id,
      status: job.status,
      message,
      ...(job.runAt ? { runAt: job.runAt.toISOString() } : {}),
      ...(job.targetSnapshot ? { targetSnapshot: job.targetSnapshot } : {}),
      ...(data !== undefined ? { data } : {}),
    };
    try {
      await this.persist(job, template, payload);
    } catch (error) {
      this.logger.warn(
        { jobId: job._id, template, error: error instanceof Error ? error.message : String(error) },
        'Could not persist the job alert',
      );
    }
  }

  private async persist(
    job: JobDoc,
    template: string,
    payload: JobNotificationPayload,
  ): Promise<void> {
    const notification = plain(
      await Notification.create({
        userId: job.userId,
        channel: 'in-app',
        template,
        payload,
        status: 'sent',
        attempts: 0,
        sentAt: new Date(),
      }),
    );
    this.events.emitToUser(job.userId, {
      type: 'notification',
      notification: this.view(notification),
      ts: Date.now(),
    });
  }

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationView[]> {
    const notifications = await Notification.find({
      userId,
      ...(query.unread ? { readAt: { $exists: false } } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(query.limit)
      .lean<NotificationDoc[]>();
    return notifications.map((notification) => this.view(notification));
  }

  async unreadCount(userId: string): Promise<number> {
    return Notification.countDocuments({ userId, readAt: { $exists: false } });
  }

  async markRead(userId: string, notificationId: string): Promise<NotificationView> {
    const notification = await Notification.findOneAndUpdate(
      { _id: notificationId, userId },
      { $set: { readAt: new Date() } },
      { new: true },
    ).lean<NotificationDoc>();
    if (!notification) throw new AppError('NOT_FOUND', 'Notification not found');
    return this.view(notification);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await Notification.updateMany(
      { userId, readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    return { updated: result.modifiedCount };
  }

  view(notification: NotificationDoc): NotificationView {
    const payload = notification.payload as JobNotificationPayload | undefined;
    const content = notificationContent(notification.template, payload);
    return {
      id: notification._id,
      channel: notification.channel,
      template: notification.template,
      title: content.title,
      body: content.body,
      status: notification.status,
      ...(notification.payload !== undefined ? { payload: notification.payload } : {}),
      ...(notification.readAt ? { readAt: notification.readAt.toISOString() } : {}),
      ...(notification.sentAt ? { sentAt: notification.sentAt.toISOString() } : {}),
      createdAt: notification.createdAt.toISOString(),
    };
  }
}

function notificationContent(
  template: string,
  payload: JobNotificationPayload | undefined,
): { title: string; body: string } {
  const label = payload?.targetSnapshot?.name ?? 'Your mint';
  const detail = payload?.message;

  switch (template) {
    case 'job.scheduled':
      return {
        title: 'Mint scheduled',
        body: detail ?? `${label} is queued for its target time.`,
      };
    case 'job.succeeded':
      return {
        title: 'Mint confirmed',
        body: detail ?? `${label} minted on every wallet.`,
      };
    case 'job.partial':
      return {
        title: 'Mint partially confirmed',
        body: detail ?? `${label} minted on some wallets.`,
      };
    case 'job.failed':
      return {
        title: 'Mint failed',
        body: detail ?? `${label} could not be minted.`,
      };
    case 'job.cancelled':
      return {
        title: 'Mint cancelled',
        body: detail ?? `${label} was cancelled before it fired.`,
      };
    case 'job.expired':
      return {
        title: 'Mint expired',
        body: detail ?? `${label} expired before the scheduler could fire it.`,
      };
    case 'job.funding':
      return {
        title: 'Wallet needs funds',
        body: detail ?? `${label} has a wallet that cannot cover the mint yet.`,
      };
    default:
      return {
        title: 'Mintiny notification',
        body: detail ?? template,
      };
  }
}
