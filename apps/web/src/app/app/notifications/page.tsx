'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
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

      <div className="mx-auto w-full max-w-3xl px-6 py-12 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link className="text-muted hover:text-ink text-sm" href="/app/jobs">
              ← Scheduled mints
            </Link>
            <p className="text-brand mt-6 text-xs font-semibold tracking-[0.18em] uppercase">
              In-app
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight">Notifications</h1>
            <p className="text-muted mt-3 text-sm">
              {unread > 0 ? `${unread} unread` : 'You are all caught up'} · updates arrive live over
              the authenticated WebSocket.
            </p>
          </div>
          {unread > 0 ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy !== null}
              onClick={() => void markAllRead()}
            >
              {busy === 'all' ? 'Marking…' : 'Mark all read'}
            </button>
          ) : null}
        </div>

        {error ? (
          <div className="mt-6 rounded-lg bg-danger/10 p-4 text-sm text-danger">{error}</div>
        ) : null}

        {notifications === null && !error ? (
          <div className="mt-8 space-y-3">
            {[0, 1, 2].map((key) => (
              <div key={key} className="card h-20 animate-pulse p-5" />
            ))}
          </div>
        ) : null}

        {notifications && notifications.length === 0 ? (
          <div className="card mt-8 p-8 text-center">
            <p className="text-lg font-semibold">Nothing here yet</p>
            <p className="text-muted mt-2 text-sm">
              Scheduling a mint, a confirmed execution, and an expiry all show up here.
            </p>
          </div>
        ) : null}

        <ul className="mt-8 space-y-3">
          {(notifications ?? []).map((notification) => {
            const jobId = notification.payload?.jobId;
            return (
              <li
                key={notification.id}
                className={`card p-5 ${notification.readAt ? 'opacity-70' : ''}`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {!notification.readAt ? (
                        <span
                          className="bg-brand h-2 w-2 shrink-0 rounded-full"
                          aria-hidden="true"
                        />
                      ) : null}
                      <p className="font-semibold">{notification.title}</p>
                    </div>
                    <p className="text-muted mt-1 text-sm">{notification.body}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-muted">{formatWhen(notification.createdAt)}</span>
                      {jobId ? (
                        <Link
                          className="text-brand hover:underline"
                          href={`/app/jobs/${encodeURIComponent(jobId)}`}
                        >
                          View job
                        </Link>
                      ) : null}
                    </div>
                  </div>
                  {!notification.readAt ? (
                    <button
                      type="button"
                      className="btn btn-ghost shrink-0 text-xs"
                      disabled={busy !== null}
                      onClick={() => void markRead(notification)}
                    >
                      {busy === notification.id ? 'Marking…' : 'Mark read'}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </main>
  );
}
