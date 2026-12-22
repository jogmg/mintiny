'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { apiFetch } from './api';

type Listener = () => void;

let unreadCount: number | null = null;
let version = 0;
let inFlight: Promise<number | null> | null = null;
const listeners = new Set<Listener>();

function normalizeCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

function emit(): void {
  for (const listener of listeners) listener();
}

function applyCount(next: number | null): void {
  if (next === unreadCount) return;
  unreadCount = next;
  version += 1;
  emit();
}

/**
 * Format an unread count for the compact header badge. Counts up to three
 * digits stay exact; larger counts compact to K/M/B, with a trailing `+` when
 * rounded down so the badge never understates the total.
 */
export function formatUnreadCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  const value = Math.floor(count);
  if (value < 1_000) return String(value);

  let size = 1_000;
  let suffix = 'K';
  if (value >= 1_000_000_000) {
    size = 1_000_000_000;
    suffix = 'B';
  } else if (value >= 1_000_000) {
    size = 1_000_000;
    suffix = 'M';
  }

  const whole = Math.floor(value / size);
  const remainder = value % size;
  return `${whole}${suffix}${remainder > 0 ? '+' : ''}`;
}

export function getUnreadNotificationCount(): number | null {
  return unreadCount;
}

/** Keep the shared header count in sync with page-level notification fetches. */
export function setUnreadNotificationCount(next: number | null): void {
  applyCount(next === null ? null : normalizeCount(next));
}

export function subscribeUnreadNotifications(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getServerSnapshot(): null {
  return null;
}

/**
 * Fetch the authenticated user's unread count. Failures stay quiet, and a
 * response that started before a newer local update is ignored.
 */
export function refreshUnreadNotificationCount(): Promise<number | null> {
  if (inFlight) return inFlight;

  const startedAt = version;
  const request = (async (): Promise<number | null> => {
    try {
      const payload = await apiFetch<{ count: number }>('/v1/notifications/unread-count');
      if (version !== startedAt) return unreadCount;
      applyCount(normalizeCount(payload.count));
      return unreadCount;
    } catch {
      return unreadCount;
    }
  })();

  inFlight = request;
  void request.finally(() => {
    if (inFlight === request) inFlight = null;
  });
  return request;
}

/**
 * Drop the unread badge on sign-out or account switch. Bumping the version
 * makes any in-flight response for the previous account settle without
 * overwriting the cleared state.
 */
export function resetUnreadNotificationCount(): void {
  inFlight = null;
  version += 1;
  applyCount(null);
}

/** Shared unread count used by the header badge in both desktop and mobile nav. */
export function useUnreadNotificationCount(): number | null {
  const count = useSyncExternalStore(
    subscribeUnreadNotifications,
    getUnreadNotificationCount,
    getServerSnapshot,
  );

  useEffect(() => {
    void refreshUnreadNotificationCount();

    const load = () => void refreshUnreadNotificationCount();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 30_000);

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') load();
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', load);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', load);
    };
  }, []);

  return count;
}
