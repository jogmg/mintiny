'use client';

import { useQueryClient } from '@tanstack/react-query';
import { AppHeader } from '@/components/app-header';
import { AppShell, EmptyState, Note, PageHeader, Window } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { formatWhen, type NotificationView } from '@/lib/jobs';
import { qk, useNotificationFeed, type NotificationFeed } from '@/lib/queries';
import { useRealtimeEvents } from '@/lib/use-realtime';
import Link from 'next/link';
import { useState } from 'react';
import { LuArrowRight } from 'react-icons/lu';
import { toast } from 'sonner';

export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const { status: realtimeStatus } = useRealtimeEvents(
    (event) => {
      if (event.type === 'notification') {
        void queryClient.invalidateQueries({ queryKey: qk.notifications });
      }
    },
    {
      onReconnect: () => {
        void queryClient.invalidateQueries({ queryKey: qk.notifications });
      },
    },
  );

  const feedQuery = useNotificationFeed(realtimeStatus);
  const notifications = feedQuery.data?.notifications ?? null;
  const unread = feedQuery.data?.unread ?? 0;
  const error = feedQuery.error
    ? feedQuery.error instanceof Error
      ? feedQuery.error.message
      : 'Could not load notifications'
    : null;

  function applyFeedUpdate(update: (feed: NotificationFeed) => NotificationFeed) {
    queryClient.setQueryData<NotificationFeed>(qk.notifications, (current) =>
      current ? update(current) : current,
    );
  }

  async function markRead(notification: NotificationView) {
    if (notification.readAt) return;
    setBusy(notification.id);
    const readAt = new Date().toISOString();
    applyFeedUpdate((current) => ({
      notifications: current.notifications.map((row) =>
        row.id === notification.id ? { ...row, readAt } : row,
      ),
      unread: Math.max(0, current.unread - 1),
    }));
    try {
      await apiFetch(`/v1/notifications/${encodeURIComponent(notification.id)}/read`, {
        method: 'POST',
      });
      await queryClient.invalidateQueries({ queryKey: qk.notifications });
    } catch (cause) {
      toast.error('Could not mark notification as read', {
        description:
          cause instanceof Error ? cause.message : 'Could not mark this notification as read',
      });
      await queryClient.invalidateQueries({ queryKey: qk.notifications });
    } finally {
      setBusy(null);
    }
  }

  async function markAllRead() {
    const count = unread;
    setBusy('all');
    const readAt = new Date().toISOString();
    applyFeedUpdate((current) => ({
      notifications: current.notifications.map((row) => (row.readAt ? row : { ...row, readAt })),
      unread: 0,
    }));
    try {
      await apiFetch('/v1/notifications/read-all', { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: qk.notifications });
      toast.success('Notifications marked as read', {
        description: `Cleared ${count} unread notification${count === 1 ? '' : 's'}.`,
      });
    } catch (cause) {
      toast.error('Could not mark all notifications as read', {
        description:
          cause instanceof Error ? cause.message : 'Could not mark all notifications as read',
      });
      await queryClient.invalidateQueries({ queryKey: qk.notifications });
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen">
      <AppHeader />

      <AppShell narrow>
        <PageHeader
          back={{ href: '/app/jobs', label: 'Back to jobs' }}
          eyebrow="Updates"
          title="Notifications"
          description={<>New updates appear here as they happen.</>}
          actions={
            unread > 0 ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => void markAllRead()}
              >
                {busy === 'all' ? 'Marking…' : 'Mark all read'}
              </button>
            ) : undefined
          }
        />

        {error ? (
          <Note tone="danger" role="alert" className="mt-5">
            {error}
          </Note>
        ) : null}

        {notifications === null && !error ? (
          <div className="mt-6 grid gap-3" aria-busy="true" aria-label="Loading notifications">
            {[0, 1, 2].map((key) => (
              <div key={key} className="skeleton h-[84px] w-full" />
            ))}
          </div>
        ) : null}

        {notifications && notifications.length === 0 ? (
          <Window title="Notification feed" meta="0 UNREAD" className="mt-6">
            <EmptyState title="Nothing here yet">
              When you schedule a mint, or a mint completes or expires, updates will show up here.
            </EmptyState>
          </Window>
        ) : null}

        <ul className="m-0 mt-6 grid list-none gap-3 p-0">
          {(notifications ?? []).map((notification) => {
            const jobId = notification.payload?.jobId;
            const isUnread = !notification.readAt;
            return (
              <li
                key={notification.id}
                className={`card p-4 sm:p-5 ${isUnread ? '' : 'opacity-70'}`}
              >
                <div className="flex items-start justify-between gap-3 sm:gap-4">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                        isUnread ? 'bg-[var(--primary)]' : 'bg-transparent'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="m-0 text-[15px] leading-snug font-bold">
                          {notification.title}
                        </p>
                        {isUnread ? <span className="badge badge-upcoming">New</span> : null}
                      </div>
                      <p className="m-0 mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
                        {notification.body}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[var(--text-muted)]">
                        <span>{formatWhen(notification.createdAt)}</span>
                        {jobId ? (
                          <Link
                            className="text-link text-[11px]"
                            href={`/app/jobs/${encodeURIComponent(jobId)}`}
                          >
                            View scheduled mint{' '}
                            <LuArrowRight className="inline-icon" aria-hidden="true" />
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  {isUnread ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm shrink-0"
                      disabled={busy !== null}
                      onClick={() => void markRead(notification)}
                    >
                      {busy === notification.id ? 'Marking…' : 'Mark read'}
                    </button>
                  ) : (
                    <span className="badge badge-muted shrink-0">Read</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </AppShell>
    </main>
  );
}
