'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LuArrowRight } from 'react-icons/lu';
import { SiteHeader } from '@/components/site-header';
import { AppShell, EmptyState, Note, PageHeader, Window } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { formatWhen, type NotificationView } from '@/lib/jobs';
import { useRealtimeEvents } from '@/lib/use-realtime';

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<NotificationView[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [rows, count] = await Promise.all([
        apiFetch<NotificationView[]>('/v1/notifications?limit=50'),
        apiFetch<{ count: number }>('/v1/notifications/unread-count'),
      ]);
      setNotifications(rows);
      setUnread(count.count);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load notifications');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useRealtimeEvents((event) => {
    if (event.type === 'notification') void refresh();
  });

  async function markRead(notification: NotificationView) {
    if (notification.readAt) return;
    setBusy(notification.id);
    try {
      await apiFetch(`/v1/notifications/${encodeURIComponent(notification.id)}/read`, {
        method: 'POST',
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not mark it as read');
    } finally {
      setBusy(null);
    }
  }

  async function markAllRead() {
    setBusy('all');
    try {
      await apiFetch('/v1/notifications/read-all', { method: 'POST' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not mark everything as read');
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen">
      <SiteHeader />

      <AppShell narrow>
        <PageHeader
          back={{ href: '/app/jobs', label: 'Scheduled mints' }}
          eyebrow="In-app"
          title="Notifications"
          description={
            <>
              {unread > 0 ? `${unread} unread` : 'You are all caught up'} · updates arrive live
              over the authenticated WebSocket.
            </>
          }
          actions={
            unread > 0 ? (
              <button
                type="button"
                className="btn btn-secondary"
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
              Scheduling a mint, a confirmed execution, and an expiry all show up here.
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
                            View job <LuArrowRight className="inline-icon" aria-hidden="true" />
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
